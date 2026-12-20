import { describe, expect, it } from "vitest";
import {
  OCTOP_MBTI_PERSONAS,
  OCTOP_PROMPT_TEMPLATES,
} from "../../../src/agent/settings/personas.ts";

describe("personas", () => {
  it("provides all 16 unique MBTI personas with concise bilingual prompts", () => {
    expect(OCTOP_MBTI_PERSONAS).toHaveLength(16);
    const codes = new Set(OCTOP_MBTI_PERSONAS.map((p) => p.code));
    expect(codes.size).toBe(16);

    for (const p of OCTOP_MBTI_PERSONAS) {
      expect(p.promptZh.trim().length).toBeGreaterThan(10);
      expect(p.promptEn.trim().length).toBeGreaterThan(10);
      expect(Buffer.byteLength(p.promptZh, "utf8")).toBeLessThan(4096);
      expect(Buffer.byteLength(p.promptEn, "utf8")).toBeLessThan(4096);
    }
  });

  it("provides scenario prompt templates within the 4096-byte instruction limit", () => {
    expect(OCTOP_PROMPT_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    const ids = new Set(OCTOP_PROMPT_TEMPLATES.map((t) => t.id));
    expect(ids.size).toBe(OCTOP_PROMPT_TEMPLATES.length);

    for (const tpl of OCTOP_PROMPT_TEMPLATES) {
      expect(Buffer.byteLength(tpl.promptZh, "utf8")).toBeLessThan(4096);
      expect(Buffer.byteLength(tpl.promptEn, "utf8")).toBeLessThan(4096);
    }
  });
});
