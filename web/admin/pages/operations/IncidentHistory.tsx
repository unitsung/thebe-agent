import { IconRefresh } from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import { Button, Modal, Tag } from "@douyinfe/semi-ui-19";
import type { InspectionIncident } from "../../../../src/agent/orchestration/schedules/incident-schema.ts";
import type { RecipeSchedule } from "../../../../src/agent/orchestration/schedules/recipe-schema.ts";
import { when, type AdminAction, type AdminApi } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import {
  canRequestRestart,
  diagnosticAdvice,
  readIncidents,
  requestRestartApproval,
  recoveryStatus,
  restartStatus,
  startStatus,
  possibleCause,
} from "./incident-history.ts";

export function IncidentHistory({
  row,
  apiCall,
  action,
  blocked,
  run,
}: {
  row: RecipeSchedule;
  apiCall: AdminApi;
  action: AdminAction;
  blocked: boolean;
  run: () => Promise<boolean>;
}) {
  const { t, language } = useAdminLocale();
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<InspectionIncident[] | null>();
  const [rechecked, setRechecked] = useState<string>();
  const refresh = () => setRevision((n) => n + 1);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setItems(undefined);
    void readIncidents(apiCall, row.id).then(
      (rows) => {
        if (current) setItems(rows);
      },
      () => {
        if (current) setItems(null);
      }
    );
    return () => {
      current = false;
    };
  }, [apiCall, row, open, revision]);

  async function recheck(ticketId: string) {
    if (await run()) {
      setRechecked(ticketId);
      setItems(undefined);
    }
  }

  function requestRestart(
    item: InspectionIncident,
    resource: string,
    start = false
  ) {
    Modal.confirm({
      title: t(start ? "Request start approval" : "Request restart approval"),
      content: [
        row.title,
        t("Ticket") + " " + item.ticketId.slice(0, 8),
        t("Container") + " " + resource.slice(0, 8),
        t(
          start
            ? "Core will check the stopped container again. Starting it requires device approval."
            : "Core will check the container again. A restart requires approval on your device."
        ),
      ].join(" · "),
      okText: t("Send request"),
      cancelText: t("Cancel"),
      onOk: () =>
        action(
          async () => {
            try {
              await requestRestartApproval(
                apiCall,
                row.id,
                item.ticketId,
                resource,
                start
              );
              refresh();
            } catch (error) {
              refresh();
              throw new Error(
                t(
                  error instanceof AdminApiError && error.status === 409
                    ? "Restart approval unavailable. Check the latest incident and pending approvals."
                    : "Could not confirm the request. Refresh history before trying again."
                )
              );
            }
          },
          t(start ? "Start request recorded" : "Restart request recorded"),
          false
        ),
    });
  }

  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t("Incident history")}</summary>
      {items === null ? (
        <p role="alert">
          {t("Incident history unavailable")}{" "}
          <Button
            icon={<IconRefresh />}
            theme="borderless"
            aria-label={t("Retry")}
            title={t("Retry")}
            onClick={refresh}
          />
        </p>
      ) : !items ? (
        <p>{t("Loading")}</p>
      ) : (
        <>
          <Button
            icon={<IconRefresh />}
            aria-label={t("Refresh history")}
            title={t("Refresh history")}
            theme="borderless"
            onClick={refresh}
          />
          {rechecked && (
            <p role="status">
              {t("Recheck result")} · {t("Ticket")} {rechecked.slice(0, 8)} ·{" "}
              {t(
                recoveryStatus(
                  items.find((item) => item.ticketId === rechecked)
                )
              )}
            </p>
          )}
          {!items.length && <p>{t("No recent incidents")}</p>}
          {items.map((item) => {
            const active =
              item.state === "active" &&
              item.ticketId === row.incident?.ticketId;
            const diagnoses = [
              item.diagnosis,
              ...(item.additionalDiagnoses ?? []),
            ];
            return (
              <section key={item.ticketId}>
                <div className="row-actions">
                  <strong>
                    {t("Ticket")} · {item.ticketId.slice(0, 8)}
                  </strong>
                  <Tag
                    color={
                      item.state === "recovered"
                        ? "green"
                        : active
                          ? "orange"
                          : "grey"
                    }
                  >
                    {t(recoveryStatus(item))}
                  </Tag>
                  {active && (
                    <Button
                      size="small"
                      disabled={blocked}
                      onClick={() => void recheck(item.ticketId)}
                    >
                      {t("Recheck incident")}
                    </Button>
                  )}
                </div>
                <p>
                  {t("Opened")} · {when(item.openedAt, language)} ·{" "}
                  {t("Resources checked")} {item.checked} · {t("Anomalies")}{" "}
                  {item.anomalies}
                </p>
                {item.state === "recovered" && (
                  <p>
                    {t("Recovered at")} · {when(item.recoveredAt, language)}
                  </p>
                )}
                {item.hypothesis && (
                  <p>
                    <strong>
                      {t("Potential cause")} · {item.hypothesis.resources}{" "}
                      {t("affected resources")}
                    </strong>{" "}
                    {t(possibleCause[item.hypothesis.cause])}{" "}
                    {item.hypothesis.relatedTicketId && (
                      <span>
                        {t("Nearby storage incident within 15 minutes")} ·{" "}
                        {item.hypothesis.relatedTicketId.slice(0, 8)}
                      </span>
                    )}
                  </p>
                )}
                {diagnoses.map((diagnosis) => {
                  if (!diagnosis) return null;
                  const repair =
                    diagnosis === item.diagnosis
                      ? item.restart
                      : item.additionalRepairs?.find(
                          (r) => r.resource === diagnosis.resource
                        );
                  const canRequest =
                    row.recipe.capability === "container_list" &&
                    canRequestRestart(item, row.incident?.ticketId, diagnosis);
                  const advice = diagnosticAdvice(diagnosis.code);
                  return (
                    advice && (
                      <p key={diagnosis.resource}>
                        {t("Initial diagnosis")} ·{" "}
                        {diagnosis.resource.slice(0, 8)} · {t(advice)}{" "}
                        {canRequest && (
                          <>
                            <Button
                              size="small"
                              disabled={blocked}
                              onClick={() =>
                                requestRestart(item, diagnosis.resource)
                              }
                            >
                              {t("Request restart approval")}
                            </Button>
                            {diagnosis.code === "container_exited" && (
                              <Button
                                size="small"
                                disabled={blocked}
                                onClick={() =>
                                  requestRestart(item, diagnosis.resource, true)
                                }
                              >
                                {t("Request start approval")}
                              </Button>
                            )}
                          </>
                        )}
                        {repair && (
                          <span role="status">
                            {t(
                              repair.operation === "start"
                                ? "Start approval"
                                : "Restart approval"
                            )}{" "}
                            · {repair.approvalId.slice(0, 8)} ·{" "}
                            {t(
                              (repair.operation === "start"
                                ? startStatus
                                : restartStatus
                              )[repair.status]
                            )}{" "}
                            {active &&
                              repair.status === "succeeded" &&
                              t("Recheck the incident to verify recovery.")}
                          </span>
                        )}
                      </p>
                    )
                  );
                })}
              </section>
            );
          })}
        </>
      )}
    </details>
  );
}
