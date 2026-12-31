---
name: library-lookup
description: Find a movie or series in the Emby or Jellyfin library and read its overview, year, genres, and cast. Use when the user asks whether a title is in the library, what it is about, or who is in it.
---

# Library lookup

Use Core's library lookup tools.

For a specific Emby episode in Code Mode, call media_check with intent library,
query (series title only), season and episode. Omit provider unless the user
explicitly limits the lookup to Emby. On a confirmed gap, library may verify
an existing publication with episodes status. Never preview or submit a repair
for a lookup. For episode_found or source_ready copy the whole
results.libraryCard into one thebe:library fence when the user wants to watch.
For a specific version, use the corresponding results.versionCards entry
unchanged. Match source_id to the requested episode.versions sourceId. If
versions have reordered, follow the previously chosen ID. If that ID is gone
or the choice is unclear, ask for a new choice without a card. A different
subtitle count does not establish quality or the language of the audio.
For stream_unconfirmed the catalog still lists the episode. Explain what
failed and offer to check its path. Do not send a playback card, repeat a
transfer, or conclude that the cloud original is gone. For alternate_versions
only entries in versionCards passed the stream check. Match by ID even if the
first version failed. Ask before choosing a different version.
Otherwise explain the missing or ambiguous entry without a card. Never substitute
a series, another episode or a player URL. Catalog evidence cannot prove playback.

## Find the title

- Search with `emby_search` or `jellyfin_search`, using the server that is configured. Pass the title as `query`. Pass a cast or crew name as `person`. Pass a known release year as `year`.
- Page with `startIndex` and `limit` (1-40). The default types are Movie and Series.
- Keep the item id, title, type, and year from the result. A later request such as "the second one" must still resolve to that id.

## Check subtitles for one episode

Use `media_check` with intent `subtitles`, query, season and episode.
Include an exact `sourceId` for an already chosen version. Ask on ambiguity.
For an explicit subtitle search add `searchSubtitles: true` and omit provider.
Distinguish original tracks, distinct byte-identical SRT export groups and
unchecked tracks. Han characters do not prove language or translation.
Duration checks cannot prove sync. Report Mediary candidates separately.
Do not display subtitle text or change the library.

## Read the record

- Call `emby_item` or `jellyfin_item` with that verified id before describing the overview, genres, or cast.
- People are the library record: name, role, and type. Do not invent a biography.
- `communityRating` is the media server's own rating. Label it as such. Do not present it as a Douban score, and do not invent a rating the tool did not return.
- A missing item comes back empty. Say that it was not found. Search by title and year before treating a title alone as a library id.

When the search fails, report the failure. Do not claim the library contains a title the tool did not return. If the lookup tools are not available, that server is not configured.
