import { describe, expect, it } from "vitest";
import {
  fetchRemoteSkillContent,
  searchSkillDirectory,
  SkillDirectoryError,
} from "../../../src/agent/extensions/skill-directory.ts";

describe("skill-directory", () => {
  it("validates query length and normalizes skills.sh hits", async () => {
    await expect(searchSkillDirectory("a")).rejects.toMatchObject({
      code: "invalid_query",
    });

    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          skills: [
            {
              id: "1",
              source: "owner/repo",
              skillId: "docker-ops",
              name: "docker-ops",
              installs: 42,
            },
            {
              id: "2",
              source: "https://evil.example.com/not-owner-repo",
              skillId: "bad",
              name: "bad",
            },
            {
              id: "1",
              source: "owner/repo",
              skillId: "docker-ops",
              name: "docker-ops",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    const hits = await searchSkillDirectory("docker", { fetchImpl: fetchMock });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: "1",
      name: "docker-ops",
      skillId: "docker-ops",
      source: "owner/repo",
      installs: 42,
    });
  });

  it("blocks invalid owner/repo sources and path traversal", async () => {
    await expect(
      fetchRemoteSkillContent({ source: "https://evil.com/x/y" })
    ).rejects.toMatchObject({ code: "invalid_source" });

    await expect(
      fetchRemoteSkillContent({ source: "owner/../evil" })
    ).rejects.toMatchObject({ code: "invalid_source" });

    await expect(
      fetchRemoteSkillContent({
        source: "owner/repo",
        path: "../../etc/passwd",
      })
    ).rejects.toMatchObject({ code: "invalid_source" });
  });

  it("enforces 1 MB limit and valid frontmatter when fetching remote SKILL.md", async () => {
    const oversizedFetch: typeof fetch = async (url) => {
      if (String(url).includes("api.github.com")) {
        return new Response(JSON.stringify({ tree: [] }), { status: 200 });
      }
      return new Response("x".repeat(1_048_577), { status: 200 });
    };

    await expect(
      fetchRemoteSkillContent(
        { source: "owner/repo", path: "SKILL.md" },
        { fetchImpl: oversizedFetch }
      )
    ).rejects.toBeInstanceOf(SkillDirectoryError);

    const validSkill = `---\nname: docker-helper\ndescription: Helps manage docker\n---\n\nInspect containers first.`;
    const okFetch: typeof fetch = async (url) => {
      if (String(url).includes("api.github.com")) {
        return new Response(
          JSON.stringify({
            tree: [{ type: "blob", path: "skills/docker-helper/SKILL.md" }],
          }),
          { status: 200 }
        );
      }
      if (
        String(url) ===
        "https://raw.githubusercontent.com/owner/repo/HEAD/skills/docker-helper/SKILL.md"
      ) {
        return new Response(validSkill, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const fetched = await fetchRemoteSkillContent(
      { source: "owner/repo", name: "docker-helper" },
      { fetchImpl: okFetch }
    );
    expect(fetched.content).toBe(validSkill);
    expect(fetched.sourceUrl).toBe(
      "https://raw.githubusercontent.com/owner/repo/HEAD/skills/docker-helper/SKILL.md"
    );
  });
});
