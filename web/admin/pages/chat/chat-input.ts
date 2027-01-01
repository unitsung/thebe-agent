import {
  estimatedDecodedBytes,
  isInlineTextFile,
  MAX_INLINE_FILE_BYTES,
  MAX_PROMPT_FILES,
  MAX_PROMPT_FILE_BYTES,
  PROMPT_IMAGE_MEDIA_TYPES,
  type RuntimeModel,
  type ThinkingLevel,
} from "../../../../src/agent/runtime/interface.ts";
import type { Skill } from "../../shared/types.ts";

const diagnosticExtensions = [
  ".txt",
  ".log",
  ".md",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".tsv",
  ".toml",
  ".xml",
  ".ini",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".sh",
  ".sql",
  ".swift",
  ".go",
  ".rs",
];
export const fileAccept = diagnosticExtensions.join(",");
export const uploadAccept = [
  fileAccept,
  "text/*",
  "application/json",
  ...PROMPT_IMAGE_MEDIA_TYPES,
].join(",");
const fileError = `Choose a text log or configuration file up to ${MAX_INLINE_FILE_BYTES / 1024} KB.`;

export function promptText(
  input: string,
  skills: { name: string; enabled: boolean }[],
  file?: { name: string; content: string }
) {
  const text = input.replace(/^\/(\S+)(?:\s+|$)/, (raw, name) =>
    skills.some((s) => s.enabled && s.name === name)
      ? "Skill: " + name + "\n"
      : raw
  );
  return file
    ? [text, "[file: " + file.name + "]", file.content].join("\n")
    : text;
}

function isDiagnostic(file: File) {
  return diagnosticExtensions.some((suffix) =>
    file.name.toLowerCase().endsWith(suffix)
  );
}

function decodeText(bytes: ArrayBuffer, invalid: string) {
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Save text as UTF-8 before attaching it.");
  }
  if (content.includes("\0") || !content.trim()) throw new Error(invalid);
  return content;
}

function displayName(file: File) {
  return (
    file.name
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\r\n]/g, " ") || "attachment"
  );
}

export async function readDiagnosticFile(file: File) {
  if (!isDiagnostic(file) || !file.size || file.size > MAX_INLINE_FILE_BYTES)
    throw new Error(fileError);
  return {
    name: displayName(file),
    content: decodeText(await file.arrayBuffer(), fileError),
  };
}

type Attachment = { name: string; size: number } & (
  | { content: string }
  | {
      payload: {
        mode: "inline";
        mediaType: string;
        data: string;
        filename?: string;
      };
    }
);

export type Draft = {
  text: string;
  files?: Attachment[];
  thinking?: ThinkingLevel;
};

export const inputIssues = {
  count: `Attach up to ${MAX_PROMPT_FILES} files.`,
  size: "Each file must be smaller than 2 MB.",
  encoding:
    "Choose a non-empty UTF-8 text file or a PNG, JPEG, GIF or WebP image.",
  images: "Choose a model with image support or remove the images.",
  thinking:
    "This model cannot adjust thinking. Choose Default or switch models.",
  preview: "Model preview accepts text files only.",
  previewSize: "Preview is limited to 24 KB.",
  total:
    "The encoded request exceeds 10 MiB. Remove files or shorten the message.",
  read: "Unable to read this file.",
};

function imageType(bytes: Uint8Array) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (header.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(header)) return "image/gif";
  if (header.startsWith("RIFF") && header.slice(8) === "WEBP")
    return "image/webp";
}

// Adapted from the Web chat attachment adapter for Core's inline file parser.
function base64(bytes: Uint8Array) {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function readAttachment(
  file: File,
  preview: boolean
): Promise<Attachment> {
  const size = file.size;
  if (preview) {
    if (
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|gif|webp)$/i.test(file.name)
    )
      throw new Error(inputIssues.preview);
    return { size, ...(await readDiagnosticFile(file)) };
  }
  if (size > MAX_PROMPT_FILE_BYTES) throw new Error(inputIssues.size);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const image = imageType(bytes);
  const name = displayName(file);
  if (!image) {
    if (
      file.type.startsWith("image/") ||
      (!isInlineTextFile(file.type) && !isDiagnostic(file))
    )
      throw new Error(inputIssues.encoding);
    decodeText(buffer, inputIssues.encoding);
  }
  const data = base64(bytes);
  const decoded = estimatedDecodedBytes(data);
  if (decoded > MAX_PROMPT_FILE_BYTES) throw new Error(inputIssues.size);
  // Core converts larger named files to references. A browser has no server path.
  const payload = {
    mode: "inline" as const,
    mediaType:
      image ?? (file.type === "application/json" ? file.type : "text/plain"),
    data,
    ...(!image && decoded <= MAX_INLINE_FILE_BYTES ? { filename: name } : {}),
  };
  return { name, size, payload };
}

export function thumbnail(file: Attachment) {
  if ("payload" in file && file.payload.mediaType.startsWith("image/"))
    return `data:${file.payload.mediaType};base64,${file.payload.data}`;
}

export function hasContent(draft: Draft) {
  return !!(draft.text.trim() || draft.files?.length);
}

export function draftLabel(draft: Draft) {
  return [draft.text, ...(draft.files ?? []).map((file) => "📎 " + file.name)]
    .filter(Boolean)
    .join("\n");
}

export function draftPrompt(draft: Draft, skills: Skill[], preview: boolean) {
  const { files = [], thinking } = draft;
  if (files.length > MAX_PROMPT_FILES) throw new Error(inputIssues.count);
  if (preview) {
    let text = draft.text;
    for (const file of files) {
      if (!("content" in file)) throw new Error(inputIssues.preview);
      text = promptText(text, [], file);
    }
    return { text };
  }
  const payloads = files.map((file) => {
    if (!("payload" in file)) throw new Error(inputIssues.read);
    return file.payload;
  });
  return {
    text: promptText(draft.text, skills),
    ...(payloads.length ? { files: payloads } : {}),
    ...(thinking ? { thinking } : {}),
  };
}

export function draftIssue(
  draft: Draft,
  skills: Skill[],
  preview: boolean,
  model: RuntimeModel
) {
  if (!model.supportsImages && draft.files?.some(thumbnail))
    return inputIssues.images;
  if (!preview && draft.thinking && !model.supportsThinking)
    return inputIssues.thinking;
  const prompt = draftPrompt(draft, skills, preview);
  const encoder = new TextEncoder();
  if (preview) {
    if (encoder.encode(prompt.text).length > 24576)
      return inputIssues.previewSize;
    return;
  }
  // Count base64 separately so typing never serializes a multi-megabyte image.
  let size = 0;
  const files = prompt.files?.map((file) => {
    size += file.data.length;
    return { ...file, data: "" };
  });
  const { providerId, modelId } = model;
  const body = JSON.stringify({
    ...prompt,
    files,
    model: { providerId, modelId },
  });
  if (size + encoder.encode(body).length > 10 * 1024 * 1024)
    return inputIssues.total;
}

export function matchingSkills(skills: Skill[], query: string) {
  const term = query.toLowerCase();
  const enabled = skills.filter((skill) => skill.enabled);
  return [
    ...enabled.filter((skill) => skill.name.toLowerCase().startsWith(term)),
    ...enabled.filter(
      (skill) =>
        !skill.name.toLowerCase().startsWith(term) &&
        (skill.name.toLowerCase().includes(term) ||
          skill.description.toLowerCase().includes(term))
    ),
  ];
}
