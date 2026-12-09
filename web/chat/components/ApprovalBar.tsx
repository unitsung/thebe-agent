import clsx from "clsx";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { useI18n } from "../../i18n/index.ts";
import styles from "./ApprovalBar.module.css";

export type PendingApproval = {
  id: string;
  sessionId: string;
  toolName: string;
  argsSummary?: string;
  risk?: "high" | "standard";
  state: "pending" | "resolving" | "allowed" | "denied";
  error?: string;
};

function formatArgsSummary(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return raw;
  }
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return raw;
  }
}

export function ApprovalBar({
  approvals,
  onResolve,
}: {
  approvals: PendingApproval[];
  onResolve: (
    id: string,
    decision: { response: "allow" | "deny"; remember: boolean }
  ) => void;
}): React.JSX.Element | null {
  const { t } = useI18n();
  if (approvals.length === 0) return null;

  const pendingItems = approvals.filter((item) => item.state === "pending");

  return (
    <div className={styles.region} role="region" aria-label={t("工具审批")}>
      {pendingItems.length >= 2 ? (
        <div className={styles.batchBar}>
          <span className={styles.batchCount}>
            {t("待审批 {count} 项", { count: pendingItems.length })}
          </span>
          <div className={styles.batchActions}>
            <button
              type="button"
              className={clsx(styles.btn, styles.btnPrimary)}
              onClick={() => {
                for (const item of pendingItems) {
                  onResolve(item.id, { response: "allow", remember: false });
                }
              }}
            >
              {t("全部允许一次")}
            </button>
            <button
              type="button"
              className={clsx(styles.btn, styles.btnDanger)}
              onClick={() => {
                for (const item of pendingItems) {
                  onResolve(item.id, { response: "deny", remember: false });
                }
              }}
            >
              {t("全部拒绝")}
            </button>
          </div>
        </div>
      ) : null}

      {approvals.map((item) => {
        const busy = item.state === "resolving";
        const resolved = item.state === "allowed" || item.state === "denied";
        return (
          <div
            key={item.id}
            className={clsx(
              styles.card,
              item.risk === "high" && styles.highRisk,
              resolved && styles.resolved
            )}
          >
            <div className={styles.header}>
              <div className={styles.titleGroup}>
                <ShieldCheck size={15} className={styles.shieldIcon} />
                <span className={styles.toolChip}>{item.toolName}</span>
                {item.risk === "high" ? (
                  <span className={styles.riskBadge}>
                    <AlertTriangle size={12} />
                    <span>{t("高风险")}</span>
                  </span>
                ) : null}
              </div>
              {item.state === "allowed" ? (
                <span className={clsx(styles.statusBadge, styles.allowedBadge)}>
                  {t("已允许")}
                </span>
              ) : item.state === "denied" ? (
                <span className={clsx(styles.statusBadge, styles.deniedBadge)}>
                  {t("已拒绝")}
                </span>
              ) : item.state === "resolving" ? (
                <span className={styles.statusBadge}>{t("处理中…")}</span>
              ) : null}
            </div>

            {item.argsSummary ? (
              <pre className={styles.args}>
                {formatArgsSummary(item.argsSummary)}
              </pre>
            ) : null}

            {item.error ? (
              <p className={styles.error} role="alert">
                {item.error}
              </p>
            ) : null}

            {!resolved ? (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnPrimary)}
                  disabled={busy}
                  onClick={() =>
                    onResolve(item.id, { response: "allow", remember: false })
                  }
                >
                  {t("允许一次")}
                </button>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnSecondary)}
                  disabled={busy}
                  onClick={() =>
                    onResolve(item.id, { response: "allow", remember: true })
                  }
                >
                  {t("本会话记住")}
                </button>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnDanger)}
                  disabled={busy}
                  onClick={() =>
                    onResolve(item.id, { response: "deny", remember: false })
                  }
                >
                  {t("拒绝")}
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
