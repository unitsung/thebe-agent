"""A preview is disposable. A write claim survives restarts and uncertain receipts."""

import json
import re
import secrets
import threading
import time
from pathlib import Path

import discovery
import quark
from library import (
    Library,
    Stop,
    alternate_metadata,
    captions,
    create_only,
    episode_metadata,
    fingerprint,
    identity,
    matches_metadata,
    require,
)
from subtitles import paired_status


class Repair:
    def __init__(self, settings, *, automatic=False):
        self.library = Library(settings)
        self.automatic = automatic
        self.c = settings
        self.state = Path(settings["state"])
        self.lock = threading.Lock()
        self.plans = {}
        self.samples = {}
        self.publishing = {}
        self.release = settings.get("numberedRelease")
        self.alternates = set(settings.get("alternateEpisodes", []))
        require(
            not self.alternates
            or (
                self.release
                and settings.get("embyFolder")
                and self.alternates.issubset(settings["episodes"])
                and all(type(n) is int for n in self.alternates)
            ),
            "invalid_alternate_scope",
        )
        if self.release is not None:
            r = self.release
            require(
                settings["season"] == 1
                and type(r["count"]) is int
                and 1 <= r["count"] <= 99
                and all(1 <= n <= r["count"] for n in settings["episodes"])
                and re.fullmatch(r"\.[\w-]+(?:\.[\w-]+)*\.mp4", r["suffix"])
                and re.fullmatch(
                    re.escape(settings["title"])
                    + r"(?:19|20)\d\d全"
                    + str(r["count"])
                    + "集",
                    r["directory"],
                ),
                "invalid_numbered_release",
            )

    def target(self, number, baseline=None, edition=None):
        season = self.c["season"]
        release = edition or self.release
        published = f"Thebe.S{season:02d}E{number:02d}" if release else None
        if baseline is not None:
            require(self.release and published, "need_numbered_release")
            original = published
        else:
            original = identity(self.library.root, season, number, published)
        video = (
            release.get("prefix", "") + f"{number:02d}" + release["suffix"]
            if release
            else original + ".mkv"
        )
        if edition:
            require(self.automatic and not baseline and season == 1, "outside_scope")
            series = {k: edition[k] for k in ("title", "year", "count")}
            require(
                series["title"] == self.c["title"]
                and type(series["year"]) is int
                and type(series["count"]) is int
                and 2 <= series["count"] <= 99
                and quark.detected_release(series, edition["directory"], video, number)
                == edition,
                "target_changed",
            )
        return {
            "release": release,
            "episode": number,
            "stem": original,
            "baseline": baseline,
            "published": published or original,
            "video": video,
        }

    def files(self, plan):
        return self.library.files(
            plan["stem"], plan["video"] if plan["release"] else None
        )

    def companion(self, plan):
        if plan["release"]:
            return self.library.root / (plan["published"] + ".nfo")
        suffix = ".zh.srt" if self.c.get("subtitleLanguage") == "zh" else ".srt"
        return self.library.root / (plan["stem"] + suffix)

    def key(self, number):
        return self.state / f"{self.c['seriesId']}-{self.c['season']}-{number}.json"

    def receipt(self, number, **result):
        if self.automatic:
            result["binding"] = discovery.binding(self.c, number)
        return json.dumps(result).encode()

    def read_receipt(self, number):
        path = self.key(number)
        if not path.exists():
            return {}
        receipt = json.loads(path.read_bytes())
        if self.automatic or "binding" in receipt:
            require(
                receipt.get("binding") == discovery.binding(self.c, number),
                "target_changed",
            )
        return receipt

    def record(self, number, **result):
        path = self.key(number)
        data = self.receipt(number, **result)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)

    def verify_source(self, number, receipt):
        plan = self.target(number, receipt.get("baseline"), receipt.get("edition"))
        files = self.files(plan)
        require(files, "missing_source")
        sizes = [f["size"] for f in files]
        plan["sizes"] = sizes
        link, sub, route, cues, signature = self.probe(plan, publish=True)
        if plan["release"] or "signature" in receipt:
            require(
                sizes == receipt.get("sizes") and signature == receipt.get("signature"),
                "source_changed",
            )
        local = self.library.root
        companion = self.companion(plan)
        entry = local / (plan["published"] + ".strm")
        require(
            entry.is_file()
            and not entry.is_symlink()
            and companion.is_file()
            and not companion.is_symlink()
            and entry.read_text().strip() == link
            and cues == receipt.get("cues")
            and (
                matches_metadata(companion, sub)
                if plan["release"]
                else companion.read_bytes() == sub
            ),
            "publication_changed",
        )
        plan["entryDigest"] = fingerprint(link.encode())
        if not plan["release"]:
            plan["subtitleDigest"] = fingerprint(sub)
        return plan, route, cues

    def indexed(self, number, receipt, verified=None):
        if not receipt:
            return self.library.episode(number)
        # Older single-file and paired publications predate entry digests.
        if "entryDigest" not in receipt:
            require(
                not receipt.get("baseline") and not receipt.get("edition"),
                "publication_changed",
            )
            if verified is None:
                verified, _, _ = self.verify_source(number, receipt)
            proof = verified
        else:
            proof = receipt
        plan = verified or self.target(
            number, receipt.get("baseline"), receipt.get("edition")
        )
        entry = self.library.root / (plan["published"] + ".strm")
        require(entry.is_file() and not entry.is_symlink(), "publication_changed")
        link = entry.read_text().strip()
        require(
            fingerprint(link.encode()) == proof.get("entryDigest"),
            "publication_changed",
        )
        indexed = self.library.indexed_source(number, link)
        if not indexed:
            return None
        item, source = indexed
        if source["Id"] in receipt.get("baseline", {}).get("sources", []):
            return None
        result = {"sourceId": source["Id"], "playback": "unverified"}
        if not plan["release"]:
            path = self.companion(plan)
            require(
                path.is_file()
                and not path.is_symlink()
                and path.stat().st_size <= 4_000_000,
                "publication_changed",
            )
            content = path.read_bytes()
            require(
                fingerprint(content) == proof.get("subtitleDigest"),
                "publication_changed",
            )
            result["pairedSubtitle"] = paired_status(
                self.c, item, source, path, content
            )
        return result

    def status(self, number):
        # One bounded wait per read lets the writer signal publication without
        # a model loop repeatedly hitting Emby while a transfer is still pending.
        with self.lock:
            event = self.publishing.get(number)
        if event:
            # Leave time for source verification inside the 15 s MCP deadline.
            event.wait(timeout=8)
        receipt = self.read_receipt(number)
        receipt.pop("binding", None)
        if receipt.get("status") in ("claimed", "transferring", "publishing"):
            if event:
                return {"status": receipt["status"], "checkAfterSeconds": 6}
            return {
                "status": "reconcile",
                "phase": receipt["status"],
                "reason": "worker_interrupted",
            }
        if receipt.get("status") == "reconcile":
            return receipt
        current = self.indexed(number, receipt)
        if current:
            if receipt.get("status") in (
                "refreshing",
                "indexed",
                "refresh_unconfirmed",
            ):
                return {
                    "route": receipt["route"],
                    "cues": receipt["cues"],
                    **current,
                    "status": "indexed",
                }
            return current
        if receipt.get("status") in ("refreshing", "refresh_unconfirmed", "indexed"):
            # Emby indexing can lag a verified stream by minutes. Recheck the actual
            # published pair before handing the client a reference to its own mount.
            plan, route, cues = self.verify_source(number, receipt)
            sizes = plan["sizes"]
            parts = self.library.folder.split("/")[1:]
            require(len(parts) <= 5, "folder_too_deep")
            parts.append(
                "\n".join(
                    [
                        plan["video"],
                        str(sizes[0]),
                        "0" if plan["release"] else str(sizes[1]),
                        self.c["title"],
                        str(self.c["season"]),
                        str(number),
                    ]
                )
            )
            return {
                "status": "source_ready",
                "route": route,
                "cues": cues,
                **({"subtitle": "unverified"} if plan["release"] else {}),
                "index": "pending",
                "playback": "unverified",
                "libraryCard": {
                    "provider": "openlist",
                    "kind": "episode",
                    "item_id": ".".join(fingerprint(s.encode())[:20] for s in parts),
                    "episode": {
                        "series": self.c["title"],
                        "season": self.c["season"],
                        "number": number,
                    },
                },
            }
        return receipt or {"status": "not_listed"}

    def sample(self, plan, offset):
        number = (plan["episode"], bool(plan.get("series")))
        with self.lock:
            now = time.monotonic()
            self.samples = {k: v for k, v in self.samples.items() if v["expires"] > now}
            sample = self.samples.get(number)
            if sample and sample["target"] == plan:
                require(offset <= sample["attempted"], "invalid_offset")
                return sample
            require(offset == 0, "sample_expired")
        links = quark.discover(self.c)
        with self.lock:
            require(self.samples.get(number) is sample, "sample_changed")
            sample = {
                "links": links,
                "target": dict(plan),
                "expires": time.monotonic() + 600,
                "attempted": 0,
                "incomplete": set(),
            }
            self.samples[number] = sample
            return sample

    def preview(self, number, offset, alternate=False, numbered=False):
        if alternate:
            require(number in self.alternates, "outside_scope")
        status = self.status(number)
        if alternate and status["status"] == "existing":
            baseline = self.library.alternate_target(number)
        elif status["status"] == "not_listed":
            require(not alternate, "need_existing_episode")
            baseline = None
        else:
            return status
        plan = self.target(number, baseline)
        if self.automatic:
            plan["directoryEvidence"] = discovery.check_directory(self.c, number)
        if numbered:
            plan["series"] = discovery.first_season(self.library, plan["stem"])
        self.validate_target(plan)
        files = self.files(plan)
        if files:
            require(not self.release and not numbered, "unconfirmed_existing_video")
            plan.update(action="publish", sizes=[f["size"] for f in files])
        else:
            require(
                self.c.get("quarkConfig") and self.c.get("quarkFolder"), "need_source"
            )
            sample = self.sample(plan, offset)
            links = sample["links"]
            q = quark.account(self.c)
            incomplete = set()
            for index, link in enumerate(links[offset : offset + 2], offset):
                try:
                    match = quark.inspect(
                        q,
                        link,
                        plan["stem"],
                        self.release,
                        number,
                        series=plan.get("series"),
                    )
                except quark.IncompleteShare:
                    incomplete.add(index)
                    continue
                if match:
                    signature, pair, _, _, release = match
                    if numbered:
                        plan.update(self.target(number, edition=release))
                        self.validate_target(plan)
                        require(not self.files(plan), "unconfirmed_existing_video")
                    plan.update(
                        action="save_video_and_publish"
                        if release
                        else "save_pair_and_publish",
                        link=link,
                        signature=signature,
                        sizes=[r["size"] for r in pair],
                    )
                    break
            else:
                end = min(len(links), offset + 2)
                more = end < len(links)
                with self.lock:
                    require(self.samples.get(number) is sample, "sample_changed")
                    sample["attempted"] = max(end, sample["attempted"])
                    sample["incomplete"].difference_update(range(offset, end))
                    sample["incomplete"].update(incomplete)
                    unverified = sum(i < end for i in sample["incomplete"])
                return {
                    "status": "more_candidates" if more else "no_exact_pair_in_sample",
                    **({"offset": end} if more else {}),
                    "coverage": {
                        "sampleSize": len(links),
                        "attempted": end,
                        "incomplete": unverified,
                        "hasMore": more,
                    },
                }
        if files:
            plan.update(self.probe(plan))
        selection = secrets.token_hex(16)
        with self.lock:
            now = time.monotonic()
            self.plans = {k: v for k, v in self.plans.items() if v["expires"] > now}
            require(len(self.plans) < 32, "too_many_plans")
            self.plans[selection] = {**plan, "expires": now + 600}
        return {
            "status": "approval_required",
            "selection": selection,
            "action": plan["action"],
            **(
                {
                    "alternate": True,
                    "existingVersions": len(baseline["sources"]),
                    "existingItemId": baseline["id"],
                }
                if baseline
                else {}
            ),
            "provider": self.c["provider"],
            "target": self.c["title"],
            "season": self.c["season"],
            "episode": number,
            "files": [plan["video"]]
            if plan["release"]
            else [plan["video"], plan["stem"] + ".srt"],
            **(
                {
                    "directory": plan["release"]["directory"],
                    "count": plan["release"]["count"],
                    **(
                        {"numbered": True, "year": plan["series"]["year"]}
                        if numbered
                        else {}
                    ),
                    "subtitle": "unverified",
                }
                if plan["release"]
                else {}
            ),
            "bytes": plan["sizes"],
            "route": plan.get("route", "pending"),
            "cues": plan.get("cues"),
            "refresh": "season_only",
            "crossDriveCopy": False,
        }

    def probe(self, plan, publish=False):
        if plan["release"]:
            link, route, header = self.library.stream(plan["video"], plan["sizes"][0])
            metadata = (
                alternate_metadata(self.c["season"], plan["episode"], plan["baseline"])
                if plan.get("baseline")
                else episode_metadata(self.library.root / (plan["stem"] + ".nfo"))
            )
            return link, metadata, route, None, fingerprint(header)
        video, sub = plan["sizes"]
        link, route, header = self.library.stream(plan["stem"] + ".mkv", video)
        _, _, raw = self.library.stream(plan["stem"] + ".srt", sub, subtitle=True)
        content, cues = captions(raw)
        if publish:
            return link, content, route, cues, fingerprint(header + raw)
        return {"route": route, "cues": cues, "signature": fingerprint(header + raw)}

    def apply(self, number, selection, alternate=False, numbered=False):
        with self.lock:
            plan = self.plans.pop(selection, None)
            require(
                plan
                and plan["episode"] == number
                and bool(plan.get("baseline")) == alternate
                and bool(plan.get("series")) == numbered
                and plan["expires"] > time.monotonic(),
                "invalid_or_used_selection",
            )
            require(not self.key(number).exists(), "already_claimed")
            self.check_index(plan)
            self.validate_target(plan)
            files = self.files(plan)
            expected = plan["sizes"] if plan["action"] == "publish" else []
            require([r["size"] for r in files] == expected, "source_changed")
            create_only(self.key(number), self.receipt(number, status="claimed"))
            event = threading.Event()
            self.publishing[number] = event
            try:
                threading.Thread(
                    target=self.run, args=(plan, event), daemon=True
                ).start()
            except Exception:
                self.publishing.pop(number, None)
                raise
            return {"status": "accepted", "episode": number, "next": "status"}

    def check_index(self, plan):
        number = plan["episode"]
        if self.automatic:
            current = discovery.resolve(
                self.c, self.c["title"], self.c["season"], number
            )
            require(all(self.c[k] == v for k, v in current.items()), "target_changed")
        if plan.get("baseline"):
            require(
                number in self.alternates
                and self.library.alternate_target(number) == plan["baseline"],
                "versions_changed",
            )
        else:
            require(not self.library.episode(number), "already_indexed")

    def validate_target(self, plan):
        if self.automatic:
            require(
                discovery.check_directory(self.c, plan["episode"])
                == plan["directoryEvidence"],
                "target_changed",
            )
        if plan.get("series"):
            require(
                discovery.first_season(self.library, plan["stem"]) == plan["series"],
                "target_changed",
            )
        target = self.target(
            plan["episode"],
            plan.get("baseline"),
            plan["release"] if plan.get("series") else None,
        )
        require(
            all(plan[key] == value for key, value in target.items()), "target_changed"
        )
        for stem in {plan["stem"], plan["published"]}:
            for ext in (".strm", ".srt", ".zh.srt"):
                require(
                    not (self.library.root / (stem + ext)).exists(),
                    "local_entry_exists",
                )
        require(not self.companion(plan).exists(), "local_entry_exists")

    def run(self, plan, event):
        n, stem = plan["episode"], plan["published"]
        phase = "preflight"
        try:
            if plan["action"] != "publish":
                phase = "transfer"
                self.record(n, status="transferring")
                quark.acquire(self.c, plan)
                # A fast transfer can be ready during the first status call.
                for delay in (1, 4, *([5] * 11)):
                    time.sleep(delay)
                    files = self.files(plan)
                    if files:
                        break
            else:
                files = self.files(plan)
            phase = "probe"
            require(
                [f["size"] for f in files] == plan["sizes"],
                "size_mismatch",
            )
            link, sub, route, cues, signature = self.probe(plan, publish=True)
            if plan["action"] == "publish":
                require(
                    signature == plan["signature"] and route == plan["route"],
                    "source_changed",
                )
            self.validate_target(plan)
            self.check_index(plan)
            phase = "publishing"
            self.record(n, status=phase)
            create_only(self.companion(plan), sub)
            create_only(self.library.root / (stem + ".strm"), (link + "\n").encode())
            evidence = {
                "route": route,
                "cues": cues,
                "sizes": plan["sizes"],
                "signature": signature,
                "entryDigest": fingerprint(link.encode()),
            }
            if not plan["release"]:
                evidence["subtitleDigest"] = fingerprint(sub)
            if plan.get("series"):
                evidence["edition"] = plan["release"]
            if plan.get("baseline"):
                evidence["baseline"] = plan["baseline"]
            self.record(n, status="refreshing", **evidence)
            phase = "refresh"
            event.set()
            self.library.refresh(stem)
            for delay in [3, 5, 10, 15, 30, 60, 90, 120]:
                time.sleep(delay)
                if self.indexed(n, evidence):
                    self.record(n, status="indexed", **evidence)
                    return
            self.record(n, status="refresh_unconfirmed", **evidence)
        except Exception as exc:  # noqa: BLE001 - never retry a possibly submitted provider write
            if phase == "refresh":
                # A lost refresh receipt must not hide the already published entry.
                self.record(n, status="refresh_unconfirmed", **evidence)
                return
            self.record(
                n,
                status="reconcile",
                phase=phase,
                reason=str(exc)
                if isinstance(exc, Stop)
                else (
                    "filesystem_denied"
                    if isinstance(exc, PermissionError)
                    else "unconfirmed"
                ),
            )
        finally:
            event.set()
            with self.lock:
                self.publishing.pop(n, None)

    def call(self, name, args):
        required = {"title", "season", "episode"}
        allowed = {
            "preview": {"offset", "alternate", "numbered"},
            "apply": {"selection", "alternate", "numbered"},
            "status": set(),
        }
        require(
            name in allowed
            and isinstance(args, dict)
            and required <= args.keys()
            and args.keys() <= required | allowed[name],
            "invalid_arguments",
        )
        n = args["episode"]
        require(
            args["title"] == self.c["title"]
            and type(args["season"]) is int
            and args["season"] == self.c["season"]
            and type(n) is int
            and n in self.c["episodes"],
            "outside_scope",
        )
        if name == "status":
            return self.status(n)
        alternate = args.get("alternate", False)
        numbered = args.get("numbered", False)
        require(
            type(numbered) is bool
            and (
                not numbered
                or (
                    self.automatic
                    and not alternate
                    and self.c.get("autoNumbered") is True
                    and self.c["season"] == 1
                )
            ),
            "outside_scope",
        )
        require(type(alternate) is bool, "invalid_arguments")
        if name == "apply":
            require(isinstance(args.get("selection"), str), "missing_selection")
            return self.apply(n, args["selection"], alternate, numbered)
        offset = args.get("offset", 0)
        require(
            type(offset) is int and 0 <= offset <= 18 and offset % 2 == 0,
            "invalid_offset",
        )
        return self.preview(n, offset, alternate, numbered)
