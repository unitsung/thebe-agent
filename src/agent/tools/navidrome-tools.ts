import {
  type NavidromeToolName,
  NAVIDROME_LIBRARY_MODES,
  NAVIDROME_TOOL_DESCRIPTIONS,
  NAVIDROME_TOOL_NAMES,
  NAVIDROME_READ_TOOL_NAMES,
  NAVIDROME_TOOL_SCHEMAS,
  NAVIDROME_WRITE_TOOL_NAMES,
  type NavidromeLibraryMode,
  type NavidromePlaybackMode,
  type NavidromeProvider,
} from "../capabilities/navidrome.ts";
import type { CustomToolDefinition } from "../runtime/interface.ts";
import type { createPolicyEngine } from "../security/policy-engine.ts";
import {
  asObject,
  integerOptional,
  optionalString,
  requiredString,
} from "./tool-args.ts";

// --- navidrome-model-result.ts ---

// Project model observations only. Product capability responses keep their full schema.
// Keep every returned candidate and its identity so follow-up playback stays grounded;
// drop fields a selection never needs (cross-reference ids repeated per row, track numbers, genre).
const BIOGRAPHY_LIMIT = 800;

export function navidromeModelResult(
  name: NavidromeToolName,
  result: unknown,
  args: Record<string, unknown> = {}
): unknown {
  const value = object(result);
  if (!value) return result ?? null;
  switch (name) {
    case "navidrome_library":
      return project(value, {
        albums: album,
        artists: artist,
        songs: song,
        playlists: playlist,
      });
    case "navidrome_search":
      return project(value, { albums: album, artists: artist, songs: song });
    case "navidrome_artist":
      return {
        artist: artist(value.artist),
        biography:
          typeof value.biography === "string"
            ? value.biography.slice(0, BIOGRAPHY_LIMIT)
            : undefined,
        biographyTruncated:
          typeof value.biography === "string" &&
          value.biography.length > BIOGRAPHY_LIMIT,
        similarArtists: Array.isArray(value.similarArtists)
          ? value.similarArtists.map(artist)
          : [],
      };
    case "navidrome_queue":
      return queueReceipt(value, args);
    default:
      // Lyrics, lyrics, and write receipts are required by their consumers.
      return result;
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function fields(value: unknown, keys: string[]): unknown {
  const source = object(value);
  if (!source) return value;
  return Object.fromEntries(
    keys
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, source[key]])
  );
}

function song(value: unknown): unknown {
  return fields(value, [
    "id",
    "title",
    "artist",
    "album",
    "albumId",
    "duration",
  ]);
}

function album(value: unknown): unknown {
  return fields(value, ["id", "name", "artist", "songCount", "year"]);
}

function artist(value: unknown): unknown {
  const source = object(value);
  return {
    ...object(fields(value, ["id", "name", "albumCount"])),
    ...(Array.isArray(source?.albums)
      ? { albums: source.albums.map(album) }
      : {}),
  };
}

function playlist(value: unknown): unknown {
  return fields(value, ["id", "name", "comment", "songCount", "duration"]);
}

function project(
  value: Record<string, unknown>,
  collections: Record<string, (item: unknown) => unknown>
): unknown {
  return Object.fromEntries([
    ...(typeof value.mode === "string" ? [["mode", value.mode]] : []),
    ...Object.entries(collections)
      .filter(([key]) => Array.isArray(value[key]))
      .map(([key, convert]) => [key, (value[key] as unknown[]).map(convert)]),
  ]);
}

const RECEIPT_TRACKS = 10;

/**
 * The host app starts playback from `request`; the model gets a receipt, never stream URLs
 * (they carry the server's auth parameters and cost tokens on every later call).
 */
function queueReceipt(
  queue: Record<string, unknown>,
  args: Record<string, unknown>
): unknown {
  const items = Array.isArray(queue.items)
    ? queue.items.map(object).filter((item) => item !== undefined)
    : [];
  const queued = items.length;
  const request = {
    ...(Array.isArray(args.songIds)
      ? { songIds: args.songIds.slice(0, queued) }
      : {}),
    ...(typeof args.albumId === "string" ? { albumId: args.albumId } : {}),
    ...(typeof args.playlistId === "string"
      ? { playlistId: args.playlistId }
      : {}),
    startIndex: queue.startIndex ?? 0,
    limit: queued,
  };
  return {
    queued,
    startIndex: queue.startIndex ?? 0,
    mode: queue.mode,
    request,
    tracks: items
      .slice(0, RECEIPT_TRACKS)
      .map((item) => fields(item, ["queueId", "title", "artist", "album"])),
    ...(queued > RECEIPT_TRACKS
      ? { tracksOmitted: queued - RECEIPT_TRACKS }
      : {}),
    note: "The app plays this queue now. Do not write a player card or any stream URL.",
  };
}

// --- navidrome-tools.ts ---

type Policy = ReturnType<typeof createPolicyEngine>;

export function createNavidromeTools(
  provider: NavidromeProvider,
  options: {
    policy: Policy;
    callerId: string;
    modelResults?: boolean;
  }
): CustomToolDefinition[] {
  const run =
    (name: NavidromeToolName) =>
    async (_toolCallId: string, params: unknown) => {
      const decision = options.policy.allow(name, options.callerId);
      if (!decision.ok) {
        throw new Error(decision.reason);
      }
      const args = asObject(params);
      let result: unknown;

      switch (name) {
        case "navidrome_library":
          result = await provider.listLibrary({
            mode: libraryMode(args.mode),
            limit: integer(args.limit, 30),
            offset: integer(args.offset, 0),
          });
          break;
        case "navidrome_search":
          result = await provider.search(
            requiredString(args.query, "query"),
            integer(args.limit, 10)
          );
          break;
        case "navidrome_artist":
          result =
            (await provider.getArtist(
              requiredString(args.id, "id"),
              integer(args.limit, 12)
            )) ?? null;
          break;
        case "navidrome_lyrics":
          result =
            (await provider.getLyrics(requiredString(args.songId, "songId"))) ??
            null;
          break;
        case "navidrome_queue":
          result = await provider.getPlaybackQueue({
            songIds: stringArray(args.songIds),
            albumId: optionalString(args.albumId),
            playlistId: optionalString(args.playlistId),
            startIndex: integerOptional(args.startIndex),
            mode: playbackMode(args.mode),
            maxBitRate: integerOptional(args.maxBitRate),
            limit: integerOptional(args.limit),
            includeLyrics:
              typeof args.includeLyrics === "boolean"
                ? args.includeLyrics
                : false,
          });
          break;
        case "navidrome_playlist_create":
          result =
            (await provider.createPlaylist({
              name: requiredString(args.name, "name"),
              songIds: stringArray(args.songIds),
            })) ?? null;
          break;
        case "navidrome_playlist_update":
          await provider.updatePlaylist({
            playlistId: requiredString(args.playlistId, "playlistId"),
            name: optionalString(args.name),
            comment: optionalString(args.comment),
            isPublic:
              typeof args.isPublic === "boolean" ? args.isPublic : undefined,
            addSongIds: stringArray(args.addSongIds),
            removeSongIndexes: integerArray(args.removeSongIndexes),
          });
          result = {
            playlistId: requiredString(args.playlistId, "playlistId"),
            updated: true,
          };
          break;
        case "navidrome_playlist_delete":
          await provider.deletePlaylist(
            requiredString(args.playlistId, "playlistId")
          );
          result = {
            playlistId: requiredString(args.playlistId, "playlistId"),
            deleted: true,
          };
          break;
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              options.modelResults
                ? navidromeModelResult(name, result, args)
                : (result ?? null)
            ),
          },
        ],
        details: {},
      };
    };

  return (
    provider.readOnly ? NAVIDROME_READ_TOOL_NAMES : NAVIDROME_TOOL_NAMES
  ).map((name) => ({
    name,
    requiresApproval: (
      NAVIDROME_WRITE_TOOL_NAMES as readonly string[]
    ).includes(name),
    label: navidromeLabel(name),
    description: NAVIDROME_TOOL_DESCRIPTIONS[name],
    parameters: NAVIDROME_TOOL_SCHEMAS[name],
    execute: run(name),
  }));
}

function navidromeLabel(name: NavidromeToolName): string {
  switch (name) {
    case "navidrome_library":
      return "Browse Navidrome";
    case "navidrome_search":
      return "Search Navidrome";
    case "navidrome_artist":
      return "Navidrome artist";
    case "navidrome_lyrics":
      return "Navidrome lyrics";
    case "navidrome_queue":
      return "Build Navidrome queue";
    case "navidrome_playlist_create":
      return "Create Navidrome playlist";
    case "navidrome_playlist_update":
      return "Update Navidrome playlist";
    case "navidrome_playlist_delete":
      return "Delete Navidrome playlist";
  }
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  return values.length > 0 ? values : undefined;
}

function integerArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = value
    .filter((item): item is number => Number.isInteger(item) && item >= 0)
    .map((item) => Math.trunc(item));
  return values.length > 0 ? values : undefined;
}

function integer(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : fallback;
}

function libraryMode(value: unknown): NavidromeLibraryMode {
  if (
    typeof value === "string" &&
    (NAVIDROME_LIBRARY_MODES as readonly string[]).includes(value)
  ) {
    return value as NavidromeLibraryMode;
  }
  return "recent";
}

function playbackMode(value: unknown): NavidromePlaybackMode {
  return value === "transcode" ? "transcode" : "direct";
}
