import { IconRefresh } from "@douyinfe/semi-icons";
import { useEffect, useState, useRef } from "react";
import { Button, Card, Tag } from "@douyinfe/semi-ui-19";
import {
  loadPending,
  readPending,
  pendingKey,
  detailPath,
  type Pending,
  type Source,
} from "./pending.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { when, type AdminApi } from "../../shared/types.ts";

const labels: Record<Source, string> = {
  activity: "Diagnosis",
  permissions: "Tool permission",
  "mcp-approvals": "MCP write",
  decisions: "Decision",
  tickets: "Ticket",
};

export function PendingWork({
  apiCall,
  updated,
}: {
  apiCall: AdminApi;
  updated?: Date;
}) {
  const { t, language } = useAdminLocale();
  const [view, setView] = useState<Awaited<ReturnType<typeof loadPending>>>();
  const [sequence, reload] = useState(0);
  const [detail, setDetail] = useState<Pending>();
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setView(undefined);
    setDetail(undefined);
    void loadPending(apiCall).then((value) => {
      if (generation.current === current) setView(value);
    });
    return () => {
      generation.current++;
    };
  }, [apiCall, sequence, updated]);
  const refresh = () => reload((n) => n + 1);
  async function open(row: Pending) {
    const current = ++generation.current;
    setDetail(undefined);
    setMessage("");
    try {
      const latest = await readPending(apiCall, row);
      if (current !== generation.current) return;
      if (!latest) {
        setMessage(t("This item is no longer pending."));
        refresh();
        return;
      }
      setDetail(latest);
    } catch {
      if (current === generation.current) setMessage(t("Unavailable"));
    }
  }
  return (
    <Card
      title={t("Needs attention")}
      headerExtraContent={
        <Button
          icon={<IconRefresh />}
          aria-label={t("Refresh")}
          title={t("Refresh")}
          onClick={() => {
            setMessage("");
            refresh();
          }}
        />
      }
    >
      <p>
        {t("Read only. Use the original approval screen for each decision.")}
      </p>
      {message && <p role="status">{message}</p>}
      {!view && <p>{t("Loading")}</p>}
      {view?.failed.map((s) => (
        <p key={s} role="alert">
          {t(labels[s])} · {t("Unavailable")}
        </p>
      ))}
      {view?.truncated.map((s) => (
        <p key={s}>
          {t(labels[s])} · {t("Showing recent items only")}
        </p>
      ))}
      {view?.rows.length === 0 && (
        <p>{t("No pending items in the available sources.")}</p>
      )}
      {view?.rows.map((row) => {
        const duration = Math.max(
          0,
          Math.floor((Date.now() - Date.parse(row.at)) / 60000)
        );
        const related = view.rows.filter((other) =>
          row.related.includes(pendingKey(other))
        );
        return (
          <article
            id={"pending-" + encodeURIComponent(pendingKey(row))}
            className="inspection-item"
            key={pendingKey(row)}
          >
            <div className="toolbar">
              <strong>
                {t(labels[row.source])} · {row.target}
              </strong>
              <Tag>{t(row.risk)}</Tag>
            </div>
            <p>
              {row.id.slice(-8)} · {when(row.at, language)}{" "}
              {Number.isFinite(duration) &&
                " · " + duration + " " + t("min waiting")}
            </p>
            <div className="row-actions">
              <Button onClick={() => void open(row)}>{t("View latest")}</Button>
              {related.map((other) => (
                <a
                  key={pendingKey(other)}
                  href={"#pending-" + encodeURIComponent(pendingKey(other))}
                >
                  {t("Related")} · {t(labels[other.source])}{" "}
                  {other.id.slice(-8)}
                </a>
              ))}
            </div>
            {detail && pendingKey(detail) === pendingKey(row) && (
              <div role="status">
                <p>
                  {t(detail.risk)} · {detail.target} ·{" "}
                  {when(detail.at, language)}
                </p>
                {(detail.source === "activity" ||
                  detail.source === "tickets") && (
                  <p>
                    <a
                      href={
                        "thebe://" +
                        (detail.source === "activity" ? "approval" : "goal") +
                        "/" +
                        encodeURIComponent(detail.id)
                      }
                    >
                      {t("Open in App")}
                    </a>
                  </p>
                )}
                <code>GET {detailPath(detail)}</code>
              </div>
            )}
          </article>
        );
      })}
    </Card>
  );
}
