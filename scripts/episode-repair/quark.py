"""Optional OpenStrm discovery and single-pair acquisition via quark-auto-save."""

import json
import re
from urllib.parse import urlsplit

from library import Stop, fingerprint, request, require, select


def discover(config):
    url = config["url"]
    headers = {
        **config["headers"],
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
    }

    def rpc(method, params, seq=None):
        body = {"jsonrpc": "2.0", "method": method, "params": params}
        if seq:
            body["id"] = seq
        with request("POST", url, headers=headers, json=body) as r:
            require(r.status_code in (200, 202), "search_unavailable")
            if r.headers.get("Mcp-Session-Id"):
                headers["Mcp-Session-Id"] = r.headers["Mcp-Session-Id"]
            if seq:
                text = r.content.decode("utf-8")
                frames = (
                    [text]
                    if text.lstrip().startswith("{")
                    else [
                        s[5:].strip() for s in text.split("\n") if s.startswith("data:")
                    ]
                )
                for frame in frames:
                    if not frame:
                        continue
                    reply = json.loads(frame)
                    if reply.get("id") == seq and "result" in reply:
                        return reply["result"]
                raise Stop("search_unavailable")

    rpc(
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "Thebe", "version": "1"},
        },
        1,
    )
    rpc("notifications/initialized", {})
    result = rpc(
        "tools/call",
        {
            "name": "resource_search",
            "arguments": {"keyword": config["title"], "kinds": ["quark"], "limit": 20},
        },
        2,
    )
    require(not result.get("isError"), "search_unavailable")
    data = result.get("structuredContent") or json.loads(result["content"][0]["text"])
    require(data.get("complete") is True, "partial_search")
    links = []
    for group in data["groups"]:
        if group["kind"] == "quark":
            for item in group["items"]:
                link = item["link"]
                u = urlsplit(link)
                if (
                    u.scheme == "https"
                    and u.netloc == "pan.quark.cn"
                    and re.fullmatch(r"/s/[a-zA-Z0-9_-]+/?", u.path)
                    and link not in links
                ):
                    links.append(link)
    return links


def account(settings):
    from quark_auto_save import Config, Quark

    with open(settings["quarkConfig"]) as file:
        cookies = Config.get_cookies(json.load(file)["cookie"])
    require(len(cookies) == 1, "need_one_quark_account")
    return Quark(cookies[0])


def inspect(q, link, stem):
    pwd, code, root, _ = q.extract_url(link)
    response = q.get_stoken(pwd, code)
    if response.get("code") != 0:
        return
    token = response["data"]["stoken"]
    queue = [(root, 0)]
    for _ in range(8):
        if not queue:
            break
        folder, depth = queue.pop(0)
        result = q.get_detail(pwd, token, folder)
        if result.get("code") != 0:
            return
        rows = result["data"]["list"]
        if result.get("metadata", {}).get("_total") != len(rows):
            return
        try:
            pair = select(rows, stem, "file_name", "dir")
        except Stop:
            return
        if pair:
            signature = fingerprint(
                json.dumps(
                    [(r["fid"], r["file_name"], r["size"]) for r in pair]
                ).encode()
            )
            return signature, pair, pwd, token
        if depth < 4:
            queue.extend((r["fid"], depth + 1) for r in rows if r["dir"])
    return None


def acquire(settings, plan):
    q = account(settings)
    result = inspect(q, plan["link"], plan["stem"])
    require(result and result[0] == plan["signature"], "source_changed")
    _, pair, pwd, token = result
    destination = q.get_fids([settings["quarkFolder"]])
    require(len(destination) == 1, "need_existing_inbox")
    fid = destination[0]["fid"]
    names = {r["file_name"] for r in pair}
    listing = q.ls_dir(fid)
    require(
        listing.get("code") == 0
        and not any(r["file_name"] in names for r in listing["data"]["list"]),
        "inbox_changed",
    )
    # One submission, never invoke the QAS save-check (it removes transferred files).
    receipt = q.save_file(
        [p["fid"] for p in pair], [p["share_fid_token"] for p in pair], fid, pwd, token
    )
    require(receipt.get("code") == 0, "transfer_unconfirmed")
