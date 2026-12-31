"""Private, stateless streamable HTTP MCP endpoint. Never expose on a host port."""

import hmac
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from library import Stop
from repair import Repair


def tools():
    common = {
        "title": {"type": "string", "maxLength": 128},
        "season": {"type": "integer", "minimum": 1},
        "episode": {"type": "integer", "minimum": 1},
    }
    for name, description, extra in [
        (
            "preview",
            (
                "Read one missing Emby episode's exact video and SRT plan. Use the series title. "
                "Follow more_candidates with its offset. No transfers or library changes."
            ),
            {"offset": {"type": "integer", "minimum": 0, "maximum": 18}},
        ),
        (
            "apply",
            (
                "After approval of this exact preview, save the pair if needed, create only new "
                "subtitle and STRM files, then refresh this season. Never copy across drives or retry."
            ),
            {"selection": {"type": "string", "pattern": "^[a-f0-9]{32}$"}},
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


if __name__ == "__main__":
    with open("/run/episodes.json") as config:
        settings = json.load(config)
    key = settings.pop("key")
    if len(key) < 32 or key in (settings["embyKey"], settings["openlistKey"]):
        raise ValueError("Use a separate private key")
    server = ThreadingHTTPServer(("0.0.0.0", 9082), Handler)
    server.authorization = ("Bearer " + key).encode()
    server.repair = Repair(settings)
    server.serve_forever()
