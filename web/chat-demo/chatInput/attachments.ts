import { translate } from "../../i18n/index.js";

export const MAX_ATTACHMENTS = 8;
export const MAX_ATTACHMENT_BYTES = 2_000_000;
export const MAX_INLINE_NAMED_BYTES = 12_288;
const MAX_IMAGE_EDGE = 2048;

export const SUPPORTED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

const TEXT_EXTENSIONS: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  json: "application/json",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  log: "text/plain",
  yml: "text/yaml",
  yaml: "text/yaml",
  toml: "text/plain",
  ini: "text/plain",
  env: "text/plain",
  xml: "text/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  jsx: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  py: "text/plain",
  sh: "text/plain",
  zsh: "text/plain",
  bash: "text/plain",
  sql: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  swift: "text/plain",
  java: "text/plain",
  c: "text/plain",
  h: "text/plain",
  cpp: "text/plain",
  rb: "text/plain",
  php: "text/plain",
};

const IMAGE_EXTENSIONS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export const FILE_ACCEPT = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/*",
  "application/json",
  ".md",
  ".txt",
  ".log",
  ".csv",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".sh",
  ".sql",
  ".swift",
  ".go",
  ".rs",
].join(",");

export interface PromptFilePayload {
  mode: "inline";
  mediaType: string;
  data: string;
  filename?: string;
}

export interface DraftAttachment {
  id: string;
  name: string;
  size: number;
  mediaType: string;
  isImage: boolean;
  previewUrl?: string;
  payload: PromptFilePayload;
}

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveSupportedMediaType(
  file: Pick<File, "name" | "type">
): string | null {
  const rawType = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (SUPPORTED_IMAGE_TYPES.has(rawType)) return rawType;
  if (rawType.startsWith("text/") || rawType === "application/json") {
    return rawType;
  }
  if (
    rawType === "application/javascript" ||
    rawType === "application/x-javascript"
  ) {
    return "text/javascript";
  }
  const ext = getExtension(file.name);
  if (ext && IMAGE_EXTENSIONS[ext]) return IMAGE_EXTENSIONS[ext];
  if (ext && TEXT_EXTENSIONS[ext]) return TEXT_EXTENSIONS[ext];
  return null;
}

export function buildPromptFilePayload(input: {
  mediaType: string;
  base64: string;
  decodedBytes: number;
  filename: string;
}): PromptFilePayload {
  // Core auto-degrades inline files >12 KB to mode="reference" whenever filename or path is set.
  // Images and >12 KB browser uploads must omit filename so Core keeps their inline bytes.
  const includeFilename =
    !SUPPORTED_IMAGE_TYPES.has(input.mediaType) &&
    input.decodedBytes <= MAX_INLINE_NAMED_BYTES &&
    Boolean(input.filename);

  return includeFilename
    ? {
        mode: "inline",
        mediaType: input.mediaType,
        data: input.base64,
        filename: input.filename,
      }
    : {
        mode: "inline",
        mediaType: input.mediaType,
        data: input.base64,
      };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

interface BrowserImageLike {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  decode(): Promise<void>;
}

interface BrowserCanvasLike {
  width: number;
  height: number;
  getContext(id: "2d"): {
    drawImage(
      image: BrowserImageLike,
      dx: number,
      dy: number,
      dw: number,
      dh: number
    ): void;
  } | null;
  toBlob(
    callback: (blob: Blob | null) => void,
    type?: string,
    quality?: number
  ): void;
}

interface BrowserDomGlobals {
  document?: { createElement(tag: "canvas"): BrowserCanvasLike };
  Image?: new () => BrowserImageLike;
}

async function compressImageIfNeeded(
  file: File,
  mediaType: string
): Promise<{ blob: Blob; mediaType: string }> {
  const dom = globalThis as unknown as BrowserDomGlobals;
  if (
    mediaType === "image/gif" ||
    file.size <= MAX_ATTACHMENT_BYTES * 0.9 ||
    !dom.document ||
    !dom.Image
  ) {
    return { blob: file, mediaType };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new dom.Image();
    img.src = url;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = longest > MAX_IMAGE_EDGE ? MAX_IMAGE_EDGE / longest : 1;
    const canvas = dom.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { blob: file, mediaType };
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const targetType = mediaType === "image/webp" ? "image/webp" : "image/jpeg";
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetType, 0.86)
    );
    canvas.width = 0;
    canvas.height = 0;
    if (encoded && encoded.size <= file.size) {
      return { blob: encoded, mediaType: encoded.type || targetType };
    }
    return { blob: file, mediaType };
  } catch {
    return { blob: file, mediaType };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let attachmentSeq = 0;

export async function prepareDraftAttachment(
  file: File
): Promise<
  { ok: true; attachment: DraftAttachment } | { ok: false; error: string }
> {
  const resolvedType = resolveSupportedMediaType(file);
  if (!resolvedType) {
    return {
      ok: false,
      error: translate(
        "暂不支持 {name}（仅支持图片、纯文本、代码与 JSON 文件）",
        { name: file.name }
      ),
    };
  }
  const isImage = SUPPORTED_IMAGE_TYPES.has(resolvedType);
  const { blob, mediaType } = isImage
    ? await compressImageIfNeeded(file, resolvedType)
    : { blob: file, mediaType: resolvedType };

  if (blob.size > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: translate("{name} 超过 2 MB 上限", { name: file.name }),
    };
  }

  const buffer = await blob.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  const payload = buildPromptFilePayload({
    mediaType,
    base64,
    decodedBytes: buffer.byteLength,
    filename: file.name,
  });

  const previewUrl = isImage ? `data:${mediaType};base64,${base64}` : undefined;
  attachmentSeq += 1;

  return {
    ok: true,
    attachment: {
      id: `att-${Date.now()}-${attachmentSeq}`,
      name: file.name || translate("未命名文件"),
      size: buffer.byteLength,
      mediaType,
      isImage,
      previewUrl,
      payload,
    },
  };
}
