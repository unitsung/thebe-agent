import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import type { PrivateTextScan } from "../../../agent/security/model-privacy.ts";

const changes = z.record(z.string(), z.string());

function scan(directory: string, score: string, texts: string[]) {
  return new Promise<Record<string, string>>((resolve, reject) => {
    if (!isAbsolute(directory)) return reject(new Error("Invalid guard path"));
    const child = execFile(
      join(directory, "thebe-guard"),
      [score],
      {
        env: { GOMAXPROCS: "2" },
        timeout: 60_000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, output) => {
        if (error) return reject(error);
        try {
          resolve(changes.parse(JSON.parse(output)));
        } catch {
          reject(new Error("Invalid guard result"));
        }
      }
    );
    child.stdin!.on("error", reject);
    child.stdin!.end(JSON.stringify(texts));
  });
}

export function createAstrLinkScan(): PrivateTextScan | undefined {
  const directory = process.env.THEBE_ASTRLINK_DIR?.trim();
  if (!directory) return;
  const score = process.env.THEBE_ASTRLINK_THRESHOLD ?? "0.8";
  // Cache only digests for clean text within this session. Pi sends the same
  // prompt, tool descriptions and history on successive model calls.
  const clean = new Set<string>();
  return async (texts) => {
    const pending = new Map<string, string>();
    for (const text of texts) {
      if (!text.trim()) continue;
      const digest = createHash("sha256").update(text).digest("hex");
      if (!clean.has(digest)) pending.set(text, digest);
    }
    const replacements = new Map<string, string>();
    if (!pending.size) return replacements;
    const output = await scan(directory, score, [...pending.keys()]);
    let i = 0;
    for (const [text, digest] of pending) {
      const replacement = output[i++];
      if (replacement !== undefined) replacements.set(text, replacement);
      else {
        if (clean.size >= 2048) clean.clear();
        clean.add(digest);
      }
    }
    return replacements;
  };
}
