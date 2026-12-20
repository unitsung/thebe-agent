import { MAX_INLINE_FILE_BYTES } from "../../../../src/agent/runtime/interface.ts";

const diagnosticExtensions = [
  ".txt",
  ".log",
  ".md",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
];
export const fileAccept = diagnosticExtensions.join(",");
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

export async function readDiagnosticFile(file: File) {
  if (
    !diagnosticExtensions.some((suffix) =>
      file.name.toLowerCase().endsWith(suffix)
    ) ||
    !file.size ||
    file.size > MAX_INLINE_FILE_BYTES
  )
    throw new Error(fileError);
  const bytes = await file.arrayBuffer();
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Save text as UTF-8 before attaching it.");
  }
  if (content.includes("\0") || !content.trim()) throw new Error(fileError);
  return { name: file.name.replace(/[\r\n]/g, " "), content };
}
