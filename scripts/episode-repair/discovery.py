"""Resolve one Emby gap inside operator-mounted directories, never a client path."""

import os
import re
from pathlib import Path
from xml.etree import ElementTree

from library import Library, episode_metadata, fingerprint, identity, require


def directory(value):
    path = Path(value)
    require(
        path.is_absolute()
        and path != Path("/")
        and ".." not in path.parts
        and str(path) == value,
        "unsafe_target",
    )
    return path


def local_folder(roots, remote):
    matches = []
    for root in roots:
        base = directory(root["embyFolder"])
        if remote.is_relative_to(base):
            local = directory(root["local"]) / remote.relative_to(base)
            require(
                local.resolve() == local and local.is_dir(), "season_folder_mismatch"
            )
            matches.append(local)
    require(matches, "outside_scope")
    require(len(matches) == 1, "ambiguous_season_folder")
    return matches[0]


def physical_series(lib, series, rows):
    ids = {row.get("SeriesId") for row in rows}
    require(len(ids) == 1, "ambiguous_season_folder")
    sid = ids.pop()
    if sid == series["Id"]:
        return series
    # A merged search result can point at a different library than its season.
    require(re.fullmatch("[1-9][0-9]*", sid or ""), "identity_mismatch")
    details = []
    for item_id in (series["Id"], sid):
        item = lib.emby(
            f"Users/{lib.c['user']}/Items/{item_id}", {"Fields": "Path,ProviderIds"}
        )
        require(
            item.get("Id") == item_id
            and item.get("Type") == "Series"
            and item.get("Name") == series["Name"]
            and item.get("ProductionYear")
            and item.get("ProviderIds", {}).get("Tmdb")
            == series["ProviderIds"]["Tmdb"],
            "identity_mismatch",
        )
        details.append(item)
    primary, other = details
    require(primary["ProductionYear"] == other["ProductionYear"], "identity_mismatch")
    left, right = [
        {k.lower(): str(v) for k, v in item.get("ProviderIds", {}).items() if v}
        for item in details
    ]
    require(
        all(left[k] == right[k] for k in {"tvdb", "imdb"} & left.keys() & right.keys()),
        "identity_mismatch",
    )
    return other


def resolve(config, title, season, number):
    roots = config["autoRoots"]
    lib = Library({**config, "local": roots[0]["local"]})
    page = lib.emby(
        f"Users/{config['user']}/Items",
        {
            "SearchTerm": title,
            "Recursive": "true",
            "IncludeItemTypes": "Series",
            "Limit": 5,
            "Fields": "Path,ProviderIds",
        },
    )
    rows = page["Items"]
    require(
        len(rows) == 1 and page.get("TotalRecordCount", 1) in (0, 1),
        "ambiguous_series",
    )
    series = rows[0]
    tmdb = str(series.get("ProviderIds", {}).get("Tmdb") or "")
    require(
        series.get("Name") == title
        and series.get("Type") == "Series"
        and re.fullmatch("[1-9][0-9]*", series["Id"])
        and re.fullmatch("[1-9][0-9]*", tmdb),
        "identity_mismatch",
    )
    page = lib.emby(
        f"Shows/{series['Id']}/Episodes",
        {"Season": season, "UserId": config["user"], "Limit": 500, "Fields": "Path"},
    )
    rows = page["Items"]
    require(rows and len(rows) == page.get("TotalRecordCount"), "partial_season")
    rows = [
        r for r in rows if not r.get("IsMissing") and r.get("LocationType") != "Virtual"
    ]
    physical = physical_series(lib, series, rows)
    home = directory(physical["Path"])
    folders = set()
    siblings = []
    for row in rows:
        require(
            row.get("ParentIndexNumber") == season
            and re.fullmatch("[1-9][0-9]*", row.get("SeasonId") or "")
            and type(row.get("IndexNumber")) is int,
            "identity_mismatch",
        )
        path = directory(row.get("Path", ""))
        require(
            path.suffix.lower() == ".strm" and path.is_relative_to(home),
            "season_folder_mismatch",
        )
        folders.add((row["SeasonId"], path.parent))
        if (
            not row["IndexNumber"]
            <= number
            <= (row.get("IndexNumberEnd") or row["IndexNumber"])
        ):
            siblings.append(path.name)
    require(len(folders) == 1, "ambiguous_season_folder")
    season_id, remote = folders.pop()
    local = local_folder(roots, remote)
    require(
        any(
            (local / name).is_file() and not (local / name).is_symlink()
            for name in siblings
        ),
        "season_folder_mismatch",
    )
    return {
        "title": title,
        "seriesId": series["Id"],
        "physicalSeriesId": physical["Id"],
        "tmdbId": tmdb,
        "seasonId": season_id,
        "season": season,
        "episodes": [number],
        "local": str(local),
        "embyFolder": str(remote),
    }


def binding(settings, number):
    return {
        "title": settings["title"],
        "season": settings["season"],
        "episode": number,
        "seriesId": settings["seriesId"],
        "physicalSeriesId": settings.get("physicalSeriesId", settings["seriesId"]),
        "seasonId": settings["seasonId"],
        "tmdbId": settings["tmdbId"],
        "folder": fingerprint(settings["embyFolder"].encode()),
    }


def check_directory(settings, number):
    root = Path(settings["local"])
    require(root.resolve() == root and root.is_dir(), "season_folder_mismatch")
    stem = identity(root, settings["season"], number)
    require(os.access(root, os.W_OK | os.X_OK), "season_not_writable")
    stat = root.stat()
    return (
        stat.st_dev,
        stat.st_ino,
        fingerprint((root / (stem + ".nfo")).read_bytes()),
    )


def first_season(lib, stem):
    c = lib.c
    require(c.get("autoNumbered") is True and c["season"] == 1, "outside_scope")
    series = lib.emby(
        f"Users/{c['user']}/Items/{c['physicalSeriesId']}", {"Fields": "ProviderIds"}
    )
    year = series.get("ProductionYear")
    require(
        series.get("Id") == c["physicalSeriesId"]
        and series.get("Name") == c["title"]
        and series.get("Type") == "Series"
        and str(series.get("ProviderIds", {}).get("Tmdb")) == c["tmdbId"]
        and type(year) is int
        and 1900 <= year <= 2099,
        "identity_mismatch",
    )
    metadata = ElementTree.fromstring(episode_metadata(lib.root / (stem + ".nfo")))
    require(
        metadata.findtext("tvdbid") or metadata.findtext("imdbid"), "identity_mismatch"
    )
    numbers = []
    for path in lib.root.glob("*.nfo"):
        if re.fullmatch(r"Thebe\.S01E\d{2}\.nfo", path.name):
            continue
        match = re.search(r"(?i)(?<![a-z0-9])S01E(\d{2,})(?![a-z0-9])", path.stem)
        if match:
            require(not path.is_symlink() and path.is_file(), "unsafe_target")
            numbers.append(int(match[1]))
    count = len(numbers)
    require(
        2 <= count <= 99 and sorted(numbers) == list(range(1, count + 1)),
        "partial_season",
    )
    return {"title": c["title"], "year": year, "count": count}
