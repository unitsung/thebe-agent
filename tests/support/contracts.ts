import { readFile, writeFile } from "node:fs/promises";
import { expect } from "vitest";

const directory = new URL(
  "../../src/agent/capabilities/contracts/",
  import.meta.url
);

export async function expectContract(filename: string, value: unknown) {
  const file = new URL(filename, directory);
  const expected = JSON.stringify(value, null, 2) + "\n";
  if (process.env.THEBE_UPDATE_CONTRACT === "1")
    await writeFile(file, expected);
  expect(await readFile(file, "utf8")).toBe(expected);
}
