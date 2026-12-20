import { expectContract } from "../../../support/contracts.ts";
import { describe, expect, it } from "vitest";
import { createContainerTools } from "../../../../src/agent/tools/misc-tools.ts";
import { createPipelineTools } from "../../../../src/agent/tools/pipeline-tools.ts";
import { createPolicyEngine } from "../../../../src/agent/security/policy/policy-engine.ts";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import {
  buildListingContract,
  CONTAINER_LIST_EXAMPLE,
  DOWNLOAD_LIST_EXAMPLE,
  FILES_LIST_EXAMPLE,
} from "../../../../src/agent/capabilities/contracts/listing-contract.ts";

describe("Listing result contract", () => {
  it("matches the checked-in contract file (THEBE_UPDATE_CONTRACT=1 rewrites it)", async () => {
    await expectContract("listing-results.json", buildListingContract());
  });

  it("keeps the examples identical to what the tools emit", async () => {
    const policy = createPolicyEngine({
      now: () => new Date(),
      allowedToolNames: ["container_list", "download_list", "files_list"],
    });
    const containers = createContainerTools(
      {
        listContainers: async () => CONTAINER_LIST_EXAMPLE,
      } as unknown as ContainerInfoProvider,
      { policy, callerId: "contract" }
    );
    const pipeline = createPipelineTools(
      {
        downloads: {
          service: "qbittorrent",
          list: async () => DOWNLOAD_LIST_EXAMPLE.downloads,
        },
        files: { service: "openlist", list: async () => FILES_LIST_EXAMPLE },
      } as never,
      { policy, callerId: "contract" }
    );
    const call = async (
      tools: Array<{ name: string; execute: Function }>,
      name: string,
      args: unknown
    ) =>
      JSON.parse(
        (await tools.find((tool) => tool.name === name)!.execute("c", args))
          .content[0].text
      );

    expect(await call(containers, "container_list", {})).toEqual(
      CONTAINER_LIST_EXAMPLE
    );
    expect(await call(pipeline, "download_list", {})).toEqual(
      DOWNLOAD_LIST_EXAMPLE
    );
    expect(await call(pipeline, "files_list", { path: "/media" })).toEqual(
      FILES_LIST_EXAMPLE
    );
  });
});
