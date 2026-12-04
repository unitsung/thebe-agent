import type {
  SubagentActivity,
  SubagentActivityKind,
  SubagentRunStatus,
  GoalRun,
} from "../../../agent/index.ts";
import { spawn, execSync } from "node:child_process";
import {
  copyToClipboard as copyOfficial,
  truncateToWidth,
  visibleWidth,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  type Markdown,
} from "../rendering/adapter.ts";
import { chalk } from "../theme.ts";
import { isAbsolute, relative, resolve, sep } from "node:path";

// --- activity.ts ---

/** Shared visual language for ordinary turns, Goals, and subagents. */
export const activityGlyph = {
  goal: "◆",
  promptCollapsed: "▸",
  promptExpanded: "▾",
  thinking: "◇",
  tool: "⚙",
  result: "✓",
  error: "✗",
  approval: "!",
  running: "●",
  queued: "○",
  cancelled: "—",
  status: "·",
} as const;

export function subagentStatusGlyph(status: SubagentRunStatus): string {
  if (status === "completed") return activityGlyph.result;
  if (status === "failed" || status === "interrupted")
    return activityGlyph.error;
  if (status === "cancelled") return activityGlyph.cancelled;
  if (status === "queued") return activityGlyph.queued;
  return activityGlyph.running;
}

export function activityKindGlyph(kind: SubagentActivityKind): string {
  if (kind === "thinking") return activityGlyph.thinking;
  if (kind === "tool") return activityGlyph.tool;
  if (kind === "approval") return activityGlyph.approval;
  if (kind === "response") return activityGlyph.result;
  if (kind === "error") return activityGlyph.error;
  return activityGlyph.status;
}

export function activityPhase(
  entry: Pick<SubagentActivity, "phase" | "title">
): NonNullable<SubagentActivity["phase"]> {
  if (entry.phase) return entry.phase;
  const phase = entry.title.match(
    /\s+(started|running|completed|failed)$/
  )?.[1];
  return phase === "started" ||
    phase === "running" ||
    phase === "completed" ||
    phase === "failed"
    ? phase
    : "running";
}

export function activitySummary(entry: SubagentActivity): string {
  const phase = activityPhase(entry);
  const isTool =
    Boolean(entry.toolName) ||
    entry.kind === "tool" ||
    /\s+(started|running|completed|failed)$/.test(entry.title);
  return isTool
    ? `Tool · ${entry.toolName ?? entry.title.replace(/\s+(started|running|completed|failed)$/, "")} · ${phase}`
    : entry.title;
}

export function progressPercent(current: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)));
}

export function progressBar(
  current: number,
  total: number,
  width = 10
): string {
  const safeWidth = Math.max(1, Math.floor(width));
  const filled = Math.round(
    (progressPercent(current, total) / 100) * safeWidth
  );
  return `${"█".repeat(filled)}${"░".repeat(safeWidth - filled)}`;
}

// --- clipboard.ts ---

/** Same platform open as official Pi `utils/open-browser.ts`. */
export function openBrowser(target: string): void {
  if (!process.stdout.isTTY) {
    return;
  }
  const [cmd, args] =
    process.platform === "darwin"
      ? (["open", [target]] as const)
      : process.platform === "win32"
        ? (["rundll32", ["url.dll,FileProtocolHandler", target]] as const)
        : (["xdg-open", [target]] as const);
  spawn(cmd, [...args], { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

/**
 * Clipboard helper aligned with official Pi (`utils/clipboard.ts`).
 *
 * Uses Pi's public `copyToClipboard` for the native path. The optional `write`
 * hook is Thebe-only so tests and SSH sessions can inject OSC 52 onto a
 * specific stream — that parameter is not on the Pi export.
 */
function writeOsc52(text: string, write: (data: string) => void): boolean {
  try {
    const payload = Buffer.from(text, "utf8").toString("base64");
    write(`\x1b]52;c;${payload}\x07`);
    return true;
  } catch {
    return false;
  }
}

export async function copyToClipboard(
  text: string,
  write?: (data: string) => void
): Promise<boolean> {
  const osc = write ? writeOsc52(text, write) : false;
  try {
    await copyOfficial(text);
    return true;
  } catch {
    return osc;
  }
}

// --- footer.ts ---

/**
 * Single-line footer using pi-tui `truncateToWidth` / `visibleWidth`.
 * Official `FooterComponent` is bound to Pi AgentSession, so Thebe keeps a
 * pad-to-width dock for model/context state and the latest summary status.
 */
export class FooterDock {
  private lines: string[] = [""];
  private summaryLine = "";
  private taskLine = "";
  private openTasks?: () => void;

  setText(text: string): void {
    this.lines = text.length === 0 ? [""] : text.split("\n");
  }

  /** Keep the latest automatic summary in the dock, never in the transcript. */
  setSummary(summary?: string): void {
    this.summaryLine = formatSummaryLine(summary ?? "");
  }

  /** Persistent, clickable task roster entry; unlike transcript notices it cannot scroll away. */
  setTaskStatus(status?: string, onOpen?: () => void): void {
    this.taskLine = status?.trim() ?? "";
    this.openTasks = this.taskLine ? onOpen : undefined;
  }

  render(width: number): string[] {
    const lines = [
      ...(this.taskLine
        ? [
            `${chalk.cyan("◆ Tasks")} ${chalk.dim(`${this.taskLine} · click/Ctrl+G open`)}`,
          ]
        : []),
      ...(this.summaryLine ? [chalk.dim(`↳ ${this.summaryLine}`)] : []),
      ...this.lines,
    ];
    return lines.map((line) => {
      const truncated = truncateToWidth(line, width, "");
      const pad = Math.max(0, width - visibleWidth(truncated));
      return truncated + " ".repeat(pad);
    });
  }
  invalidate(): void {}

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.taskLine && event.type === "click" && event.y === 0) {
      this.openTasks?.();
      return { handled: true, render: true };
    }
    return undefined;
  }
}

/** Flatten a generated Markdown summary to one calm, single-line status. */
export function formatSummaryLine(summary: string): string {
  const flattened = summary
    .replace(/\s+/g, " ")
    .replace(/[*_`#>]/g, "")
    .trim();
  if (!flattened) return "";

  const firstSentence =
    flattened.match(/^(.+?[。！？!?](?:\s|$)|.+$)/)?.[1] ?? flattened;
  const sentence = firstSentence.trim();
  return sentence.length > 160 ? `${sentence.slice(0, 159)}…` : sentence;
}

// --- format.ts ---

export interface StartScreenOptions {
  version: string;
  model?: string;
  cwd: string;
  branch?: string;
  quiet?: boolean;
  width?: number;
  sessionTitle?: string;
}

export function renderStartScreen(options: StartScreenOptions): string {
  const versionStr = `v${options.version}`;
  const modelStr = options.model ? ` (connected to ${options.model})` : "";
  const header = `${chalk.bold(chalk.cyan("Thebe"))} ${chalk.dim(`${versionStr}${modelStr}`)}`;

  if (options.quiet) {
    return `${header}\n${chalk.dim("Enter send · Alt+Enter queue · / commands · Ctrl+P model · Ctrl+G tasks · Ctrl+Shift+G child")}\n`;
  }

  const termWidth =
    options.width ?? (process.stdout?.columns ? process.stdout.columns : 80);
  const cardWidth = Math.min(Math.max(42, termWidth - 2), 72);

  const home = process.env.HOME || process.env.USERPROFILE;
  const cwdDisplay = formatCwdForFooter(options.cwd, home);
  const branchDisplay = options.branch
    ? `(git: ${chalk.cyan(options.branch)})`
    : "";

  function makeCardLine(content: string, targetWidth: number): string {
    const vis = visibleWidth(content);
    if (vis > targetWidth - 4) {
      const truncated = truncateToWidth(content, targetWidth - 4, "…");
      const visTrunc = visibleWidth(truncated);
      const pad = Math.max(0, targetWidth - 4 - visTrunc);
      return `${chalk.dim("│ ")}${truncated}${" ".repeat(pad)}${chalk.dim(" │")}`;
    }
    const pad = Math.max(0, targetWidth - 4 - vis);
    return `${chalk.dim("│ ")}${content}${" ".repeat(pad)}${chalk.dim(" │")}`;
  }

  const topBorder = chalk.dim(`╭${"─".repeat(cardWidth - 2)}╮`);
  const botBorder = chalk.dim(`╰${"─".repeat(cardWidth - 2)}╯`);

  const cardTitle = `${chalk.bold.cyan("✦ Thebe Agent")} ${chalk.dim(`v${options.version}`)} · ${chalk.green("Ready")}`;
  const workspaceLine = `${cwdDisplay} ${branchDisplay}`.trim();
  const modelLine = options.model
    ? `${options.model} · Shift+Tab thinking level`
    : "no model · Shift+Tab thinking level";

  const lines = [
    topBorder,
    makeCardLine(cardTitle, cardWidth),
    makeCardLine(workspaceLine, cardWidth),
    makeCardLine(modelLine, cardWidth),
    botBorder,
    "",
  ];

  if (options.sessionTitle) {
    lines.push(chalk.dim(`session: ${options.sessionTitle}`));
  }

  lines.push(
    chalk.dim("Ask anything · / commands · ! bash · Ctrl+P model"),
    chalk.dim("Ctrl+T thinking · Ctrl+O tools · Alt+Enter queue · Esc cancel"),
    chalk.dim("Ctrl+G tasks · Ctrl+Shift+G open active child"),
    ""
  );

  return lines.join("\n");
}

/**
 * Compact token display. Same rules as official Pi
 * `FooterComponent.formatTokens` (not on the package public export).
 */
export function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1000000).toFixed(1)}M`;
}

export function formatCwd(cwd: string): string {
  const home = process.env.HOME;
  if (!home) return cwd;
  if (cwd === home) return "~";
  if (cwd.startsWith(home + "/")) return "~" + cwd.slice(home.length);
  return cwd;
}

export function formatCwdForFooter(cwd: string, home?: string): string {
  if (!home) return cwd;
  const resolvedCwd = resolve(cwd);
  const resolvedHome = resolve(home);
  const relativeToHome = relative(resolvedHome, resolvedCwd);
  const isInsideHome =
    relativeToHome === "" ||
    (relativeToHome !== ".." &&
      !relativeToHome.startsWith(`..${sep}`) &&
      !isAbsolute(relativeToHome));
  if (!isInsideHome) return cwd;
  return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

export function getGitBranch(cwd = process.cwd()): string | undefined {
  try {
    const branch = execSync("git rev-parse --abbrev-ref HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      cwd,
    }).trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

export function formatSessionTree(
  sessions: Array<{
    thebeSessionId: string;
    parentThebeSessionId?: string;
    title?: string;
    status?: string;
  }>,
  currentSessionId?: string
): string[] {
  if (sessions.length === 0) return ["(no sessions found)"];
  const byParent = new Map<string | undefined, typeof sessions>();
  for (const s of sessions) {
    const p = s.parentThebeSessionId;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p)!.push(s);
  }
  const lines: string[] = ["Session Branch Tree:"];
  function printNode(id: string | undefined, prefix: string): void {
    const children = byParent.get(id) ?? [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const isLast = i === children.length - 1;
      const marker = child.thebeSessionId === currentSessionId ? "★ " : "● ";
      const branch = isLast ? "└── " : "├── ";
      lines.push(
        `${prefix}${branch}${marker}${child.thebeSessionId.slice(0, 8)} (${child.title || "untitled"}) [${child.status ?? "idle"}]`
      );
      printNode(child.thebeSessionId, prefix + (isLast ? "    " : "│   "));
    }
  }
  const roots = byParent.get(undefined) ?? [];
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]!;
    const marker = root.thebeSessionId === currentSessionId ? "★ " : "● ";
    lines.push(
      `${marker}${root.thebeSessionId.slice(0, 8)} (${root.title || "untitled"}) [${root.status ?? "idle"}]`
    );
    printNode(root.thebeSessionId, "  ");
  }
  return lines;
}

export function formatSessionAge(date: Date): string {
  const now = Date.now();
  const diffMs = now - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return "now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}w ago`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo ago`;
  return `${Math.floor(diffDays / 365)}y ago`;
}

// --- goal.ts ---

/** Render a completed Goal as one ordinary parent-session result block. */
export function formatGoalConclusion(run: GoalRun): string {
  const review = run.lastReview;
  const lines = [
    `### Goal ${run.status}`,
    "",
    `**Objective:** ${run.goal}`,
    `**Result:** ${run.summary ?? `Goal ${run.status}.`}`,
  ];
  if (review) {
    lines.push(`**Verification:** ${review.critique}`);
    if (review.remainingTasks?.length) {
      lines.push(`**Remaining:** ${review.remainingTasks.join("; ")}`);
    }
  }
  if (run.finalReport) {
    lines.push("", "#### Verification report", "", run.finalReport);
  }
  if (run.error) {
    lines.push("", `**Error:** ${run.error}`);
  }
  return lines.join("\n");
}

// --- markdown-source.ts ---

const sources = new WeakMap<object, string>();

export function stashMarkdownSource(md: Markdown, text: string): void {
  sources.set(md, text);
}

export function readMarkdownSource(md: Markdown): string {
  return sources.get(md) ?? "";
}
