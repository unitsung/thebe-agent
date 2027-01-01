import { PageAction } from "../../shell/PageActions.tsx";
import {
  IconRefresh,
  IconDownload,
  IconChevronLeft,
  IconChevronRight,
} from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Modal,
  Select,
  Space,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { NotificationTarget } from "../../../../src/agent/communication/notifications/types.ts";
import type { AdminAction, AdminApi } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { ChannelIcon } from "./ChannelIcon.tsx";
import { matchesOption, option } from "../../shared/options.tsx";
import {
  canConfirm,
  downloadHistory,
  pageSize,
  readHistory,
  type ChannelDelivery,
} from "./notification-history.ts";

const outcomes = {
  queued: "Queued",
  accepted: "Provider accepted",
  unknown: "Unknown",
  failed: "Failed",
  skipped: "Skipped",
};

const guidance = new Map([
  ["address_rejected", "Check the address and required fields."],
  ["adapter_missing", "Check that the channel is configured."],
  ["temporarily_unavailable", "Temporarily unavailable. Test again later."],
  [
    "provider_rejected",
    "Rejected. Check credentials and destination permissions.",
  ],
  [
    "provider_result_unknown",
    "Result unknown. Check the destination before retrying.",
  ],
  ["routing_skipped", "Check the target settings and rate limits."],
  ["retry_pending", "Core will retry automatically."],
]);

type Controls = {
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  reload: () => void;
};

export function DeliveryResult({
  row,
  controls,
}: {
  row: ChannelDelivery;
  controls: Controls;
}) {
  const { t, language } = useAdminLocale();
  const reference = row.eventId.slice(-8);
  const hint = row.reason && guidance.get(row.reason);
  function confirm() {
    Modal.confirm({
      title: t("Confirm receipt"),
      content: [
        row.status === "unknown" ? t("The provider outcome is unknown.") : "",
        t("Confirm only if the received message shows this reference."),
        reference,
      ].join(" "),
      okText: t("Confirm"),
      cancelText: t("Cancel"),
      onOk: () =>
        controls.action(
          async () => {
            try {
              await controls.apiCall("/v1/notifications/test/confirm", "POST", {
                targetId: row.targetId,
                eventId: row.eventId,
              });
            } catch (error) {
              if (error instanceof AdminApiError && error.status === 409)
                throw new Error(
                  t(
                    "The test has expired or the target changed. Send a new test."
                  )
                );
              throw new Error(
                t("Could not confirm receipt. Refresh and try again.")
              );
            } finally {
              controls.reload();
            }
          },
          t("Receipt confirmed"),
          false
        ),
    });
  }
  return (
    <>
      <div className="row-actions">
        {row.test && <code>{reference}</code>}
        <Tag color={row.status === "failed" ? "red" : "grey"}>
          {t(outcomes[row.status])}
        </Tag>
        <span>{when(row.at, language)}</span>
        {row.nextAttemptAt && (
          <span>
            {t("Next attempt")} · {when(row.nextAttemptAt, language)}
          </span>
        )}
        {row.status === "queued" && row.retryId && (
          <Button
            size="small"
            disabled={controls.busy}
            onClick={() =>
              Modal.confirm({
                title: t("Retry delivery"),
                content:
                  (language === "zh-CN"
                    ? "立即请求重试此投递？"
                    : "Request an earlier retry for this delivery?") +
                  " · " +
                  reference,
                okText: t("Retry delivery"),
                cancelText: t("Cancel"),
                onOk: () =>
                  controls.action(
                    async () => {
                      try {
                        const saved = await controls.apiCall(
                          "/v1/notifications/retry",
                          "POST",
                          {
                            retryId: row.retryId,
                          }
                        );
                        if (saved.queued !== true) throw new Error();
                      } catch (error) {
                        throw new Error(
                          t(
                            error instanceof AdminApiError &&
                              error.status === 409
                              ? "This retry is no longer available. Check the latest status."
                              : "Could not request a retry. Refresh and try again."
                          )
                        );
                      } finally {
                        controls.reload();
                      }
                    },
                    t("Retry queued"),
                    false
                  ),
              })
            }
          >
            {t("Retry delivery")}
          </Button>
        )}
        {row.receiptExpiresAt && (
          <Tag>
            {t("Tracking deadline")} · {when(row.receiptExpiresAt, language)}
          </Tag>
        )}
        {row.receivedAt && (
          <Tag color="green">
            {t("Receiver reported delivery")} · {when(row.receivedAt, language)}
          </Tag>
        )}
        {row.clickedAt && (
          <Tag color="blue">
            {t("Signed-in link open")} · {when(row.clickedAt, language)}
          </Tag>
        )}
        {row.confirmedAt ? (
          <Tag color="green">
            {t("Receipt confirmed")} · {when(row.confirmedAt, language)}
          </Tag>
        ) : (
          canConfirm(row) && (
            <Button size="small" disabled={controls.busy} onClick={confirm}>
              {t("Confirm receipt")}
            </Button>
          )
        )}
      </div>
      {hint && !row.confirmedAt && (
        <Typography.Text type="tertiary">{t(hint)}</Typography.Text>
      )}
    </>
  );
}

export function ChannelHistory({
  targets,
  controls,
}: {
  targets: NotificationTarget[];
  controls: Controls;
}) {
  const { t } = useAdminLocale();
  const { apiCall, action, busy, reload } = controls;
  const [targetId, setTargetId] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Awaited<
    ReturnType<typeof readHistory>
  > | null>();
  useEffect(() => {
    let current = true;
    setPage(undefined);
    void readHistory(apiCall, targetId, offset).then(
      (value) => {
        if (current) setPage(value);
      },
      () => {
        if (current) setPage(null);
      }
    );
    return () => {
      current = false;
    };
  }, [apiCall, targets, targetId, offset]);

  async function download() {
    const query = targetId ? "?" + new URLSearchParams({ targetId }) : "";
    try {
      const report = await apiCall("/v1/notifications/history-export" + query);
      downloadHistory(report, "notification");
    } catch {
      throw new Error(t("Could not export delivery history. Try again."));
    }
  }
  return (
    <Card
      title={t("Delivery history")}
      headerExtraContent={
        <Space spacing={4}>
          <PageAction
            label={t("Refresh data")}
            icon={<IconRefresh />}
            disabled={busy}
            onClick={() => {
              setOffset(0);
              reload();
            }}
          />
          <PageAction
            label={t("Export JSON")}
            icon={<IconDownload />}
            disabled={busy || page === undefined}
            onClick={() => void action(download, "", false)}
          />
        </Space>
      }
    >
      <div className="row-actions">
        <Select
          aria-label={t("Filter by target")}
          style={{ width: "100%", maxWidth: 360 }}
          value={targetId}
          filter={matchesOption}
          searchPosition="dropdown"
          searchPlaceholder={t("Search channels")}
          optionList={[
            { value: "", label: t("All targets") },
            ...(targetId && !targets.some((row) => row.id === targetId)
              ? [{ value: targetId, label: t("Other target") }]
              : []),
            ...targets.map((row) =>
              option(
                row.id,
                (row.label || row.id) + " · " + row.channel.source,
                <ChannelIcon source={row.channel.source} />
              )
            ),
          ]}
          onSelect={(value) => {
            setTargetId(String(value));
            setOffset(0);
          }}
        />
      </div>
      <p>
        {t(
          "The export covers all pages for this filter and omits identifiers and message content."
        )}
      </p>
      {page === null ? (
        <p role="alert">{t("Could not load delivery history.")}</p>
      ) : !page ? (
        <p>{t("Loading")}</p>
      ) : page.items.length === 0 ? (
        <p>{t("No retained deliveries.")}</p>
      ) : (
        page.items.map((row) => {
          const target = targets.find((item) => item.id === row.targetId);
          return (
            <div className="notification-target" key={row.id}>
              <Typography.Text strong>
                <ChannelIcon
                  source={row.channel ?? target?.channel.source ?? ""}
                />
                {target ? target.label || target.id : t("Other target")}
              </Typography.Text>{" "}
              · {row.channel} · {t(row.test ? "Test message" : "Notification")}
              <DeliveryResult row={row} controls={controls} />
            </div>
          );
        })
      )}
      <div className="row-actions">
        {offset > 0 && (
          <PageAction
            icon={<IconChevronLeft />}
            label={t("Previous")}
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
          />
        )}
        {page?.next !== undefined && (
          <PageAction
            icon={<IconChevronRight />}
            label={t("Next")}
            onClick={() => setOffset(page.next!)}
          />
        )}
      </div>
    </Card>
  );
}
