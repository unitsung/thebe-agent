import { expectContract } from "../../../support/contracts.ts";
import { describe, expect, it } from "vitest";
import { createNavidromeTools } from "../../../../src/agent/tools/navidrome-tools.ts";
import { createPolicyEngine } from "../../../../src/agent/security/policy/policy-engine.ts";
import {
  buildNavidromeContract,
  NAVIDROME_LYRICS_EXAMPLE,
  NAVIDROME_QUEUE_EXAMPLE,
} from "../../../../src/agent/capabilities/contracts/navidrome-contract.ts";
import type { NavidromeProvider } from "../../../../src/agent/capabilities/navidrome.ts";

describe("Navidrome client contract", () => {
  it("matches the checked-in contract file (THEBE_UPDATE_CONTRACT=1 rewrites it)", async () => {
    await expectContract(
      "navidrome-capabilities.json",
      buildNavidromeContract()
    );
  });

  it("keeps the documented examples identical to what the tools emit", async () => {
    const provider = {
      service: "navidrome",
      getPlaybackQueue: async () => NAVIDROME_QUEUE_EXAMPLE,
      getLyrics: async () => NAVIDROME_LYRICS_EXAMPLE,
    } as unknown as NavidromeProvider;
    const tools = createNavidromeTools(provider, {
      policy: createPolicyEngine({
        now: () => new Date(),
        allowedToolNames: ["navidrome_queue", "navidrome_lyrics"],
      }),
      callerId: "contract",
    });
    const call = async (name: string, args: unknown) => {
      const result = await tools
        .find((tool) => tool.name === name)!
        .execute("c", args);
      return JSON.parse(result.content[0]!.text);
    };
    expect(await call("navidrome_queue", { songIds: ["song-1"] })).toEqual(
      NAVIDROME_QUEUE_EXAMPLE
    );
    expect(await call("navidrome_lyrics", { songId: "song-1" })).toEqual(
      NAVIDROME_LYRICS_EXAMPLE
    );
  });
});
