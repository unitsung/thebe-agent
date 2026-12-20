import { join } from "node:path";
import {
  hashParameters,
  type createAuditLog,
} from "../../security/audit-log.ts";
import type { CreateThebeAgentOptions } from "../../interface.ts";
import { createPipelineBook } from "./providers.ts";
import { createDownloadReferences } from "./download-references.ts";
import { createDownloadControls } from "./download-controls.ts";
import { createWritePlans } from "./write-plans.ts";
import {
  createPipelineAdvancer,
  DEFAULT_INTERVAL_MS as PIPELINE_ADVANCE_INTERVAL_MS,
} from "./advancer.ts";

export function setupPipeline(
  options: Pick<
    CreateThebeAgentOptions,
    "pipeline" | "agentStoreDir" | "artifactStore"
  >,
  {
    audit,
    now,
    checkNotQuiesced,
    isQuiesced,
    preflight,
  }: {
    audit?: ReturnType<typeof createAuditLog>;
    now: () => Date;
    checkNotQuiesced: () => void;
    isQuiesced: () => boolean;
    preflight: Parameters<typeof createWritePlans>[0]["preflight"];
  }
) {
  // One durable job set shared by the pipeline tools and the background
  // advancer, so a job keeps moving after the app session that started it stops.
  const pipelineProviders = options.pipeline;
  const downloadReferences = pipelineProviders?.downloads
    ? createDownloadReferences(pipelineProviders.downloads, now)
    : undefined;
  const downloadControls =
    pipelineProviders?.downloads && downloadReferences
      ? createDownloadControls(
          pipelineProviders.downloads,
          downloadReferences,
          now,
          options.artifactStore
        )
      : undefined;
  const writePlans = createWritePlans({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "write-plans")
      : undefined,
    audit,
    provider: pipelineProviders?.downloads,
    references: downloadReferences,
    now,
    checkNotQuiesced,
    preflight,
  });
  const pipelineBook = pipelineProviders
    ? createPipelineBook(pipelineProviders, options.agentStoreDir)
    : undefined;
  const pipelineAdvancer = pipelineBook
    ? createPipelineAdvancer({
        book: pipelineBook,
        intervalMs: PIPELINE_ADVANCE_INTERVAL_MS,
        isQuiesced,
        onError: (error) =>
          void audit
            ?.append({
              method: "pipeline.advancer_error",
              parameterHash: hashParameters({
                message: error instanceof Error ? error.message : String(error),
              }),
              responseBytes: 0,
              budgetConsumed: 0,
              redactionFired: false,
            })
            .catch(() => {}),
      })
    : undefined;

  return {
    downloadReferences,
    downloadControls,
    writePlans,
    pipelineBook,
    pipelineAdvancer,
  };
}
