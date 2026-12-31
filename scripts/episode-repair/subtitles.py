"""Reuse one unambiguous Emby export for a published, trackless edition."""

import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

from library import Stop, create_only, fingerprint, request, require
from requests import RequestException

LIMIT = 4_000_000
CLOCK = r"(\d\d):([0-5]\d):([0-5]\d),(\d{3})"


def milliseconds(parts):
    h, m, s, ms = map(int, parts)
    return ((h * 60 + m) * 60 + s) * 1000 + ms


def parse(raw, duration):
    require(0 < len(raw) <= LIMIT, "invalid_subtitle")
    text = raw.decode("utf-8-sig").replace("\r\n", "\n").strip()
    require(not re.search(r"[\x00-\x08\x0b-\x1f]", text), "invalid_subtitle")
    first = None
    previous = last = 0
    blocks = text.split("\n\n")
    for i, block in enumerate(blocks, 1):
        lines = block.split("\n", 2)
        require(
            len(lines) == 3 and lines[0] == str(i) and lines[2].strip(),
            "invalid_subtitle",
        )
        match = re.fullmatch(CLOCK + " --> " + CLOCK, lines[1])
        require(match, "invalid_subtitle")
        start = milliseconds(match.groups()[:4])
        end = milliseconds(match.groups()[4:])
        require(previous <= start < end <= duration, "timing_mismatch")
        if first is None:
            first = start
        previous, last = start, max(last, end)
    require(len(blocks) >= 20 and last >= duration * 0.9, "timing_mismatch")
    return (text + "\n").encode(), {
        "cues": len(blocks),
        "firstMs": first,
        "lastMs": last,
    }


def read_export(c, item, source, track, deadline):
    sid, index = source["Id"], track["Index"]
    require(
        re.fullmatch(r"mediasource_[0-9]+", sid) and type(index) is int and index >= 0
    )
    require(time.monotonic() < deadline, "subtitle_timeout")
    url = (
        c["emby"].rstrip("/")
        + f"/emby/Videos/{item}/{sid}/Subtitles/{index}/Stream.srt"
    )
    with request(
        "GET",
        url,
        headers={"X-Emby-Token": c["embyKey"], "Accept-Encoding": "identity"},
        stream=True,
    ) as reply:
        require(reply.status_code == 200, "subtitle_unavailable")
        raw = reply.raw.read(LIMIT + 1)
    require(time.monotonic() < deadline, "subtitle_timeout")
    require(0 < len(raw) <= LIMIT, "invalid_subtitle")
    return raw


def export(c, item, source, track, duration, deadline):
    return parse(read_export(c, item, source, track, deadline), duration)


def paired_status(c, item, source, path, content):
    unknown = {"status": "unconfirmed"}
    folder = c.get("embyFolder")
    if not folder:
        return unknown
    try:
        matches = [
            s
            for s in tracks(source)
            if s.get("IsExternal") is True
            and s.get("IsTextSubtitleStream") is True
            and s.get("Path") == str(Path(folder) / path.name)
        ]
        if len(matches) != 1:
            return unknown
        raw = read_export(c, item, source, matches[0], time.monotonic() + 5)
        if (
            raw.replace(b"\r\n", b"\n").strip()
            == content.replace(b"\r\n", b"\n").strip()
        ):
            return {"status": "indexed", "index": matches[0]["Index"]}
    except (Stop, RequestException, OSError, KeyError):
        pass
    return unknown


def tracks(source):
    streams = source.get("MediaStreams")
    require(isinstance(streams, list), "incomplete_tracks")
    return [s for s in streams if s.get("Type") == "Subtitle"]


def target(repair, number, source_id):
    lib = repair.library
    c = lib.c
    require(c.get("allowSiblingSubtitles") is True, "outside_scope")
    receipt = repair.read_receipt(number)
    require(
        receipt.get("status") in ("indexed", "refreshing", "refresh_unconfirmed"),
        "need_publication",
    )
    require(repair.release or receipt.get("edition"), "need_publication")
    plan, _, _ = repair.verify_source(number, receipt)
    stem = plan["published"]
    link = (lib.root / (stem + ".strm")).read_text().strip()
    item = lib.episode(number, details=True)
    require(item, "not_indexed")
    sources = item["MediaSources"]
    ids = [s["Id"] for s in sources]
    require(1 <= len(ids) <= 10 and len(set(ids)) == len(ids), "ambiguous_version")
    matches = [s for s in sources if s.get("Path") == link]
    require(len(matches) == 1 and matches[0]["Id"] == source_id, "target_changed")
    selected = matches[0]
    physical = source_id.removeprefix("mediasource_")
    detail = lib.emby(
        f"Users/{c['user']}/Items/{physical}", {"Fields": "Path,ProviderIds"}
    )
    expected = str(Path(c["embyFolder"]) / (stem + ".strm"))
    require(
        detail.get("Type") == "Episode"
        and detail.get("Id") == physical
        and detail.get("Path") == expected
        and all(
            detail.get(k) == item.get(k)
            for k in ("SeriesId", "SeasonId", "IndexNumber", "ParentIndexNumber")
        )
        and (detail.get("IndexNumberEnd") or number) == number,
        "identity_mismatch",
    )
    pairs = [
        (item["ProviderIds"].get(k), detail["ProviderIds"].get(k))
        for k in ("Tvdb", "Imdb")
    ]
    require(
        any(a and a == b for a, b in pairs)
        and not any(a and b and a != b for a, b in pairs),
        "identity_mismatch",
    )
    duration = selected.get("RunTimeTicks")
    require(type(duration) is int and duration > 0, "need_duration")
    video = [s for s in selected["MediaStreams"] if s.get("Type") == "Video"]
    require(
        len(video) == 1
        and type(video[0].get("Width")) is int
        and video[0]["Width"] > 0,
        "need_video",
    )
    binding = {
        "sourceId": source_id,
        "seriesId": c["seriesId"],
        "itemId": item["Id"],
        "entry": fingerprint(link.encode()),
        "path": fingerprint(expected.encode()),
        "durationMs": duration // 10000,
        "width": video[0]["Width"],
    }
    return binding, selected, sources, lib.root / (stem + ".zh.srt")


def candidate(repair, number, source_id):
    deadline = time.monotonic() + 10
    proof, selected, sources, path = target(repair, number, source_id)
    require(not tracks(selected), "already_subtitled")
    prefix = path.name.removesuffix("zh.srt").casefold()
    require(
        not any(
            p.name.casefold().startswith(prefix)
            and p.suffix.lower()
            in (".ass", ".ssa", ".srt", ".vtt", ".sub", ".idx", ".sup")
            for p in path.parent.iterdir()
        ),
        "local_entry_exists",
    )
    candidates = [
        (src, track)
        for src in sources
        if src["Id"] != source_id
        for track in tracks(src)
        if track.get("IsExternal") is True
        and track.get("IsTextSubtitleStream") is True
        and track.get("Language", "").lower()
        in ("zh", "chi", "zho", "zh-cn", "zh-hans", "zh-hant", "zh-tw")
    ]
    require(candidates, "no_sibling_subtitle")
    require(len(candidates) <= 20, "incomplete_tracks")
    data = None
    for src, track in candidates:
        raw, info = export(
            repair.c, proof["itemId"], src, track, proof["durationMs"], deadline
        )
        require(data is None or raw == data, "different_exports")
        data = raw
    proof.update(info, digest=fingerprint(data), exports=len(candidates))
    return proof, path, data


def status(repair, number, source_id, record):
    require(record.is_file() and not record.is_symlink(), "no_subtitle_receipt")
    proof = json.loads(record.read_bytes())
    binding, selected, _, path = target(repair, number, source_id)
    require(binding.items() <= proof.items(), "target_changed")
    require(
        path.is_file()
        and not path.is_symlink()
        and path.stat().st_size <= LIMIT
        and fingerprint(path.read_bytes()) == proof["digest"],
        "reconcile_subtitle",
    )
    found = [
        t
        for t in tracks(selected)
        if t.get("IsExternal") is True
        and t.get("Codec") in ("srt", "subrip")
        and t.get("Path") == str(Path(repair.c["embyFolder"]) / path.name)
    ]
    require(len(found) <= 1, "incomplete_tracks")
    if found:
        require(
            type(found[0].get("Index")) is int and found[0]["Index"] >= 0,
            "incomplete_tracks",
        )
        data, _ = export(
            repair.c,
            proof["itemId"],
            selected,
            found[0],
            proof["durationMs"],
            time.monotonic() + 10,
        )
        require(fingerprint(data) == proof["digest"], "export_changed")
    return {
        "status": "subtitle_indexed" if found else "subtitle_saved",
        "seriesId": binding["seriesId"],
        "itemId": binding["itemId"],
        **({"index": found[0]["Index"]} if found else {}),
        "sourceId": source_id,
        "cues": proof["cues"],
        "sync": "unverified",
    }


def refresh(lib, source_id):
    """Prefer the per-item external file scanner when Emby advertises it."""
    physical = source_id.removeprefix("mediasource_")
    require(re.fullmatch(r"[0-9]{1,20}", physical), "invalid_arguments")
    scan = "/MediaInfoKeeper/Items/ScanExternalFiles"
    try:
        spec = lib.emby("openapi", {})
    except (Stop, RequestException, ValueError):
        spec = {}
    paths = spec.get("paths") if isinstance(spec, dict) else None
    endpoint = paths.get(scan) if isinstance(paths, dict) else None
    if isinstance(endpoint, dict) and "post" in endpoint:
        # Do not follow a failed or uncertain plugin write with another refresh.
        with request(
            "POST",
            lib.c["emby"].rstrip("/") + "/emby" + scan,
            headers={"X-Emby-Token": lib.c["embyKey"]},
            json={"Ids": [physical]},
        ) as response:
            require(response.status_code == 200, "refresh_unconfirmed")
            result = response.json()
            return scan_result(result)
    lib.emby(
        "Items/" + physical + "/Refresh",
        {
            "ReplaceAllMetadata": "false",
            "ReplaceAllImages": "false",
            "MetadataRefreshMode": "Default",
            "ImageRefreshMode": "Default",
            "Recursive": "false",
        },
        "POST",
    )
    return "requested"


def scan_result(result):
    require(
        isinstance(result, dict)
        and result.get("Total") == result.get("Processed") == 1
        and result.get("Failed") == 0,
        "refresh_unconfirmed",
    )
    counts = (result.get("Succeeded"), result.get("Skipped"))
    require(counts in ((1, 0), (0, 1)), "refresh_unconfirmed")
    return "external_files_scanned" if counts[0] else "external_files_skipped"


class Subtitles:
    def __init__(self):
        self.lock = threading.Lock()
        self.pending = {}

    @staticmethod
    def record(repair, number):
        return repair.state / ("subtitle-" + repair.key(number).name)

    def verify(self, repair, number):
        path = self.record(repair, number)
        if not os.path.lexists(path):
            return None
        require(path.is_file() and not path.is_symlink(), "reconcile_subtitle")
        sid = json.loads(path.read_bytes())["sourceId"]
        require(re.fullmatch(r"mediasource_[0-9]{1,20}", sid), "reconcile_subtitle")
        return status(repair, number, sid, path)

    def call(self, repair, action, args):
        expected = {"title", "season", "episode", "sourceId"}
        if action == "subtitle_apply":
            expected |= {"selection", "width", "cues"}
        require(
            args.keys() == expected and repair.c.get("allowSiblingSubtitles") is True,
            "outside_scope",
        )
        sid, n = args["sourceId"], args["episode"]
        require(
            isinstance(sid, str) and re.fullmatch(r"mediasource_[0-9]{1,20}", sid),
            "invalid_arguments",
        )
        record = self.record(repair, n)
        if action == "subtitle_status":
            return status(repair, n, sid, record)
        if action == "subtitle_preview":
            if os.path.lexists(record):
                return status(repair, n, sid, record)
            proof, _, _ = candidate(repair, n, sid)
            selection = secrets.token_hex(16)
            with self.lock:
                now = time.monotonic()
                self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
                require(len(self.pending) < 32, "too_many_plans")
                self.pending[selection] = (now + 600, args.copy(), proof)
            return {
                "status": "approval_required",
                "selection": selection,
                **{
                    k: proof[k]
                    for k in (
                        "seriesId",
                        "sourceId",
                        "width",
                        "durationMs",
                        "cues",
                        "exports",
                        "firstMs",
                        "lastMs",
                    )
                },
            }
        require(action == "subtitle_apply", "invalid_arguments")
        with self.lock:
            plan = self.pending.pop(args["selection"], None)
        require(plan and plan[0] > time.monotonic(), "invalid_or_used_selection")
        require(
            all(args[k] == v for k, v in plan[1].items())
            and all(
                type(args[k]) is int and args[k] == plan[2][k]
                for k in ("width", "cues")
            ),
            "target_changed",
        )
        require(not os.path.lexists(record), "reconcile_subtitle")
        proof, path, data = candidate(repair, n, sid)
        require(plan[2] == proof and plan[0] > time.monotonic(), "target_changed")
        # A durable claim precedes the create-only sidecar, including on a lost response.
        create_only(record, json.dumps(proof).encode())
        create_only(path, data)
        try:
            updated = refresh(repair.library, sid)
        except (Stop, RequestException, ValueError):
            updated = "unconfirmed"
        return {
            "status": "subtitle_saved",
            "refresh": updated,
            "sync": "unverified",
        }
