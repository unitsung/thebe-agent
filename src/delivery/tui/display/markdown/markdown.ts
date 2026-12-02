import {
  getCapabilities,
  hyperlink,
  wrapTextWithAnsi,
} from "../../rendering/adapter.ts";
import { chalk } from "../../theme.ts";

// --- links.ts ---

export function wrapTerminalLinks(
  value: string,
  width: number,
  style: (text: string) => string
): string[] {
  const rendered: string[] = [];
  let fence: Fence | undefined;
  for (const line of value.split(/\r?\n/)) {
    const marker = fenceMarker(line);
    if (marker) {
      rendered.push(...wrapTextWithAnsi(style(line || " "), width));
      if (!fence) fence = marker;
      else if (
        marker.character === fence.character &&
        marker.length >= fence.length
      )
        fence = undefined;
      continue;
    }
    rendered.push(
      ...wrapTextWithAnsi(
        fence ? style(line || " ") : renderInlineLinks(line || " ", style),
        width
      )
    );
  }
  return rendered;
}

function renderInlineLinks(
  line: string,
  style: (text: string) => string
): string {
  let result = "";
  let plain = "";
  let cursor = 0;
  let inlineCodeLength: number | undefined;
  const flushPlain = () => {
    if (plain) {
      result += style(plain);
      plain = "";
    }
  };
  while (cursor < line.length) {
    if (line[cursor] === "`") {
      const length = runLength(line, cursor, "`");
      plain += line.slice(cursor, cursor + length);
      inlineCodeLength =
        inlineCodeLength === undefined
          ? length
          : inlineCodeLength === length
            ? undefined
            : inlineCodeLength;
      cursor += length;
      continue;
    }
    if (inlineCodeLength === undefined && !isEscaped(line, cursor)) {
      const image = line.startsWith("![", cursor)
        ? parseImageAt(line, cursor)
        : undefined;
      if (image) {
        flushPlain();
        result += externalLink(`🖼 ${image.alt.trim() || "image"}`, image.url);
        cursor = image.end;
        continue;
      }
      const link = line[cursor] === "[" ? parseLinkAt(line, cursor) : undefined;
      if (link) {
        flushPlain();
        result += externalLink(link.label, link.url);
        cursor = link.end;
        continue;
      }
      if (
        line.startsWith("https://", cursor) ||
        line.startsWith("http://", cursor)
      ) {
        const url = parseBareUrl(line, cursor);
        if (url) {
          flushPlain();
          result += externalLink(url.value, url.value);
          cursor = url.end;
          continue;
        }
      }
    }
    plain += line[cursor];
    cursor += 1;
  }
  flushPlain();
  return result;
}

function externalLink(label: string, url: string): string {
  const styledLabel = chalk.cyan(chalk.underline(label));
  return getCapabilities().hyperlinks
    ? hyperlink(styledLabel, url)
    : `${styledLabel}${chalk.dim(` (${url})`)}`;
}

// --- normalize.ts ---

export function normalizeMarkdownForTui(source: string): string {
  const lines = source.split("\n");
  let fence: Fence | undefined;
  return lines
    .map((line) => {
      const marker = fenceMarker(line);
      if (marker) {
        if (!fence) fence = marker;
        else if (
          marker.character === fence.character &&
          marker.length >= fence.length
        )
          fence = undefined;
        return line;
      }
      if (fence || /^\s{4}|\t/.test(line)) return line;
      return replaceImagesAndUrlsOutsideInlineCode(line);
    })
    .join("\n");
}

export const normalizeMarkdownImages = normalizeMarkdownForTui;

function replaceImagesAndUrlsOutsideInlineCode(line: string): string {
  let result = "";
  let cursor = 0;
  let inlineCodeLength: number | undefined;
  while (cursor < line.length) {
    if (line[cursor] === "`") {
      const length = runLength(line, cursor, "`");
      result += line.slice(cursor, cursor + length);
      inlineCodeLength =
        inlineCodeLength === undefined
          ? length
          : inlineCodeLength === length
            ? undefined
            : inlineCodeLength;
      cursor += length;
      continue;
    }
    if (
      inlineCodeLength === undefined &&
      line.startsWith("![", cursor) &&
      !isEscaped(line, cursor)
    ) {
      const image = parseImageAt(line, cursor);
      if (image) {
        result += `[🖼 ${image.alt.trim() || "image"}](${image.url})`;
        cursor = image.end;
        continue;
      }
    }
    if (inlineCodeLength === undefined && line[cursor] === "[") {
      const link = parseLinkAt(line, cursor);
      if (link) {
        result += line.slice(cursor, link.end);
        cursor = link.end;
        continue;
      }
    }
    if (
      inlineCodeLength === undefined &&
      (line.startsWith("https://", cursor) ||
        line.startsWith("http://", cursor))
    ) {
      const url = parseBareUrl(line, cursor);
      if (url) {
        result += `[${url.value}](${url.value})`;
        cursor = url.end;
        continue;
      }
    }
    result += line[cursor];
    cursor += 1;
  }
  return result;
}

// --- parser.ts ---

export type ParsedDestination = { url: string; end: number };
export type Fence = { character: "`" | "~"; length: number };

export function parseImageAt(
  source: string,
  start: number
): (ParsedDestination & { alt: string }) | undefined {
  if (!source.startsWith("![", start)) return undefined;
  const closeLabel = findUnescaped(source, "]", start + 2);
  if (closeLabel < 0 || source[closeLabel + 1] !== "(") return undefined;
  const destination = parseDestination(source, closeLabel + 1);
  return destination
    ? {
        alt: source.slice(start + 2, closeLabel),
        url: destination.url,
        end: destination.end,
      }
    : undefined;
}

export function parseLinkAt(
  source: string,
  start: number
): (ParsedDestination & { label: string }) | undefined {
  if (source[start] !== "[") return undefined;
  const closeLabel = findUnescaped(source, "]", start + 1);
  if (closeLabel < 0 || source[closeLabel + 1] !== "(") return undefined;
  const destination = parseDestination(source, closeLabel + 1);
  return destination
    ? {
        label: source.slice(start + 1, closeLabel),
        url: destination.url,
        end: destination.end,
      }
    : undefined;
}

function parseDestination(
  source: string,
  openParen: number
): ParsedDestination | undefined {
  let cursor = openParen + 1;
  while (/\s/.test(source[cursor] ?? "")) cursor += 1;
  let url: string;
  if (source[cursor] === "<") {
    const closeAngle = findUnescaped(source, ">", cursor + 1);
    if (closeAngle < 0) return undefined;
    url = source.slice(cursor + 1, closeAngle);
    cursor = closeAngle + 1;
  } else {
    const urlStart = cursor;
    while (cursor < source.length && !/[\s)]/.test(source[cursor] ?? ""))
      cursor += 1;
    url = source.slice(urlStart, cursor);
  }
  if (!url) return undefined;
  while (/\s/.test(source[cursor] ?? "")) cursor += 1;
  if (source[cursor] === ")")
    return { url: unescapeMarkdown(url), end: cursor + 1 };
  const closeParen = findUnescaped(source, ")", cursor);
  return closeParen < 0
    ? undefined
    : { url: unescapeMarkdown(url), end: closeParen + 1 };
}

export function parseBareUrl(
  source: string,
  start: number
): { value: string; end: number } | undefined {
  const match = /^https?:\/\/[^\s<>]+/.exec(source.slice(start));
  if (!match) return undefined;
  let value = match[0];
  while (/[.,;:!?]$/.test(value)) value = value.slice(0, -1);
  while (value.endsWith(")") && unmatchedClosingParentheses(value))
    value = value.slice(0, -1);
  return value ? { value, end: start + value.length } : undefined;
}

export function fenceMarker(line: string): Fence | undefined {
  const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  return marker
    ? { character: marker[0] as "`" | "~", length: marker.length }
    : undefined;
}

export function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  for (
    let cursor = index - 1;
    cursor >= 0 && source[cursor] === "\\";
    cursor -= 1
  )
    backslashes += 1;
  return backslashes % 2 === 1;
}

export function runLength(
  source: string,
  start: number,
  character: string
): number {
  let length = 0;
  while (source[start + length] === character) length += 1;
  return length;
}

function findUnescaped(
  source: string,
  character: string,
  start: number
): number {
  for (let cursor = start; cursor < source.length; cursor += 1) {
    if (source[cursor] === character && !isEscaped(source, cursor))
      return cursor;
  }
  return -1;
}

function unmatchedClosingParentheses(value: string): boolean {
  let balance = 0;
  for (const character of value) {
    if (character === "(") balance += 1;
    if (character === ")") balance -= 1;
  }
  return balance < 0;
}

function unescapeMarkdown(value: string): string {
  return value.replace(/\\([\\()<>])/g, "$1");
}
