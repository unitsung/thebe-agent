#!/usr/bin/env node
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapThebe } from "../../app/bootstrap.ts";
import { enterCore } from "../../agent/maintenance/guard.ts";
import { thebeUserConfigPath } from "../../agent/settings/user-config.ts";
import { parseCliArgs } from "./args.ts";
import { runCliCommand } from "./commands/dispatch.ts";
import { isStorageCliCommand, runStorageCommand } from "./commands/storage.ts";
import { launchThebeTuiSession } from "../tui/launch.ts";
import { loadThebeConfig } from "../tui/settings/config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const command = parseCliArgs(process.argv.slice(2));

if (command.kind === "help") {
  const { CLI_HELP } = await import("./args.ts");
  console.log(CLI_HELP.trimEnd());
  process.exit(0);
}

if (command.kind === "error") {
  console.error(command.message);
  console.error("Try `thebe --help`.");
  process.exit(2);
}

if (command.kind === "tui" && (!process.stdin.isTTY || !process.stdout.isTTY)) {
  const { CLI_HELP } = await import("./args.ts");
  console.log(CLI_HELP.trimEnd());
  process.exit(0);
}

if (command.kind === "doctor") {
  const { runDoctor } = await import("./commands/doctor.ts");
  process.exit(await runDoctor());
}

if (command.kind === "migrate" || command.kind === "backup") {
  if (command.kind === "migrate") {
    const { loadEnvLocal } = await import("../../app/config/env.ts");
    loadEnvLocal(here);
  }
  const { runMaintenance } = await import("./commands/maintenance.ts");
  process.exit(await runMaintenance(command.kind, command.argv));
}

if (command.kind === "token") {
  const { defaultTokenConfigDir, runTokenCommand } = await import("./token.ts");
  const release = enterCore(defaultTokenConfigDir());
  process.on("exit", release);
  process.exit(
    runTokenCommand(command.argv, defaultTokenConfigDir(), {
      log: (line) => console.log(line),
      error: (line) => console.error(line),
      isTTY: Boolean(process.stdout.isTTY),
    })
  );
}

if (isStorageCliCommand(command)) {
  const release = enterCore(dirname(thebeUserConfigPath()));
  process.on("exit", release);
  // Storage management touches only config.json; do not start the agent for it.
  process.exit(await runStorageCommand(command));
}

const {
  agent,
  version,
  workspacePath,
  model: bootModel,
  disposeResources,
  oauth,
} = await bootstrapThebe({ fromDir: here });

const userConfig = await loadThebeConfig();

const code = await runCliCommand(agent, command, {
  startTui: async ({ agent: p, sessionId, title }) => {
    await launchThebeTuiSession({
      agent: p,
      sessionId,
      title,
      model:
        command.kind === "tui" && command.model ? command.model : bootModel,
      version,
      tuiMode: command.kind === "tui" ? command.tuiMode : undefined,
      workspacePath,
      userConfig,
      oauth,
      disposeResources,
    });
  },
});

if (command.kind !== "tui") {
  await disposeResources().catch(() => {});
  process.exit(code);
}
