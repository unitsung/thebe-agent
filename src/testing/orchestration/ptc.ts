import { Context } from "@deepseek-ai/cordis";
import { LocalFileSystem } from "@deepseek-ai/dsh-fs-local";
import { LocalSubprocessRuntime } from "@deepseek-ai/dsh-subprocess-local";
import { NodePtcRuntime } from "@deepseek-ai/dsh-ptc-runtime-node";
import { SandboxProvider, type ConfinedArgv } from "@deepseek-ai/dsh-sandbox";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const carrier = fileURLToPath(
  import.meta.resolve("@deepseek-ai/dsh-ptc-runtime-node/process")
);
const hasNetPermission = process.allowedNodeEnvironmentFlags.has("--allow-net");

// DSH opens an inherited control socket before execution. Revoke the startup
// network grant inside the worker before it receives any fixture data.
class BenchmarkSandbox extends SandboxProvider {
  async confine(argv: readonly string[]): Promise<ConfinedArgv> {
    if (!argv.includes(carrier)) throw new Error("Unexpected carrier");
    return {
      argv: [
        process.execPath,
        "--permission",
        ...(hasNetPermission ? ["--allow-net"] : []),
        "--allow-fs-read=" + dirname(carrier),
        ...argv.slice(1),
      ],
      enforcement: "partial",
      denialSignatures: ["ERR_ACCESS_DENIED"],
      runnerFailureRules: [],
    };
  }
}

export async function runPtc(
  program: string,
  tools: { name: string; execute: (args: unknown) => Promise<string> }[],
  signal: AbortSignal
) {
  const ctx = new Context();
  try {
    await ctx.plugin(LocalFileSystem, {});
    await ctx.plugin(LocalSubprocessRuntime);
    await ctx.plugin(BenchmarkSandbox);
    const runtime = new NodePtcRuntime(
      ctx,
      NodePtcRuntime.Config({
        executionMode: "per-call",
        timeoutMs: 3000,
        maxTimeoutMs: 3000,
        maxOutputBytes: 32768,
        maxOldGenerationSizeMb: 64,
      })
    );
    const result = await runtime.run(
      runtime.resolve({
        program: `
        if (${hasNetPermission}) process.permission.drop("net");
        process.permission.drop("fs.read");
        if (["net", "child", "fs.write"].some(scope=>process.permission.has(scope)) || Object.keys(process.env).length) throw new Error("Unconfined worker");
        process.getBuiltinModule("node:module").registerHooks({resolve(){throw new Error("Imports disabled");}});
        delete process.getBuiltinModule;
        delete globalThis.fetch;
        delete globalThis.WebSocket;
        ${program}`,
        signal,
        sandboxPolicy: { mode: "read-only", workspaceRoot: dirname(carrier) },
        bindings: [
          {
            global: "tools",
            functions: Object.fromEntries(
              tools.map((t) => [t.name, t.execute])
            ),
          },
        ],
      })
    );
    if (result.error || typeof result.value !== "string")
      throw new Error("PTC execution failed");
    return result.value;
  } finally {
    await ctx.fiber.dispose();
  }
}
