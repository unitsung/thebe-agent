import { describe, expect, test, vi } from "vitest";
import {
  listPiPackages,
  parsePiColumn,
  parsePiRows,
} from "../../../src/agent/extensions/pi-directory.ts";
import { listSkillBoard } from "../../../src/agent/extensions/skill-directory.ts";
import { parseSkillFrontmatter } from "../../../src/agent/extensions/skills.ts";
import { createSourceIcons } from "../../../src/agent/extensions/source-icons.ts";

const row =
  '<li class="package_rows_row"><div><a href="/packages/@a/pi-x?sort=recent" class="package_rows_name">@a/pi-x</a>' +
  '<span title="1,234 downloads last month"></span><p class="package_rows_description">Fish &amp; chips</p>' +
  '<div class="package_rows_meta"><span class="package_bits_kind">Skill</span><span>ann</span><span>v1.2.3</span><span>2 mo. ago</span></div></div></li>';
const column =
  '<div class="packages_indexColumn"><h3 class="packages_indexTitle">Rising</h3><ol><li><a href="/packages/pi-y" class="packages_indexName">pi-y</a>' +
  '<p class="packages_indexDescription">Why</p></li></ol></div>';

describe("pi.dev library", () => {
  test("reads list rows and ranked columns", () => {
    expect(parsePiRows(row)).toEqual([
      {
        name: "@a/pi-x",
        source: "npm:@a/pi-x",
        description: "Fish & chips",
        downloads: 1234,
        kind: "Skill",
        author: "ann",
        version: "1.2.3",
        updated: "2 mo. ago",
      },
    ]);
    expect(parsePiColumn(column, "Rising")).toMatchObject([
      { name: "pi-y", description: "Why" },
    ]);
  });

  test("an unrecognised page is an error, an empty search is not", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html></html>"));
    await expect(
      listPiPackages({ fetchImpl: fetchImpl as unknown as typeof fetch })
    ).rejects.toThrow("unexpected page");
    await expect(
      listPiPackages({
        query: "nothing",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })
    ).resolves.toEqual([]);
  });
});

describe("skill boards", () => {
  const skill = (skillId: string, installs: number, weeks: number[]) => ({
    source: "owner/repo",
    skillId,
    name: skillId,
    installs,
    weeklyInstalls: weeks,
  });
  const fetchImpl = (async (url: string) =>
    Response.json({
      skills: url.endsWith("/0")
        ? [
            skill("steady", 900, [5, 5, 5, 5, 5, 5, 10, 1]),
            skill("arrival", 100, [0, 0, 0, 0, 2, 9, 40, 3]),
          ]
        : [],
    })) as unknown as typeof fetch;

  test("ranks by the last full week and lists late arrivals as new", async () => {
    const names = async (board: "popular" | "weekly" | "new") =>
      (await listSkillBoard(board, { fetchImpl })).map((s) => s.name);
    expect(await names("popular")).toEqual(["steady", "arrival"]);
    expect(await names("weekly")).toEqual(["arrival", "steady"]);
    expect(await names("new")).toEqual(["arrival"]);
  });
});

describe("source icons", () => {
  test("only fetches publisher avatars for well-formed sources", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array([1]), {
          headers: { "content-type": "image/png" },
        })
    );
    const icons = createSourceIcons(fetchImpl as unknown as typeof fetch);
    expect(await icons.get("github:../etc")).toBeUndefined();
    expect(await icons.get("http://example.com/a.png")).toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await icons.get("github:octocat"))?.type).toBe("image/png");
    await icons.get("github:octocat");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

test("skill frontmatter keeps the recorded title, source and kind", () => {
  expect(
    parseSkillFrontmatter(
      '---\nthebe-source: https://github.com/a/b\nname: x\ndescription: "d"\nthebe-title: "专家"\nthebe-kind: expert\n---\nbody\n'
    ).recorded
  ).toEqual({
    title: "专家",
    origin: "https://github.com/a/b",
    kind: "expert",
  });
});
