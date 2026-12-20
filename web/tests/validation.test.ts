import { expect, it } from "vitest";
import { newPasswordError, httpUrl } from "../admin/shared/validation.ts";
import { providerUrl } from "../admin/pages/models/model-settings.ts";

it("counts password code points and rejects whitespace and initial password reuse", () => {
  expect(newPasswordError("🌍".repeat(7))).toBe("Use at least 8 characters");
  expect(newPasswordError("🌍".repeat(8))).toBe("");
  expect(newPasswordError(" ".repeat(8))).toBeTruthy();
  expect(newPasswordError("original", "original")).toBe(
    "Choose a different password"
  );
});

it("allows MCP query parameters but never forwards them in a provider base URL", () => {
  for (const url of [
    "ftp://invalid",
    "https://u:p@host",
    "https:host",
    "not a url",
    "",
  ])
    expect(httpUrl(url)).toBeUndefined();
  expect(httpUrl("http://localhost:9100/mcp?mode=read")?.search).toBe(
    "?mode=read"
  );
  expect(() => providerUrl("http://localhost:9100/v1?mode=read")).toThrow(
    /query/
  );
  expect(() => providerUrl("bad url")).toThrow(/HTTP/);
});
