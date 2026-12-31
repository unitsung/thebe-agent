"""Private, stateless streamable HTTP MCP endpoint. Never expose on a host port."""

import hmac
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from library import Stop
from repair import Repair


class Targets:
    def __init__(self, config):
        self.routes = {}
        targets = config.get("targets", [{}])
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

    def call(self, name, args):
        if not isinstance(args, dict):
            raise Stop("invalid_arguments")
        repair = self.routes.get(
            (args.get("title"), args.get("season"), args.get("episode"))
        )
        if not repair:
            raise Stop("outside_scope")
        return repair.call(name, args)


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
    for name, description, extra in [
        (
            "preview",
            (
                "Read a single episode plan for an exact pair or a numbered video. Use the series title. "
                "Follow more_candidates with its offset. No transfers or library changes."
            ),
            {
                "offset": {"type": "integer", "minimum": 0, "maximum": 18},
                "alternate": alternate,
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
    for (title, season, number), repair in targets.routes.items():
        path = repair.key(number)
        if not path.is_file():
            continue
        checked += 1
        result = {"title": title, "season": season, "episode": number}
        try:
            receipt = json.loads(path.read_bytes())
            if receipt.get("status") not in (
                "indexed",
                "refreshing",
                "refresh_unconfirmed",
            ):
                raise Stop("reconcile")
            _, route, cues = repair.verify_source(number, receipt)
            result.update(source="verified", route=route, cues=cues)
            result["indexed"] = bool(repair.indexed(number, receipt))
        except Exception as error:  # noqa: BLE001 - never log provider errors containing signed URLs
            result["error"] = str(error) if isinstance(error, Stop) else "check_failed"
            failures += 1
        print(json.dumps(result, ensure_ascii=False))
    return 1 if failures or not checked else 0


if __name__ == "__main__":
    with open("/run/episodes.json") as config:
        settings = json.load(config)
    key = settings.pop("key")
    if len(key) < 32 or key in (settings["embyKey"], settings["openlistKey"]):
        raise ValueError("Use a separate private key")
    targets = Targets(settings)
    if sys.argv[1:] == ["--verify-published"]:
        raise SystemExit(verify_publications(targets))
    if sys.argv[1:]:
        raise SystemExit("Unknown argument")
    server = ThreadingHTTPServer(("0.0.0.0", 9082), Handler)
    server.authorization = ("Bearer " + key).encode()
    server.repair = targets
    server.serve_forever()
