import { expect, it } from "vitest";
import { readPromptBody } from "../../src/delivery/http/protocol/parsing.ts";
import {
  draftIssue,
  draftLabel,
  draftPrompt,
  hasContent,
  inputIssues,
  matchingSkills,
  readAttachment,
  thumbnail,
} from "../admin/pages/chat/chat-input.ts";

const model = { providerId: "test", modelId: "vision", supportsImages: true };
const skill = {
  name: "inspect",
  enabled: true,
  description: "检查磁盘",
  scope: "local",
  editable: false,
};
const png = new File(
  [
    Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
      ),
      (c) => c.charCodeAt(0)
    ),
  ],
  "test.png",
  { type: "image/png" }
);

it("keeps image and large text bytes inline through Core's prompt parser without exposing paths", async () => {
  const large = "文".repeat(4097);
  const files = await Promise.all(
    [
      png,
      new File(["ok"], "private/log.txt"),
      new File([large], "large.md"),
    ].map((file) => readAttachment(file, false))
  );
  const draft = { text: "/inspect disk", files, thinking: "low" as const };
  expect(draftLabel(draft)).toBe(
    "/inspect disk\n📎 test.png\n📎 log.txt\n📎 large.md"
  );
  const parsed = await readPromptBody(
    new Request("http://localhost/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify(draftPrompt(draft, [skill], false)),
    }),
    { runtimeSelection: true }
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.text).toBe("Skill: inspect\ndisk");
  expect(parsed.thinking).toBe("low");
  expect(parsed.files.map((f) => f.mode)).toEqual([
    "inline",
    "inline",
    "inline",
  ]);
  expect(parsed.files.map((f) => f.filename)).toEqual([
    undefined,
    "log.txt",
    undefined,
  ]);
  expect(parsed.files[0]?.mediaType).toBe("image/png");
  expect(thumbnail(files[0]!)).toBe(
    "data:image/png;base64," + parsed.files[0]?.data
  );
  expect(
    new TextDecoder().decode(
      Uint8Array.from(atob(parsed.files[2]!.data!), (c) => c.charCodeAt(0))
    )
  ).toBe(large);
});

it("keeps preview text isolated from files, skills and thinking, and checks UTF-8 bytes", async () => {
  const file = await readAttachment(new File(["磁盘"], "x.log"), true);
  const draft = { text: "/inspect", files: [file], thinking: "high" as const };
  expect(draftPrompt(draft, [skill], true)).toEqual({
    text: "/inspect\n[file: x.log]\n磁盘",
  });
  expect(
    draftIssue({ ...draft, text: "文".repeat(8192) }, [], true, model)
  ).toBe(inputIssues.previewSize);
  await expect(readAttachment(png, true)).rejects.toThrow(inputIssues.preview);
});

it("allows attachments without typed text and blocks unsupported models, invalid bytes and excessive counts", async () => {
  const file = await readAttachment(png, false);
  const draft = { text: "", files: [file] };
  expect(hasContent(draft)).toBe(true);
  expect(draftIssue(draft, [], false, model)).toBeUndefined();
  expect(draftIssue({ ...draft, thinking: "low" }, [], false, model)).toBe(
    inputIssues.thinking
  );
  expect(
    draftIssue(draft, [], false, { ...model, supportsImages: false })
  ).toBe(inputIssues.images);
  expect(() =>
    draftPrompt({ ...draft, files: Array(9).fill(file) }, [], false)
  ).toThrow(inputIssues.count);
  for (const invalid of [
    new File(["fake"], "x.png", { type: "image/png" }),
    new File(["\0"], "x.md"),
    new File(["x"], "x.pdf"),
  ])
    await expect(readAttachment(invalid, false)).rejects.toThrow(
      inputIssues.encoding
    );
});

it("accounts for base64 padding in Core's per-item and HTTP body limits", async () => {
  await expect(
    readAttachment(new File(["a".repeat(2_000_000)], "big.txt"), false)
  ).rejects.toThrow(inputIssues.size);
  const file = await readAttachment(
    new File(["a".repeat(1_999_998)], "large.txt"),
    false
  );
  expect(
    draftIssue({ text: "", files: Array(3).fill(file) }, [], false, model)
  ).toBeUndefined();
  expect(
    draftIssue({ text: "", files: Array(4).fill(file) }, [], false, model)
  ).toBe(inputIssues.total);
});

it("searches enabled skills by name and description, preferring prefix matches", () => {
  const skills = [
    { ...skill, name: "disk-inspect" },
    { ...skill, enabled: false },
    skill,
  ];
  expect(matchingSkills(skills, "InSp").map((s) => s.name)).toEqual([
    "inspect",
    "disk-inspect",
  ]);
  expect(matchingSkills(skills, "磁盘")).toHaveLength(2);
});
