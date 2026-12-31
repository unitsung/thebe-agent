"""Read-only live regression for a real gap with multiple pages of shares."""

import contextlib
import json
import os
import sys

sys.path.insert(0, "/repair")
from library import Stop, require
from server import Targets


def verify(output, title, season, episode):
    with open("/run/episodes.json") as file:
        targets = Targets(json.load(file))
    args = {"title": title, "season": int(season), "episode": int(episode)}
    require(targets.call("status", args)["status"] == "not_listed", "need_gap")
    size = None
    for offset in range(0, 20, 2):
        result = targets.call("preview", {**args, "offset": offset})
        status = result["status"]
        if status == "approval_required":
            require(offset > 0, "need_multiple_pages")
            require(len(result["files"]) == 2, "unexpected_plan")
            print(offset, "pair_found", file=output)
            break
        coverage = result["coverage"]
        if size is None:
            size = coverage["sampleSize"]
            require(2 < size <= 20, "need_multiple_pages")
        end = min(offset + 2, size)
        more = end < size
        require(
            coverage["sampleSize"] == size
            and coverage["attempted"] == end
            and 0 <= coverage["incomplete"] <= end
            and coverage["hasMore"] is more
            and result.get("offset") == (end if more else None)
            and status == ("more_candidates" if more else "no_exact_pair_in_sample"),
            "invalid_coverage",
        )
        print(offset, status, end, size, coverage["incomplete"], file=output)
        if not more:
            break
    require(targets.call("status", args)["status"] == "not_listed", "gap_changed")
    print("verified", file=output)


if __name__ == "__main__":
    try:
        with (
            open(os.devnull, "w") as sink,
            contextlib.redirect_stderr(sink),
            contextlib.redirect_stdout(sink),
        ):
            verify(sys.__stdout__, *sys.argv[1:])
    except Exception as error:  # noqa: BLE001 - never print provider errors or links
        print(str(error) if isinstance(error, Stop) else "check_failed")
        raise SystemExit(1) from None
