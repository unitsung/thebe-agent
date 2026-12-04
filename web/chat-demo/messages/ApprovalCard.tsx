import clsx from "clsx";
import { IconWarningOutline16 } from "../base/icons.tsx";
import styles from "./ApprovalCard.module.css";

export type PendingApproval = {
  id: string;
  sessionId: string;
  toolName: string;
  argsSummary?: string;
  risk?: "high" | "standard";
  state: "pending" | "resolving" | "allowed" | "denied";
  error?: string;
};

export const ApprovalList = ({
  approvals,
  onResolve,
}: {
  approvals: PendingApproval[];
  onResolve: (
    id: string,
    decision: { response: "allow" | "deny"; remember: boolean }
  ) => void;
}) => {
  if (approvals.length === 0) {
    return null;
  }

  return (
    <div className={styles.region} role="region" aria-label="工具审批">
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
                <span className={styles.toolChip}>{item.toolName}</span>
                {item.risk === "high" ? (
                  <span className={styles.riskBadge}>
                    <IconWarningOutline16 />
                    <span>高风险</span>
                  </span>
                ) : null}
              </div>
              {item.state === "allowed" ? (
                <span className={clsx(styles.statusBadge, styles.allowedBadge)}>
                  已允许
                </span>
              ) : item.state === "denied" ? (
                <span className={clsx(styles.statusBadge, styles.deniedBadge)}>
                  已拒绝
                </span>
              ) : item.state === "resolving" ? (
                <span className={styles.statusBadge}>处理中…</span>
              ) : null}
            </div>
            {item.argsSummary ? (
              <pre className={styles.args}>{item.argsSummary}</pre>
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
                  允许一次
                </button>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnSecondary)}
                  disabled={busy}
                  onClick={() =>
                    onResolve(item.id, { response: "allow", remember: true })
                  }
                >
                  本会话记住
                </button>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnDanger)}
                  disabled={busy}
                  onClick={() =>
                    onResolve(item.id, { response: "deny", remember: false })
                  }
                >
                  拒绝
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};
