import { expect, it } from "vitest";
import {
  references,
  insertReference,
} from "../admin/pages/chat/compose/references.ts";

it("keeps both sides of a draft and sends only the resource key", async () => {
  const items = await references(
    async () => ({
      profiles: [
        { name: "inspector", description: "Never forward this" },
        { name: "bad\ninput" },
        { name: "inspector", description: "latest" },
      ],
    }),
    "expert",
    new AbortController().signal
  );
  expect(items).toEqual([{ id: "inspector", title: "latest" }]);
  const result = insertReference("询问 @检查", 4, "expert", items[0]!.id);
  expect(result.text).toBe("询问 @expert:inspector 检查");
  expect(result.text.slice(result.cursor)).toBe("检查");
  expect(insertReference("123", 3, "schedule", "s").text).toBe(
    "123 @schedule:s "
  );
});
it("does not return a resource index after the picker closes", async () => {
  const controller = new AbortController();
  await expect(
    references(
      async () => {
        controller.abort();
        return { schedules: [] };
      },
      "schedule",
      controller.signal
    )
  ).rejects.toThrow();
});
