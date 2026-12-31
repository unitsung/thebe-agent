"""Read-only acceptance for an automatically located MKV and SRT publication."""

import contextlib
import json
import os
import re
import sys

sys.path.insert(0, "/repair")
from library import Stop, request, require
from server import Targets


def verify_video(repair, episode, plan, source_id):
    library = repair.library
    size = plan["sizes"][0]
    link, _, header = library.stream(plan["stem"] + ".mkv", size)
    match = library.indexed_source(episode, link)
    require(match and match[1]["Id"] == source_id, "source_changed")
    item, source = match
    # Emby can expose the sidecar as track 0 until the MKV has been probed.
    require(
        source.get("Size") == size
        and any(
            s.get("Type") == "Video" and (s.get("Width") or 0) > 0
            for s in source.get("MediaStreams") or []
        ),
        "video_probe_pending",
    )
    require(re.fullmatch(r"[0-9]+", item), "invalid_item")
    with request(
        "GET",
        repair.c["emby"].rstrip("/") + f"/emby/Videos/{item}/stream",
        params={"Static": "true", "MediaSourceId": source_id},
        headers={
            "X-Emby-Token": repair.c["embyKey"],
            "Range": "bytes=0-4095",
            "Accept-Encoding": "identity",
        },
        stream=True,
    ) as response:
        require(
            response.status_code == 206
            and response.headers.get("Content-Range") == f"bytes 0-4095/{size}"
            and response.raw.read(4096) == header,
            "stream_unconfirmed",
        )


def verify(title, season, episode):
    with open("/run/episodes.json") as file:
        targets = Targets(json.load(file))
    repair = targets.automatic((title, season, episode))
    receipt = repair.read_receipt(episode)
    require(
        receipt.get("status") in {"refreshing", "refresh_unconfirmed", "indexed"}
        and receipt.get("subtitleDigest")
        and not receipt.get("baseline"),
        "need_automatic_pair",
    )
    plan, route, cues = repair.verify_source(episode, receipt)
    require(not plan["release"] and cues > 0, "need_automatic_pair")
    indexed = repair.indexed(episode, receipt, plan)
    require(indexed, "source_not_indexed")
    track = indexed["pairedSubtitle"]
    require(track["status"] == "indexed", "subtitle_not_indexed")
    verify_video(repair, episode, plan, indexed["sourceId"])

    args = {"title": title, "season": season, "episode": episode}
    status = targets.call("status", args)
    require(
        status.get("status") == "indexed"
        and status.get("resolvedSeriesId") == repair.c["seriesId"]
        and status.get("sourceId") == indexed["sourceId"]
        and status.get("pairedSubtitle") == track
        and status.get("route") == route
        and status.get("cues") == cues
        and repair.read_receipt(episode) == receipt,
        "receipt_mismatch",
    )
    return cues, track["index"]


if __name__ == "__main__":
    try:
        with (
            open(os.devnull, "w") as sink,
            contextlib.redirect_stderr(sink),
            contextlib.redirect_stdout(sink),
        ):
            title, season, episode = sys.argv[1:]
            cues, index = verify(title, int(season), int(episode))
        print("verified automatic pair", "cues", cues, "track", index)
    except Exception as error:  # noqa: BLE001 - provider errors may contain signed URLs
        print(str(error) if isinstance(error, Stop) else "check_failed")
        raise SystemExit(1) from None
