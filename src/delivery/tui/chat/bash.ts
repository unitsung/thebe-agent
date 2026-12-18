import type { TUI } from "../rendering/adapter.ts";
import { BashExecutionComponent } from "../rendering/adapter.ts";
import type { ThebeAgent } from "../../../agent/index.ts";
import { spawn } from "node:child_process";

export type ChatBashHooks = {
  tui: TUI;
  insertBeforeFooter: (component: { render(width: number): string[] }) => void;
  notice: (text: string) => void;
};

export async function runChatBash(
  hooks: ChatBashHooks,
  command: string,
  excludeFromContext: boolean,
  opts: {
    agent?: ThebeAgent;
    sessionId?: string;
    signal: AbortSignal;
    onData: (chunk: string) => void;
    cwd?: string;
  }
): Promise<{ exitCode?: number; cancelled: boolean }> {
  const { tui, insertBeforeFooter, notice } = hooks;
  const bashComp = new BashExecutionComponent(command, tui, excludeFromContext);
  insertBeforeFooter(bashComp);
  tui.requestRender();

  try {
    if (opts.agent && opts.sessionId) {
      const res = await opts.agent.executeBash(
        opts.sessionId,
        command,
        (chunk: string) => {
          bashComp.appendOutput(chunk);
          opts.onData(chunk);
          tui.requestRender();
        },
        { excludeFromContext, signal: opts.signal }
      );
      bashComp.setComplete(res.exitCode, res.cancelled);
      return { exitCode: res.exitCode, cancelled: res.cancelled };
    }
    const exitCode = await runLocalCommand(
      command,
      opts.cwd ?? process.cwd(),
      opts.signal,
      (chunk) => {
        bashComp.appendOutput(chunk);
        opts.onData(chunk);
        tui.requestRender();
      }
    );
    const cancelled = opts.signal.aborted;
    bashComp.setComplete(exitCode, cancelled);
    return { exitCode, cancelled };
  } catch (err: unknown) {
    if (opts.signal.aborted) {
      bashComp.setComplete(undefined, true);
      return { cancelled: true };
    }
    bashComp.setComplete(1, false);
    notice(
      `Bash command failed: ${err instanceof Error ? err.message : String(err)}`
    );
    return { exitCode: 1, cancelled: false };
  }
}

function runLocalCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
  onData: (chunk: string) => void
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const useProcessGroup = process.platform !== "win32";
    const child = spawn(command, {
      detached: useProcessGroup,
      cwd,
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const forward = (data: Buffer) => onData(data.toString("utf8"));
    child.stdout.on("data", forward);
    child.stderr.on("data", forward);
    const abort = () => {
      // Descendants can keep the output pipes open after the shell exits.
      if (useProcessGroup && child.pid) {
        try {
          process.kill(-child.pid, "SIGTERM");
          return;
        } catch {
          // Fall back to the direct child if the group is unavailable.
        }
      }
      child.kill("SIGTERM");
    };
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    child.once("error", reject);
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      resolve(code ?? undefined);
    });
  });
}
