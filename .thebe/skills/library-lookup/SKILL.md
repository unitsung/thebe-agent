---
name: library-lookup
description: Find a movie or series in the Emby or Jellyfin library and read its overview, year, genres, and cast. Use when the user asks whether a title is in the library, what it is about, or who is in it.
---

# Library lookup

Use Core's library lookup tools.

For a film use media_check with intent library, type movie, title alone as
query and known year and tmdbId. Emby may index a movie STRM as Video.
For playback copy results.libraryCard unchanged into a closed ```thebe:library
fence, JSON on its own line. movie_indexed and episode_indexed are catalog
entries. A stream header cannot confirm player start. Offer candidateCards
in separate fences for manual selection, retaining year and provider.
Never order a copy or invent IDs, URLs or instance mappings.

For a specific Emby episode in Code Mode, call media_check with intent library,
query (series title only), season and episode. Omit provider unless the user
explicitly limits the lookup to Emby. For 随便 prefer the exact series over
a sequel or spin-off, starting at the first episode. For 第三集 keep the
chosen library, series and season and look up episode 3 again, without
carrying over the previous episode's item or source ID.
On a confirmed gap, library may verify
an existing publication with episodes status. Never preview or submit a repair
for a lookup. For episode_found or source_ready copy the whole
results.libraryCard into one thebe:library fence when the user wants to watch.
For an existing version use intent library with at most one selector.
Pass videoWidth for width in pixels, sourceId for the exact choice,
switchFrom for any other working version
excluding the current source ID, or anyVerified:true when any working version
is acceptable. Use the previous card's source_id or the sourceId from
episode.versions. If the current version is unclear, ask before switching.
Use results.libraryCard unchanged. On no_other_verified_version or a stale
selection explain the result without a card. A different
subtitle count does not establish quality or the language of the audio.
For stream_unconfirmed the catalog still lists the episode. Explain what
failed and offer to check its path. Do not send a playback card, repeat a
transfer, or conclude that the cloud original is gone. For alternate_versions
only entries in versionCards passed the stream check. Resolve a requested
choice with library, preserving source_id. Never send a generic card.
Ask before choosing a different version.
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

Only when asked to add Chinese subtitles from the same episode's other versions,
identify the trackless target with library. Call subtitles with prepareSubtitle:true,
query, season, episode and sourceId. Omit provider and searchSubtitles. For
approval_required explain one new SRT, preserving originals and uncertain sync.
Pass results.subtitleRepair.apply unchanged to mcp__episodes__subtitle_apply
once through approval. Stop on denial. Check mcp__episodes__subtitle_status
with title, season, episode and sourceId after a save or uncertain response.
Only subtitle_indexed confirms the track. Never retry writes or show the selection.

## Read the record

- Call `emby_item` or `jellyfin_item` with that verified id before describing the overview, genres, or cast.
- People are the library record: name, role, and type. Do not invent a biography.
- `communityRating` is the media server's own rating. Label it as such. Do not present it as a Douban score, and do not invent a rating the tool did not return.
- A missing item comes back empty. Say that it was not found. Search by title and year before treating a title alone as a library id.

When the search fails, report the failure. Do not claim the library contains a title the tool did not return. If the lookup tools are not available, that server is not configured.
