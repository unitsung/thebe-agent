"""Verify one mounted season and its Emby identity. No moves or replacements."""

import hashlib
import os
import re
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit
from xml.etree import ElementTree

import requests


class Stop(Exception):
    """Public error code only. Provider exceptions can contain signed links."""


def require(condition, code="incomplete"):
    if not condition:
        raise Stop(code)


def request(method, url, **options):
    return requests.request(
        method, url, timeout=(4, 16), allow_redirects=False, **options
    )


def data(response):
    with response:
        require(response.status_code == 200, "upstream_unavailable")
        return response.json()


def identity(root, season, number, published=None):
    tag = f"S{season:02d}E{number:02d}"
    matches = [
        p
        for p in root.iterdir()
        if re.search(rf"(?i)(?<![a-z0-9]){tag}(?![a-z0-9])", p.name)
    ]
    entries = [p for p in matches if p.suffix.lower() == ".nfo" and p.stem != published]
    require(len(entries) == 1, "need_unique_episode_nfo")
    nfo = entries[0]
    require(not nfo.is_symlink() and nfo.is_file() and nfo.stat().st_size < 1048576)
    stem = nfo.stem
    require(not re.search(r"[/\\?#%:\x00-\x1f]|\.\.", stem), "unsafe_name")
    raw = nfo.read_bytes()
    require(b"<!DOCTYPE" not in raw.upper())
    node = ElementTree.fromstring(raw)
    require(
        node.tag == "episodedetails"
        and int(node.findtext("season")) == season
        and int(node.findtext("episode")) == number,
        "wrong_episode",
    )
    for p in matches:
        require(not p.is_symlink(), "unsafe_target")
        if p.suffix.lower() in (".strm", ".mkv", ".mp4", ".avi", ".mov", ".ts", ".m4v"):
            require(p.name == (published or stem) + ".strm", "existing_version")
    return stem


def episode_metadata(nfo):
    # Copy descriptive fields only. The old encode's stream details do not apply.
    raw = nfo.read_bytes()
    require(len(raw) < 1048576 and b"<!DOCTYPE" not in raw.upper())
    node = ElementTree.fromstring(raw)
    output = ElementTree.Element("episodedetails")
    for key in (
        "title",
        "season",
        "episode",
        "aired",
        "plot",
        "year",
        "tvdbid",
        "imdbid",
    ):
        value = node.findtext(key)
        if value:
            ElementTree.SubElement(output, key).text = value
    return ElementTree.tostring(output, encoding="utf-8", xml_declaration=True)


def alternate_metadata(season, number, identity):
    output = ElementTree.Element("episodedetails")
    for key, value in (
        ("season", season),
        ("episode", number),
        ("title", identity["name"]),
        ("tvdbid", identity["tvdb"]),
        ("imdbid", identity["imdb"]),
    ):
        if value:
            ElementTree.SubElement(output, key).text = str(value)
    return ElementTree.tostring(output, encoding="utf-8", xml_declaration=True)


def matches_metadata(path, expected):
    # Emby enriches newly indexed NFOs with stream data and additional IDs.
    if not path.is_file() or path.is_symlink() or path.stat().st_size >= 1048576:
        return False
    raw = path.read_bytes()
    if raw == expected:
        return True
    if b"<!DOCTYPE" in raw.upper():
        return False
    try:
        original = ElementTree.fromstring(expected)
        current = ElementTree.fromstring(raw)
    except ElementTree.ParseError:
        return False
    if current.tag != "episodedetails" or original.tag != current.tag:
        return False
    for key in ("season", "episode"):
        if (
            len(current.findall(key)) != 1
            or not original.findtext(key)
            or current.findtext(key) != original.findtext(key)
        ):
            return False
    matched = False
    for provider in ("tvdb", "imdb"):
        value = original.findtext(provider + "id")
        if not value:
            continue
        ids = {
            child.text
            for child in current.findall(provider + "id")
            + current.findall(f"uniqueid[@type='{provider}']")
        }
        if ids and ids != {value}:
            return False
        matched |= bool(ids)
    return matched


def captions(raw):
    require(0 < len(raw) <= 4_000_000, "invalid_subtitle")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("gb18030")
    times = re.findall(
        r"(?m)^(\d{2}:[0-5]\d:[0-5]\d[,.]\d{3})\s+-->\s+(\d{2}:[0-5]\d:[0-5]\d[,.]\d{3})",
        text,
    )
    require(
        times and all(a < b for a, b in times) and "\0" not in text, "invalid_subtitle"
    )
    return text.encode("utf-8"), len(times)


def create_only(path, content):
    # Publish complete files by link. A concurrent library scan cannot see half a URL.
    import secrets

    # Some NAS ACLs allow creation but forbid a subsequent chmod.
    tmp = path.parent / (".thebe-" + secrets.token_hex(16))
    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o640)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(tmp, path)
    finally:
        tmp.unlink()


def fingerprint(raw):
    return hashlib.sha256(raw).hexdigest()


class Library:
    def __init__(self, settings):
        self.c = settings
        self.root = Path(settings["local"])
        self.folder = settings["folder"].rstrip("/")
        require(
            self.root.is_absolute()
            and self.root.resolve() == self.root
            and self.folder.startswith("/")
            and all(s not in ("", ".", "..") for s in self.folder.split("/")[1:])
        )
        for key in ("openlist", "player", "emby"):
            u = urlsplit(settings[key])
            require(
                u.scheme in ("http", "https")
                and u.hostname
                and not u.username
                and not u.password
                and u.path in ("", "/")
                and not u.query
                and not u.fragment
            )

    def emby(self, path, params, method="GET", body=None):
        r = request(
            method,
            self.c["emby"].rstrip("/") + "/emby/" + path,
            headers={"X-Emby-Token": self.c["embyKey"]},
            params=params,
            json=body,
        )
        if method == "POST":
            with r:
                require(r.status_code in (200, 202, 204), "refresh_unconfirmed")
            return
        return data(r)

    def episode(self, number, *, details=False):
        c = self.c
        season = c["season"]
        series = self.emby(
            f"Users/{c['user']}/Items/{c['seriesId']}", {"Fields": "ProviderIds"}
        )
        require(
            series.get("Type") == "Series"
            and series.get("Name") == c["title"]
            and str(series.get("ProviderIds", {}).get("Tmdb")) == str(c["tmdbId"]),
            "identity_mismatch",
        )
        page = self.emby(
            f"Shows/{c['seriesId']}/Episodes",
            {
                "Season": season,
                "UserId": c["user"],
                "Limit": 500,
                "Fields": "MediaSources,MediaStreams,Path",
            },
        )
        rows = page["Items"]
        require(rows and len(rows) == page.get("TotalRecordCount"), "partial_season")
        found = []
        folder = c.get("embyFolder")
        sibling = False
        for row in rows:
            if row.get("IsMissing") or row.get("LocationType") == "Virtual":
                continue
            first = row.get("IndexNumber")
            last = row.get("IndexNumberEnd") or first
            require(
                row.get("ParentIndexNumber") == season
                and row.get("SeasonId") == c["seasonId"]
                and isinstance(first, int)
                and 0 < first <= last,
                "partial_season",
            )
            if first <= number <= last:
                found.append(row)
            elif folder and row.get("Path"):
                path = Path(row["Path"])
                if str(path.parent) == folder and path.suffix.lower() == ".strm":
                    local = self.root / path.name
                    sibling |= local.is_file() and not local.is_symlink()
        require(len(found) <= 1, "ambiguous_version")
        if found:
            item = found[0]
            if details or (
                item["IndexNumber"] == number
                and (item.get("IndexNumberEnd") or number) == number
            ):
                require(
                    item["IndexNumber"] == number
                    and (item.get("IndexNumberEnd") or number) == number
                    and str(item["Id"]).isdigit(),
                    "ambiguous_version",
                )
                detail = self.emby(
                    f"Users/{c['user']}/Items/{item['Id']}",
                    {"Fields": "MediaSources,Path,ProviderIds"},
                )
                require(
                    detail.get("Type") == "Episode"
                    and detail.get("Id") == item["Id"]
                    and detail.get("SeriesId")
                    == c.get("physicalSeriesId", c["seriesId"])
                    and detail.get("SeasonId") == c["seasonId"]
                    and detail.get("ParentIndexNumber") == season
                    and detail.get("IndexNumber") == number
                    and (detail.get("IndexNumberEnd") or number) == number,
                    "identity_mismatch",
                )
                if details:
                    return detail
                item = detail
            sources = item.get("MediaSources") or []
            return {
                "status": "existing",
                "versions": len(sources),
                "subtitles": sum(
                    s.get("Type") == "Subtitle"
                    for source in sources
                    for s in source.get("MediaStreams") or []
                ),
                "playback": "unverified",
            }
        if folder:
            require(sibling, "season_folder_mismatch")

    def alternate_target(self, number):
        item = self.episode(number, details=True)
        require(item, "need_existing_episode")
        path = Path(item.get("Path") or "")
        local = self.root / path.name
        require(
            str(path.parent) == self.c["embyFolder"]
            and path.suffix.lower() == ".strm"
            and local.is_file()
            and not local.is_symlink(),
            "season_folder_mismatch",
        )
        ids = item.get("ProviderIds") or {}
        tvdb, imdb = ids.get("Tvdb"), ids.get("Imdb")
        require(
            (tvdb or imdb)
            and (not tvdb or re.fullmatch(r"[1-9]\d*", tvdb))
            and (not imdb or re.fullmatch(r"tt\d+", imdb)),
            "need_episode_id",
        )
        sources = item.get("MediaSources") or []
        source_ids = [s.get("Id") for s in sources]
        require(
            0 < len(sources) < 10
            and all(source_ids)
            and len(set(source_ids)) == len(sources),
            "ambiguous_version",
        )
        return {
            "id": item["Id"],
            "sources": sorted(source_ids),
            "name": item["Name"],
            "tvdb": tvdb,
            "imdb": imdb,
        }

    def indexed_source(self, number, link):
        item = self.episode(number, details=True)
        if not item:
            return None
        matches = [
            source
            for source in item.get("MediaSources") or []
            if source.get("Path") == link
        ]
        require(len(matches) <= 1, "ambiguous_version")
        if not matches:
            return None
        source = matches[0]
        sid = source.get("Id")
        require(
            isinstance(sid, str)
            and sid
            and sum(s.get("Id") == sid for s in item["MediaSources"]) == 1,
            "ambiguous_version",
        )
        return item["Id"], source

    def refresh(self, stem):
        # Virtual Emby seasons may have no filesystem path to rescan.
        if folder := self.c.get("embyFolder"):
            return self.emby(
                "Library/Media/Updated",
                {},
                "POST",
                {
                    "Updates": [
                        {"Path": folder + "/" + stem + ".strm", "UpdateType": "Created"}
                    ]
                },
            )
        self.emby(
            "Items/" + self.c["seasonId"] + "/Refresh",
            {
                "Recursive": "true",
                "ReplaceAllMetadata": "false",
                "ReplaceAllImages": "false",
                "MetadataRefreshMode": "Default",
                "ImageRefreshMode": "Default",
            },
            "POST",
        )

    def fs(self, method, **body):
        reply = data(
            request(
                "POST",
                self.c["openlist"].rstrip("/") + "/api/fs/" + method,
                headers={"Authorization": self.c["openlistKey"]},
                json=body,
            )
        )
        require(reply.get("code") == 200, "openlist_unavailable")
        return reply["data"]

    def files(self, stem, video=None):
        page = self.fs("list", path=self.folder, refresh=True, page=1, per_page=100)
        rows = page.get("content") or []
        require(page.get("total") == len(rows), "partial_folder")
        if video:
            selected = [r for r in rows if r["name"] == video]
            require(
                not selected
                or (
                    len(selected) == 1
                    and not selected[0]["is_dir"]
                    and selected[0]["size"] > 4096
                ),
                "ambiguous_video",
            )
            return selected
        return select(rows, stem, "name", "is_dir")

    def stream(self, name, size, subtitle=False):
        path = self.folder + "/" + name
        f = self.fs("get", path=path)
        require(
            f["name"] == name and f["size"] == size and f["is_dir"] is False,
            "source_changed",
        )
        sign = f.get("sign", "")
        require(re.fullmatch(r"[A-Za-z0-9_=-]+:0", sign), "need_stable_signature")
        end = size - 1 if subtitle else min(4095, size - 1)
        require(0 <= end < 4_000_000)
        for mode in ("d", "p"):
            url = (
                self.c["player"].rstrip("/")
                + "/"
                + mode
                + quote(path)
                + "?sign="
                + sign
            )
            target = url
            try:
                for _ in range(3):
                    with request(
                        "GET",
                        target,
                        stream=True,
                        headers={
                            "Range": f"bytes=0-{end}",
                            "Accept-Encoding": "identity",
                        },
                    ) as r:
                        if r.is_redirect and mode == "d":
                            redirect = urljoin(target, r.headers["Location"])
                            u = urlsplit(redirect)
                            if (
                                u.scheme != "https"
                                or u.username
                                or u.password
                                or u.port not in (None, 443)
                                or u.hostname not in self.c.get("cdnHosts", [])
                            ):
                                break
                            target = redirect
                            continue
                        if (
                            r.status_code != 206
                            or r.headers.get("Content-Range") != f"bytes 0-{end}/{size}"
                        ):
                            break
                        block = r.raw.read(end + 1)
                        if len(block) != end + 1:
                            break
                        if not subtitle:
                            if name.endswith(".mp4"):
                                if block[4:8] != b"ftyp":
                                    break
                            elif not block.startswith(b"\x1aE\xdf\xa3"):
                                break
                        # Keep the renewable OpenList path, never a temporary CDN redirect.
                        return url, ("cdn" if target != url else "openlist"), block
            except requests.RequestException:
                continue
        raise Stop("range_unavailable")


def select(rows, stem, name_key, dir_key):
    wanted = {stem + ".mkv", stem + ".srt"}
    matches = [r for r in rows if r[name_key] in wanted]
    if not matches:
        return []
    require(
        len(matches) == 2
        and {r[name_key] for r in matches} == wanted
        and all(
            not r[dir_key] and type(r["size"]) is int and r["size"] > 0 for r in matches
        ),
        "partial_or_ambiguous_pair",
    )
    matches.sort(key=lambda x: x[name_key])
    require(
        matches[0]["size"] > 4096 and matches[1]["size"] <= 4_000_000, "invalid_size"
    )
    return matches
