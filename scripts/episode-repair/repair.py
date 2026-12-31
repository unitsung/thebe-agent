"""A preview is disposable. A write claim survives restarts and uncertain receipts."""

import json
import secrets
import threading
import time
from pathlib import Path

import quark
from library import Library, Stop, captions, create_only, fingerprint, identity, require


class Repair:
    def __init__(self, settings):
        self.library = Library(settings)
        self.c = settings
        self.state = Path(settings["state"])
        self.lock = threading.Lock()
        self.plans = {}

    def key(self, number):
        return self.state / f"{self.c['seriesId']}-{self.c['season']}-{number}.json"

    def record(self, number, **result):
        path = self.key(number)
        data = json.dumps(result).encode()
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)

    def status(self, number):
        path = self.key(number)
        receipt = json.loads(path.read_bytes()) if path.exists() else {}
        current = self.library.episode(number)
        if current:
            if receipt.get("status") in (
                "refreshing",
                "indexed",
                "refresh_unconfirmed",
            ):
                return {**receipt, **current, "status": "indexed"}
            return current
        if receipt.get("status") in ("refreshing", "refresh_unconfirmed", "indexed"):
            # Emby indexing can lag a verified stream by minutes. Recheck the actual
            # published pair before handing the client a reference to its own mount.
            stem = identity(self.library.root, self.c["season"], number)
            files = self.library.files(stem)
            require(files, "missing_source")
            sizes = [f["size"] for f in files]
            link, sub, route, cues, _ = self.probe(
                {"stem": stem, "sizes": sizes}, publish=True
            )
            local = self.library.root
            suffix = ".zh.srt" if self.c.get("subtitleLanguage") == "zh" else ".srt"
            require(
                (local / (stem + ".strm")).read_text().strip() == link
                and (local / (stem + suffix)).read_bytes() == sub,
                "publication_changed",
            )
            parts = self.library.folder.split("/")[1:]
            require(len(parts) <= 5, "folder_too_deep")
            parts.append(
                "\n".join(
                    [
                        stem + ".mkv",
                        str(sizes[0]),
                        str(sizes[1]),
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

    def preview(self, number, offset):
        status = self.status(number)
        if status["status"] != "not_listed":
            return status
        stem = identity(self.library.root, self.c["season"], number)
        for suffix in (".strm", ".srt", ".zh.srt"):
            require(
                not (self.library.root / (stem + suffix)).exists(), "local_entry_exists"
            )
        files = self.library.files(stem)
        plan = {"stem": stem, "episode": number}
        if files:
            plan.update(action="publish", sizes=[f["size"] for f in files])
        else:
            require(
                self.c.get("quarkConfig") and self.c.get("quarkFolder"), "need_source"
            )
            links = quark.discover(self.c)
            q = quark.account(self.c)
            for link in links[offset : offset + 2]:
                match = quark.inspect(q, link, stem)
                if match:
                    signature, pair, _, _ = match
                    plan.update(
                        action="save_pair_and_publish",
                        link=link,
                        signature=signature,
                        sizes=[r["size"] for r in pair],
                    )
                    break
            else:
                if len(links) > offset + 2:
                    return {"status": "more_candidates", "offset": offset + 2}
                return {"status": "no_exact_pair_in_sample"}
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
            "provider": self.c["provider"],
            "target": self.c["title"],
            "season": self.c["season"],
            "episode": number,
            "files": [stem + ".mkv", stem + ".srt"],
            "bytes": plan["sizes"],
            "route": plan.get("route", "pending"),
            "cues": plan.get("cues"),
            "refresh": "season_only",
            "crossDriveCopy": False,
        }

    def probe(self, plan, publish=False):
        video, sub = plan["sizes"]
        link, route, header = self.library.stream(plan["stem"] + ".mkv", video)
        _, _, raw = self.library.stream(plan["stem"] + ".srt", sub, subtitle=True)
        content, cues = captions(raw)
        if publish:
            return link, content, route, cues, fingerprint(header + raw)
        return {"route": route, "cues": cues, "signature": fingerprint(header + raw)}

    def apply(self, number, selection):
        with self.lock:
            plan = self.plans.pop(selection, None)
            require(
                plan
                and plan["episode"] == number
                and plan["expires"] > time.monotonic(),
                "invalid_or_used_selection",
            )
            require(not self.key(number).exists(), "already_claimed")
            require(not self.library.episode(number), "already_indexed")
            self.validate_target(plan)
            files = self.library.files(plan["stem"])
            expected = plan["sizes"] if plan["action"] == "publish" else []
            require([r["size"] for r in files] == expected, "source_changed")
            create_only(self.key(number), b'{"status":"claimed"}')
            threading.Thread(target=self.run, args=(plan,), daemon=True).start()
            return {"status": "accepted", "episode": number, "next": "status"}

    def validate_target(self, plan):
        stem = identity(self.library.root, self.c["season"], plan["episode"])
        require(stem == plan["stem"], "target_changed")
        for ext in (".strm", ".srt", ".zh.srt"):
            require(
                not (self.library.root / (stem + ext)).exists(), "local_entry_exists"
            )

    def run(self, plan):
        n, stem = plan["episode"], plan["stem"]
        phase = "preflight"
        try:
            if plan["action"] != "publish":
                phase = "transfer"
                self.record(n, status="transferring")
                quark.acquire(self.c, plan)
                for _ in range(12):
                    time.sleep(5)
                    if self.library.files(stem):
                        break
            phase = "probe"
            require(
                [f["size"] for f in self.library.files(stem)] == plan["sizes"],
                "size_mismatch",
            )
            link, sub, route, cues, signature = self.probe(plan, publish=True)
            if plan["action"] == "publish":
                require(
                    signature == plan["signature"] and route == plan["route"],
                    "source_changed",
                )
            self.validate_target(plan)
            require(not self.library.episode(n), "already_indexed")
            phase = "publishing"
            self.record(n, status=phase)
            suffix = ".zh.srt" if self.c.get("subtitleLanguage") == "zh" else ".srt"
            create_only(self.library.root / (stem + suffix), sub)
            create_only(self.library.root / (stem + ".strm"), (link + "\n").encode())
            phase = "refresh"
            self.record(n, status="refreshing", route=route, cues=cues)
            self.library.refresh(stem)
            for delay in [3, 5, 10, 15, 30, 60, 90, 120]:
                time.sleep(delay)
                if self.library.episode(n):
                    self.record(n, status="indexed", route=route, cues=cues)
                    return
            self.record(n, status="refresh_unconfirmed", route=route, cues=cues)
        except Exception as exc:  # noqa: BLE001 - never retry a possibly submitted provider write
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

    def call(self, name, args):
        required = {"title", "season", "episode"}
        allowed = {"preview": {"offset"}, "apply": {"selection"}, "status": set()}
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
        if name == "apply":
            require(isinstance(args.get("selection"), str), "missing_selection")
            return self.apply(n, args["selection"])
        offset = args.get("offset", 0)
        require(type(offset) is int and 0 <= offset <= 18, "invalid_offset")
        return self.preview(n, offset)
