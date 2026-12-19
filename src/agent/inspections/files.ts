import type { FileEntry } from "../capabilities/pipeline.ts";

export function folderSummary({
  entries,
  total,
}: {
  entries: FileEntry[];
  total: number;
}) {
  if (!Number.isSafeInteger(total) || total < entries.length)
    throw new Error("Invalid listing");
  const page = entries.slice(0, 100);
  const files = page.filter((item) => !item.isDirectory);
  const known = files.flatMap((item) =>
    typeof item.sizeBytes === "number" &&
    Number.isSafeInteger(item.sizeBytes) &&
    item.sizeBytes >= 0
      ? [{ name: item.name.slice(0, 100), size: item.sizeBytes }]
      : []
  );
  const bytes = known.reduce((sum, file) => sum + file.size, 0);
  if (!Number.isSafeInteger(bytes)) throw new Error("Invalid size");
  return {
    files: files.length,
    folders: page.length - files.length,
    unknown: files.length - known.length,
    bytes,
    limited: total > page.length,
    largest: known.sort((a, b) => b.size - a.size).slice(0, 3),
  };
}
