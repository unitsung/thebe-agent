"""Private, stateless streamable HTTP MCP endpoint. Never expose on a host port."""

import hmac
import json
import re
import sys
import threading
import time
import weakref
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import discovery
from library import Stop, require
from repair import Repair
from subtitles import Subtitles


class Targets:
    def __init__(self, config):
        self.config = config
        self.pending = {}
        self.lock = threading.Lock()
        self.preview_locks = weakref.WeakValueDictionary()
        self.routes = {}
        self.subtitles = Subtitles()
        targets = config.get("targets", [] if config.get("autoRoots") else [{}])
        if config.get("autoRoots"):
            require(
                not {"numberedRelease", "alternateEpisodes", "seriesId", "seasonId"}
                & config.keys(),
                "invalid_auto_scope",
            )
            for root in config["autoRoots"]:
                discovery.directory(root["local"])
                discovery.directory(root["embyFolder"])
        for item in targets:
            if (
                "targets" in config
                and not {
                    "title",
                    "seriesId",
                    "tmdbId",
                    "seasonId",
                    "season",
                    "episodes",
                    "local",
                }
                <= item.keys()
            ):
                raise ValueError(
                    "Each target needs a complete series and season identity"
                )
            repair = Repair({**config, **item})
            c = repair.c
            for number in c["episodes"]:
                key = (c["title"], c["season"], number)
                if key in self.routes:
                    raise ValueError("Ambiguous episode scope")
                self.routes[key] = repair

    def automatic(self, key):
        title, season, number = key
        require(
            self.config.get("autoRoots")
            and not any(k[:2] == key[:2] for k in self.routes),
            "outside_scope",
        )
        target = discovery.resolve(self.config, title, season, number)
        return Repair({**self.config, **target}, automatic=True)

    def call(self, name, args):
        require(isinstance(args, dict), "invalid_arguments")
        key = (args.get("title"), args.get("season"), args.get("episode"))
        title, season, number = key
        require(
            isinstance(title, str)
            and 0 < len(title) <= 128
            and type(season) is int
            and season > 0
            and type(number) is int
            and number > 0,
            "invalid_arguments",
        )
        if name in ("subtitle_preview", "subtitle_apply", "subtitle_status"):
            repair = self.routes.get(key) or self.automatic(key)
            return self.subtitles.call(repair, name, args)
        if name == "preview":
            # Concurrent first pages must not establish competing samples for one gap.
            with self.lock:
                gate = self.preview_locks.setdefault(key, threading.Lock())
            with gate:
                return self.episode_call(key, name, args)
        return self.episode_call(key, name, args)

    def episode_call(self, key, name, args):
        if key in self.routes:
            return self.routes[key].call(name, args)
        require(
            name in ("preview", "apply", "status") and not args.get("alternate"),
            "outside_scope",
        )
        with self.lock:
            now = time.monotonic()
            self.pending = {
                k: (deadline, repair)
                for k, (deadline, repair) in self.pending.items()
                if deadline > now or repair.publishing
            }
            active = self.pending.get(key)
        if name == "apply":
            require(active, "invalid_or_used_selection")
            repair = active[1]
        elif active and active[1].publishing:
            repair = active[1]
        else:
            repair = self.automatic(key)
            if name == "preview" and active:
                require(active[1].c == repair.c, "target_changed")
                repair = active[1]
        result = repair.call(name, args)
        if result["status"] in ("approval_required", "more_candidates"):
            with self.lock:
                previous = self.pending.get(key)
                require(not previous or previous[1] is repair, "target_changed")
                require(previous or len(self.pending) < 32, "too_many_plans")
                self.pending[key] = (time.monotonic() + 600, repair)
        return {**result, "resolvedSeriesId": repair.c["seriesId"]}


def tools():
    common = {
        "title": {"type": "string", "maxLength": 128},
        "season": {"type": "integer", "minimum": 1},
        "episode": {"type": "integer", "minimum": 1},
    }
    alternate = {
        "type": "boolean",
        "description": "True only to add another version to an existing episode. Preserve the preview's value on apply.",
    }
    numbered = {
        "type": "boolean",
        "description": "Only for an explicitly permitted numbered MKV edition to fill one missing episode. Keep true on apply.",
    }
    target = {
        **common,
        "sourceId": {"type": "string", "pattern": "^mediasource_[0-9]{1,20}$"},
    }
    for name, description in [
        (
            "subtitle_preview",
            "Preview one Chinese-labelled SRT from other versions of this Emby episode for a published trackless version. Never writes.",
        ),
        (
            "subtitle_apply",
            "After approval create one new SRT for the exact previewed version, keeping all originals. Copy selection, cues and width from preview. Never retry.",
        ),
        (
            "subtitle_status",
            "Check an earlier subtitle installation against the file and Emby track. No writes or retries.",
        ),
    ]:
        fields = target.copy()
        if name == "subtitle_apply":
            fields.update(
                selection={"type": "string", "pattern": "^[a-f0-9]{32}$"},
                width={"type": "integer", "minimum": 1},
                cues={"type": "integer", "minimum": 1},
            )
        yield {
            "name": name,
            "description": description,
            "inputSchema": {
                "type": "object",
                "properties": fields,
                "required": list(fields),
                "additionalProperties": False,
            },
        }
    for name, description, extra in [
        (
            "preview",
            (
                "Read a single episode plan for an exact pair or a numbered video. Use the series title. "
                "Follow more_candidates only with its offset. coverage.hasMore=false ends the sample. "
                "Incomplete shares could not be checked fully. No transfers or library changes."
            ),
            {
                "offset": {"type": "integer", "minimum": 0, "maximum": 18},
                "alternate": alternate,
                "numbered": numbered,
            },
        ),
        (
            "apply",
            (
                "After approval of this exact preview, save only the listed files, create only new "
                "STRM and companion files, then notify Emby. Never copy across drives or retry."
            ),
            {
                "selection": {"type": "string", "pattern": "^[a-f0-9]{32}$"},
                "alternate": alternate,
                "numbered": numbered,
            },
        ),
        (
            "status",
            "Read progress of a single episode repair. Confirm playback independently.",
            {},
        ),
    ]:
        yield {
            "name": name,
            "description": description,
            "inputSchema": {
                "type": "object",
                "properties": {**common, **extra},
                "required": list(common) + (["selection"] if name == "apply" else []),
                "additionalProperties": False,
            },
        }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def send(self, status, value=None):
        raw = json.dumps(value).encode() if value is not None else b""
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.send(405)

    def do_POST(self):
        if (
            self.path != "/mcp"
            or self.headers.get("Origin")
            or not hmac.compare_digest(
                self.headers.get("Authorization", "").encode(),
                self.server.authorization,
            )
        ):
            return self.send(403)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 16384:
                return self.send(413)
            req = json.loads(self.rfile.read(size))
            if req["jsonrpc"] != "2.0":
                return self.send(400)
            method = req["method"]
        except (ValueError, TypeError, KeyError):
            return self.send(400)
        if "id" not in req:
            return self.send(202)
        envelope = {"jsonrpc": "2.0", "id": req["id"]}
        if method == "initialize":
            result = {
                "protocolVersion": "2025-06-18",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "episodes", "version": "1.0"},
            }
        elif method == "tools/list":
            result = {"tools": list(tools())}
        elif method == "ping":
            result = {}
        elif method == "tools/call":
            try:
                params = req["params"]
                out = self.server.repair.call(params["name"], params["arguments"])
            except Stop as exc:
                out = {"error": str(exc)}
            except Exception:  # noqa: BLE001 - provider exceptions can include credentials
                out = {"error": "unconfirmed_check_status"}
            result = {
                "isError": "error" in out,
                "structuredContent": out,
                "content": [
                    {"type": "text", "text": json.dumps(out, ensure_ascii=False)}
                ],
            }
        else:
            return self.send(
                200,
                {**envelope, "error": {"code": -32601, "message": "Unknown method"}},
            )
        self.send(200, {**envelope, "result": result})


def verify_publications(targets):
    """Check the original drive and companions even if Emby already has an item."""
    failures = 0
    checked = 0
    entries = {r.key(k[2]): (k, r) for k, r in targets.routes.items()}
    if targets.config.get("autoRoots"):
        for path in Path(targets.config["state"]).glob("*-*-*.json"):
            if path not in entries and re.fullmatch(
                r"[0-9]+-[0-9]+-[0-9]+\.json", path.name
            ):
                entries[path] = None
    for path, entry in entries.items():
        if not path.is_file():
            continue
        checked += 1
        result = {}
        try:
            if entry is None:
                scope = json.loads(path.read_bytes())["binding"]
                key = (scope["title"], scope["season"], scope["episode"])
                repair = targets.automatic(key)
                require(path == repair.key(key[2]), "target_changed")
            else:
                key, repair = entry
            title, season, number = key
            result.update(title=title, season=season, episode=number)
            receipt = repair.read_receipt(number)
            if receipt.get("status") not in (
                "indexed",
                "refreshing",
                "refresh_unconfirmed",
            ):
                raise Stop("reconcile")
            plan, route, cues = repair.verify_source(number, receipt)
            result.update(source="verified", route=route, cues=cues)
            indexed = repair.indexed(number, receipt, plan)
            result["indexed"] = bool(indexed)
            if indexed:
                result["sourceId"] = indexed["sourceId"]
                if "pairedSubtitle" in indexed:
                    result["pairedSubtitle"] = indexed["pairedSubtitle"]
            subtitle = targets.subtitles.verify(repair, number)
            if subtitle:
                result.update(cues=subtitle["cues"], subtitle=subtitle["status"])
        except Exception as error:  # noqa: BLE001 - never log provider errors containing signed URLs
            result["error"] = str(error) if isinstance(error, Stop) else "check_failed"
            failures += 1
        print(json.dumps(result, ensure_ascii=False))
    return 1 if failures or not checked else 0


def locate(targets, title, season, number):
    """Verify the mount and local gap without any provider search or writes."""
    key = title, season, number
    repair = targets.routes.get(key) or targets.automatic(key)
    existing = repair.library.episode(number)
    result = {
        "mode": "auto" if repair.automatic else "configured",
        "season": season,
        "episode": number,
    }
    if existing:
        return {**result, "status": "existing", "versions": existing["versions"]}
    plan = repair.target(number)
    if repair.automatic:
        plan["directoryEvidence"] = discovery.check_directory(repair.c, number)
    repair.validate_target(plan)
    return {**result, "status": "gap", "sourceFiles": len(repair.files(plan))}


if __name__ == "__main__":
    with open("/run/episodes.json") as config:
        settings = json.load(config)
    key = settings.pop("key")
    if len(key) < 32 or key in (settings["embyKey"], settings["openlistKey"]):
        raise ValueError("Use a separate private key")
    targets = Targets(settings)
    if sys.argv[1:] == ["--verify-published"]:
        raise SystemExit(verify_publications(targets))
    if len(sys.argv) == 5 and sys.argv[1] == "--locate":
        try:
            print(
                json.dumps(
                    locate(targets, sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
                )
            )
        except Exception as error:  # noqa: BLE001 - hide provider details
            print(
                json.dumps(
                    {"error": str(error) if isinstance(error, Stop) else "check_failed"}
                )
            )
            raise SystemExit(1) from None
        raise SystemExit(0)
    if sys.argv[1:]:
        raise SystemExit("Unknown argument")
    server = ThreadingHTTPServer(("0.0.0.0", 9082), Handler)
    server.authorization = ("Bearer " + key).encode()
    server.repair = targets
    server.serve_forever()
