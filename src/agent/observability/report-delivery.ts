import type { NotificationService } from "../communication/notifications/service.ts";
import type { OperationsReport, ReportPeriod } from "./report-schema.ts";

const day = 86400000;
function describe(report: OperationsReport) {
  const { current: c, previous: p } = report;
  const change = c.anomalies - p.anomalies;
  return [
    c.start.slice(0, 10) +
      " – " +
      new Date(Date.parse(c.end) - 1).toISOString().slice(0, 10) +
      " UTC",
    "Inspections " +
      c.inspections +
      " · passed " +
      c.passed +
      " · inconclusive " +
      c.inconclusive,
    "Anomalies " +
      c.anomalies +
      " (" +
      (change > 0 ? "+" : "") +
      change +
      " vs prior period)",
    "Repair attempts " +
      c.repairs +
      " · failures " +
      c.failedRepairs +
      " · declined " +
      c.denied,
    ...(report.coverage === "partial"
      ? ["Audit history incomplete. Totals may be low."]
      : []),
  ].join("\n");
}

export function createReportDelivery(options: {
  now: () => Date;
  read: (period: ReportPeriod, offset: number) => Promise<OperationsReport>;
  notifications: Pick<NotificationService, "settings" | "notify">;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let running: Promise<void> | undefined;

  async function due() {
    const { targets, updatedAt } = await options.notifications.settings();
    const now = options.now();
    const midnight = Math.floor(now.getTime() / day) * day;
    const week = midnight - ((now.getUTCDay() + 6) % 7) * day;
    for (const period of ["daily", "weekly"] as const) {
      const boundary = period === "daily" ? midnight : week;
      if (
        Date.parse(updatedAt) >= boundary ||
        !targets.some((t) => t.enabled && t.reports?.includes(period))
      )
        continue;
      const report = await options.read(period, 1);
      if (
        report.coverage === "empty" ||
        report.coverage === "disabled" ||
        Date.parse(report.current.end) !== boundary
      )
        continue;
      await options.notifications.notify({
        id: "operations-" + period + "-" + report.current.start.slice(0, 10),
        category: "completed",
        priority: "normal",
        reportPeriod: period,
        title:
          period === "daily"
            ? "Daily operations report"
            : "Weekly operations report",
        body: describe(report),
        createdAt: new Date(boundary).toISOString(),
      });
    }
  }

  function tick() {
    if (!active || running) return;
    const schedule = (failed: boolean) => {
      running = undefined;
      if (!active) return;
      const remaining = day - (options.now().getTime() % day);
      timer = setTimeout(tick, failed ? Math.min(remaining, 60000) : remaining);
      timer.unref();
    };
    running = due().then(
      () => schedule(false),
      () => schedule(true)
    );
  }
  return {
    start() {
      if (!active) {
        active = true;
        tick();
      }
    },
    async stop() {
      active = false;
      clearTimeout(timer);
      await running;
    },
  };
}
