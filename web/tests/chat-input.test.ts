import { expect, it } from "vitest";
import {
  fileAccept,
  promptText,
  readDiagnosticFile,
} from "../admin/pages/chat/chat-input.ts";

it("expands an enabled skill only at the start and appends the selected log once", () => {
  const skills = [
    { name: "inspect", enabled: true },
    { name: "blocked", enabled: false },
  ];
  expect(
    promptText("/inspect 磁盘", skills, { name: "disk.log", content: "ok" })
  ).toBe("Skill: inspect\n磁盘\n[file: disk.log]\nok");
  for (const value of ["/blocked test", "question /inspect", "/inspect/more"])
    expect(promptText(value, skills)).toBe(value);
  expect(promptText("/inspect test", [])).toBe("/inspect test");
});
it("accepts every advertised extension regardless of case", async () => {
  for (const extension of fileAccept.split(",")) {
    const file = new File(["sample"], "report" + extension.toUpperCase());
    await expect(readDiagnosticFile(file)).resolves.toEqual({
      name: file.name,
      content: "sample",
    });
  }
});
it("reads UTF-8 logs without exposing any local path", async () => {
  expect(await readDiagnosticFile(new File(["磁盘"], "info.log"))).toEqual({
    name: "info.log",
    content: "磁盘",
  });
  await expect(
    readDiagnosticFile(new File([new Uint8Array([255])], "bad.log"))
  ).rejects.toThrow(/UTF-8/);
});
it("rejects binary and oversized diagnostics before sending", async () => {
  for (const file of [
    new File([new Uint8Array(12289)], "x.txt"),
    new File(["a"], "x.exe"),
    new File(["\0"], "x.log"),
  ])
    await expect(readDiagnosticFile(file)).rejects.toThrow(/12 KB/);
});
