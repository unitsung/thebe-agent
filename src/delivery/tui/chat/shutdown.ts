/** Stop rendering, drain in-flight agent work, dispose sandbox VMs, and exit once. */
export function shutdownThebeTui(params: {
  tui?: { stop: () => void };
  agent?: { quiesce: () => Promise<void> };
  disposeSandboxVms?: () => Promise<void>;
  exit?: (code: number) => void;
}): void {
  const exit = params.exit ?? ((code: number) => process.exit(code));
  params.tui?.stop();
  if (!params.agent && !params.disposeSandboxVms) {
    exit(0);
    return;
  }
  let exited = false;
  const finish = (code: number) => {
    if (exited) return;
    exited = true;
    clearTimeout(force);
    exit(code);
  };
  // A hung drain must not trap the terminal, but the window has to fit
  // stopping the OS-sandbox proxies.
  const force = setTimeout(() => finish(0), 4_000);
  force.unref?.();
  const drain = params.agent
    ? params.agent.quiesce().catch(() => {})
    : Promise.resolve();
  void drain
    .then(() => params.disposeSandboxVms?.().catch(() => {}))
    .finally(() => finish(0));
}
