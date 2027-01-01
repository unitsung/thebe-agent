import { PageAction } from "../../shell/PageActions.tsx";
import { useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  SideSheet,
  List,
  Tag,
  Typography,
  Tooltip,
} from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconHistory,
  IconQrCode,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconPlay,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import {
  isPairedForPush,
  pushDeliveryResult,
  testPushResult,
} from "../../shared/status.ts";
import type {
  NotificationDeliveryRecord,
  NotificationDeliveryStep,
} from "../../../../src/agent/communication/notifications/types.ts";
import qrcode from "../../../vendor/qrcode-generator/qrcode.mjs";
import type {
  AdminAction,
  AdminApi,
  Device,
  Json,
  PushIdentity,
} from "../../shared/types.ts";
import { expiryDelay, pathName, when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { downloadHistory } from "./notification-history.ts";

export function Push({
  refresh,
  devices,
  pushIdentity,
  health,
  apiCall,
  action,
  busy,
}: {
  refresh: () => Promise<boolean>;
  devices: Device[] | null;
  pushIdentity: PushIdentity | null;
  health: Json;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [search, setSearch] = useState("");
  const [test, setTest] = useState<{
    id: string;
    device: string;
    previous?: string;
  } | null>(null);
  const [invitation, setInvitation] = useState<{
    image: string;
    expiresAt: string;
  } | null>(null);

  useEffect(() => {
    if (!invitation) return;
    const delay = expiryDelay(invitation.expiresAt);
    if (delay === undefined) return;
    const timer = window.setTimeout(() => setInvitation(null), delay);
    return () => clearTimeout(timer);
  }, [invitation]);

  const visibleDevices = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return devices?.filter((device) =>
      [
        device.alias,
        device.platform,
        device.registrationId,
        ...device.categories,
      ]
        .filter((part): part is string => typeof part === "string")
        .some((part) => part.toLocaleLowerCase().includes(normalized))
    );
  }, [devices, search]);
  const secureOrigin = location.protocol === "https:";
  const canPair = pushIdentity?.invitationsAvailable === true;
  const canTest = pushIdentity?.testAvailable === true;
  const pairingIssue = !pushIdentity
    ? t("Push capabilities could not be loaded.")
    : !canPair
      ? t("Push pairing requires a configured HTTPS relay on the server.")
      : !secureOrigin
        ? t(
            "Open this page over HTTPS to create a push QR, or register in the App under Settings → Notifications."
          )
        : null;

  async function pair() {
    await action(
      async () => {
        const invite = await apiCall("/v1/push/invitations", "POST", {});
        if (
          typeof invite.url !== "string" ||
          typeof invite.expiresAt !== "string"
        ) {
          throw new Error(t("The server did not return a pairing invitation"));
        }
        const qr = qrcode(0, "M");
        qr.addData(invite.url);
        qr.make();
        setInvitation({
          image: qr.createDataURL(5),
          expiresAt: invite.expiresAt,
        });
      },
      t("Pairing QR ready"),
      false
    );
  }

  function renderDevice(device: Device) {
    const alerts = device.categories.includes("thebe.ticket");
    const path = `/v1/push/devices/${pathName(device.registrationId)}`;
    const status =
      device.revocation === "pending"
        ? t("Revocation pending")
        : device.revocation
          ? `${t("Revocation")}: ${t(device.revocation)}`
          : device.relayDeviceId
            ? t("Registered with Relay")
            : t("Registration pending");
    return (
      <List.Item key={device.registrationId} className="paired-device">
        <Tooltip
          content={<>{device.categories.join(", ") || t("No categories")}</>}
        >
          <Typography.Text strong>
            {device.alias ||
              (device.platform === "ios" ? "iOS" : device.platform)}{" "}
            · {device.registrationId.slice(-6)}
          </Typography.Text>
        </Tooltip>
        <Tag
          color={
            device.revocation
              ? "orange"
              : device.relayDeviceId
                ? "green"
                : "grey"
          }
        >
          {status}
        </Tag>
        <div className="row-actions">
          {isPairedForPush(device) &&
            (alerts || pushIdentity?.ticketAlertsAvailable) && (
              <Button
                size="small"
                disabled={busy}
                onClick={() =>
                  void action(
                    () => apiCall(path, "PATCH", { ticketAlerts: !alerts }),
                    alerts
                      ? t("Ticket alerts disabled")
                      : t("Ticket alerts enabled")
                  )
                }
              >
                {alerts
                  ? t("Disable Ticket alerts")
                  : t("Enable Ticket alerts")}
              </Button>
            )}
          {canTest && (
            <Button
              icon={<IconPlay />}
              size="small"
              theme="light"
              type="primary"
              disabled={!isPairedForPush(device) || busy}
              onClick={() =>
                void action(async () => {
                  const { id } = await apiCall(path + "/test", "POST", {});
                  if (typeof id === "string")
                    setTest({
                      id,
                      device: device.registrationId,
                      previous: device.delivery?.latestTest?.eventId,
                    });
                }, "")
              }
            >
              {t("Test push")}
            </Button>
          )}
          <Button
            theme="borderless"
            type="danger"
            icon={<IconDelete />}
            aria-label={t("Revoke")}
            title={t("Revoke")}
            disabled={Boolean(device.revocation) || busy}
            onClick={() =>
              Modal.confirm({
                title: t("Stop push notifications for this device?"),
                content: [
                  device.alias || device.platform,
                  device.registrationId.slice(-6),
                  t("App access is managed separately."),
                ].join(" · "),
                okText: t("Revoke"),
                cancelText: t("Cancel"),
                okType: "danger",
                onOk: () =>
                  action(
                    () => apiCall(path, "DELETE"),
                    t("Device revocation requested")
                  ),
              })
            }
          />
        </div>
        {device.relayDeviceId && (
          <DeviceHistory
            refresh={refresh}
            key={device.relayDeviceId}
            apiCall={apiCall}
            device={device}
            target={device.relayDeviceId}
            testId={
              test?.device === device.registrationId &&
              (!device.delivery?.latestTest ||
                [test.id, test.previous].includes(
                  device.delivery.latestTest.eventId
                ))
                ? test.id
                : undefined
            }
          />
        )}
      </List.Item>
    );
  }

  return (
    <>
      <Card
        title={t("Pair for push notifications")}
        headerExtraContent={
          !pairingIssue && (
            <PageAction
              label={t("Create five minute pairing QR")}
              icon={<IconQrCode />}
              disabled={busy}
              onClick={() => void pair()}
            />
          )
        }
      >
        <PushHealth push={health.push as Json | undefined} />
        {pushIdentity?.relayStatus === "approval_only" && (
          <Banner
            type="info"
            closeIcon={null}
            description={t(
              "Only approval alerts are available. Upgrade the Relay to enable more options."
            )}
          />
        )}
        {pushIdentity?.relayStatus === "unknown" && (
          <Banner
            type="warning"
            closeIcon={null}
            description={t(
              "Relay capabilities could not be verified. Core will still attempt approval alerts."
            )}
          />
        )}
        {pairingIssue ? (
          <Banner
            type={pushIdentity ? "info" : "warning"}
            fullMode={false}
            closeIcon={null}
            description={pairingIssue}
          />
        ) : (
          <p>
            {t(
              "Sign in to Thebe in the App, then scan the code to verify the server fingerprint."
            )}
          </p>
        )}
        {invitation && (
          <Modal
            visible
            footer={null}
            title={t("App pairing QR code")}
            width="min(460px,95vw)"
            onCancel={() => setInvitation(null)}
          >
            <div className="qr">
              <img src={invitation.image} alt={t("App pairing QR code")} />
              <p>
                {t("Expires")}: {when(invitation.expiresAt, language)}
              </p>
            </div>
          </Modal>
        )}
        {devices === null ? (
          <Banner
            type="warning"
            fullMode={false}
            closeIcon={null}
            description={t("Could not load push devices.")}
          />
        ) : devices.length === 0 ? (
          <Empty description={t("No devices paired for push notifications.")} />
        ) : (
          visibleDevices && (
            <>
              <div className="toolbar push-devices">
                <Typography.Text strong>
                  {t("Relay status")} · {devices.filter(isPairedForPush).length}{" "}
                  {t("active")}
                </Typography.Text>
                <Input
                  prefix={<IconSearch aria-hidden="true" />}
                  showClear
                  value={search}
                  placeholder={t("Search devices")}
                  onChange={setSearch}
                  aria-label={t("Search devices")}
                />
              </div>
              <List
                size="small"
                dataSource={visibleDevices}
                renderItem={renderDevice}
                emptyContent={<Empty description={t("No matching items")} />}
              />
            </>
          )
        )}
      </Card>
    </>
  );
}

function PushHealth({ push }: { push?: Json }) {
  const { t, language } = useAdminLocale();
  if (!push) return null;
  const storage = push.storage as Json | undefined;
  const quiet = push.quiet as Json | undefined;
  const warning =
    storage?.state === "write_error"
      ? t(
          "Unsaved notifications may be lost on restart. Check disk space and permissions. Core will retry."
        )
      : storage?.state === "read_error"
        ? t(
            "Core could not read the push queue. Preserve the data directory and check the last backup."
          )
        : storage?.state === "memory_only"
          ? t("Push storage is disabled. Restarting clears the queue.")
          : null;
  return (
    <>
      {warning && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            warning +
            " · " +
            t("Unsaved push changes") +
            " " +
            String(storage?.unsavedChanges ?? 0)
          }
        />
      )}
      {storage?.quarantined === true && (
        <Banner
          type="warning"
          closeIcon={null}
          description={t(
            "Core preserved a damaged queue separately. Check the backup before restoring."
          )}
        />
      )}
      {storage?.state === "saved" &&
        typeof storage.lastSavedAt === "string" && (
          <p>
            {t("Queue saved")} · {when(storage.lastSavedAt, language)}
          </p>
        )}
      {typeof push.quotaResetsAt === "string" && (
        <p>
          {t("Daily limit resets")} · {when(push.quotaResetsAt, language)}
        </p>
      )}
      {quiet && (
        <p>
          {t("Held during quiet hours")} · {String(quiet.held)} · {t("Evicted")}{" "}
          · {String(quiet.overflow)}
          {typeof quiet.releaseAt === "string" &&
            " · " + t("Release") + " " + when(quiet.releaseAt, language)}
          {typeof quiet.expiresBeforeRelease === "number" &&
            quiet.expiresBeforeRelease > 0 &&
            " · " +
              t("Expiring before release") +
              " " +
              quiet.expiresBeforeRelease}
        </p>
      )}
      {quiet?.storageError === true && (
        <Banner
          type="warning"
          closeIcon={null}
          description={t(
            "Pending quiet hours changes. Check disk space and permissions."
          )}
        />
      )}
    </>
  );
}

function deliveryText(
  result: ReturnType<typeof testPushResult> | "missing" | "unavailable",
  t: (value: string) => string
) {
  const messages = {
    limited: t("Test rate limit reached. Core will retry automatically."),
    missing: t("No retained record"),
    unavailable: t("Could not load delivery history."),
    queued: t("Queued. Device receipt is unconfirmed."),
    accepted: t(
      "APNs accepted the notification. Device receipt is unconfirmed."
    ),
    unknown: t("Result unknown. Check the device before retrying."),
    retry: t("Temporary failure. Core will retry."),
    failed: t("Delivery failed. Check the Relay configuration."),
    skipped: t("Skipped. Check the subscription and approval status."),
    paused: t("Relay maintenance. Core will retry automatically."),
    offline: t("Relay offline. Check the connection."),
    quiet: t("Waiting for quiet hours to end."),
    expiring: t("This notification will expire during quiet hours."),
    overflow: t("Removed because the quiet hours queue was full."),
    expired: t("Notification expired. Check the App for pending work."),
    quota: t("Daily limit reached. You can still handle approvals in the App."),
    exhausted: t("APNs temporarily refused delivery. Retries exhausted."),
    invalid: t("Device token expired. Register again in the App."),
    rejected: t("APNs rejected the request. Check the Relay configuration."),
  };
  return messages[result];
}

function DeliveryStep({
  step,
  historical,
}: {
  step?: NotificationDeliveryStep;
  historical?: boolean;
}) {
  const { t, language } = useAdminLocale();
  if (!step) return t("No retained record");
  const result = pushDeliveryResult(step);
  if (historical && step.nextAttemptAt) {
    const reasons: Record<string, string> = {
      retry: t("Temporary failure"),
      limited: t("Test rate limit reached"),
      paused: t("Relay maintenance"),
      offline: t("Relay offline"),
      unknown: t("Unknown"),
    };
    return (
      <>
        {when(step.at, language)} · {reasons[result] ?? deliveryText(result, t)}
      </>
    );
  }
  return (
    <>
      {when(step.at, language)} · {deliveryText(result, t)}
      {step.nextAttemptAt &&
        " · " + t("Next attempt") + " " + when(step.nextAttemptAt, language)}
    </>
  );
}

function DeliveryEvent({ row }: { row: NotificationDeliveryRecord }) {
  const { t } = useAdminLocale();
  const label = (
    <>
      {t(row.eventId.startsWith("device-test-") ? "Test push" : "Alert")} ·{" "}
      {row.eventId.slice(-8)} · <DeliveryStep step={row} />
    </>
  );
  if (
    !row.attempts?.length ||
    (row.attempts.length === 1 && row.attempts[0]?.status === row.status)
  )
    return <p>{label}</p>;
  return (
    <details>
      <summary>{label}</summary>
      {t("Attempts (latest 20)")}
      <ol>
        {row.attempts.map((step, index) => (
          <li key={index}>
            <DeliveryStep step={step} historical />
          </li>
        ))}
      </ol>
    </details>
  );
}

const PAGE_SIZE = 10;

function DeviceHistory({
  refresh,
  apiCall,
  target,
  device,
  testId,
}: {
  refresh: () => Promise<boolean>;
  apiCall: AdminApi;
  target: string;
  device: Device;
  testId?: string;
}) {
  const { t, language } = useAdminLocale();
  const [rows, setRows] = useState<NotificationDeliveryRecord[]>();
  const [offset, setOffset] = useState(0);
  const [next, setNext] = useState<number>();
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [exportState, setExportState] = useState<"idle" | "pending" | "failed">(
    "idle"
  );

  async function exportHistory() {
    if (exportState === "pending") return;
    setExportState("pending");
    try {
      const report = await apiCall(
        `/v1/push/devices/${pathName(device.registrationId)}/history-export`
      );
      downloadHistory(report, "push");
      setExportState("idle");
    } catch {
      setExportState("failed");
    }
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    const query = new URLSearchParams({
      transport: "app",
      targetId: target,
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    void apiCall("/v1/notifications/history?" + query)
      .then(({ items, nextOffset }) => {
        if (!active) return;
        if (!Array.isArray(items)) throw new Error();
        setRows(
          items.filter(
            (row) =>
              row?.targetId === target &&
              row.transport === "app" &&
              typeof row.eventId === "string"
          )
        );
        setNext(typeof nextOffset === "number" ? nextOffset : undefined);
        setUnavailable(false);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [apiCall, target, open, offset, device]);
  const { latestTest, latestAlert, lastFailure } = device.delivery ?? {};
  const check = device.revocationCheck;
  return (
    <div className="push-delivery">
      <div style={{ float: "inline-end" }}>
        <PageAction
          icon={<IconHistory />}
          onClick={() => setOpen(true)}
          label={t("Delivery history")}
        />
      </div>
      {device.revocation === "pending" && (
        <p>{t("Push stopped locally. Waiting for Relay confirmation.")}</p>
      )}
      {check && (
        <p>
          {t("Last revocation check")} · {when(check.lastAt, language)} ·{" "}
          {t("Next check")} · {when(check.nextAt, language)}
        </p>
      )}
      {testId ? (
        <TestResult
          key={testId}
          apiCall={apiCall}
          target={target}
          id={testId}
          latest={latestTest}
        />
      ) : (
        <p>
          {t("Latest test")} · <DeliveryStep step={latestTest} />
        </p>
      )}
      <p>
        {t("Latest alert")} · <DeliveryStep step={latestAlert} />
      </p>
      {lastFailure &&
        lastFailure.id !== latestAlert?.id &&
        lastFailure.id !== latestTest?.id && (
          <p>
            {t("Last failed delivery")} · {lastFailure.eventId.slice(-8)} ·{" "}
            <DeliveryStep step={lastFailure} />
          </p>
        )}
      <SideSheet
        visible={open}
        title={t("Delivery history")}
        onCancel={() => setOpen(false)}
        width="min(560px,100vw)"
      >
        <div className="push-delivery">
          {unavailable ? (
            <p>{t("Could not load delivery history.")}</p>
          ) : !rows ? (
            <p>{t("Loading")}</p>
          ) : rows.length === 0 ? (
            <p>{t("No retained records for this device.")}</p>
          ) : (
            rows.map((row) => <DeliveryEvent key={row.id} row={row} />)
          )}
          <div className="row-actions">
            {offset > 0 && (
              <PageAction
                label={t("Previous")}
                icon={<IconChevronLeft />}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              />
            )}
            {next !== undefined && (
              <PageAction
                label={t("Next")}
                icon={<IconChevronRight />}
                onClick={() => setOffset(next)}
              />
            )}
            <PageAction
              icon={<IconRefresh />}
              label={t("Refresh data")}
              onClick={() => void refresh()}
            />
            <PageAction
              label={t("Export JSON")}
              icon={<IconDownload />}
              loading={exportState === "pending"}
              disabled={exportState === "pending"}
              onClick={() => void exportHistory()}
            />
          </div>
          <Typography.Text type="tertiary">
            {t(
              "The export includes all retained deliveries for this device. It omits IDs, tokens and message content."
            )}
          </Typography.Text>
          {exportState === "failed" && (
            <p role="alert">
              {t("Could not export delivery history. Try again.")}
            </p>
          )}
        </div>
      </SideSheet>
      {([latestTest, latestAlert].some(
        (row) => row?.status === "accepted" || row?.status === "unknown"
      ) ||
        testId) && (
        <Typography.Text type="tertiary">
          {t(
            "Check notification permissions, connectivity and receipt on the device."
          )}
        </Typography.Text>
      )}
    </div>
  );
}

function TestResult({
  apiCall,
  id,
  target,
  latest,
}: {
  apiCall: AdminApi;
  id: string;
  target: string;
  latest?: NotificationDeliveryRecord;
}) {
  const { t, language } = useAdminLocale();
  const [result, setResult] =
    useState<Parameters<typeof deliveryText>[0]>("queued");
  const [next, setNext] = useState<string>();
  const [at, setAt] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let checks = 0;
    async function check() {
      try {
        const { items } = await apiCall(
          "/v1/notifications/history?" +
            new URLSearchParams({
              transport: "app",
              eventId: id,
              targetId: target,
            })
        );
        if (cancelled) return;
        const record = Array.isArray(items)
          ? items.find(
              (row) =>
                row?.transport === "app" &&
                row.eventId === id &&
                row.targetId === target
            )
          : undefined;
        const status = testPushResult([record], id);
        setResult(!record && checks >= 4 ? "missing" : status);
        setAt(record?.at);
        setNext(
          typeof record?.nextAttemptAt === "string"
            ? record.nextAttemptAt
            : undefined
        );
        if (
          ++checks < 5 &&
          ["queued", "retry", "unknown", "offline"].includes(status)
        )
          timer = window.setTimeout(check, 1000 * checks);
      } catch {
        if (!cancelled) {
          setResult("unavailable");
          setAt(undefined);
          setNext(undefined);
        }
      }
    }
    void check();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiCall, id, target, refresh, latest]);
  return (
    <p role="status">
      {t("Latest test")} · {at && when(at, language) + " · "}
      {deliveryText(result, t)}
      {next && " · " + t("Next attempt") + " " + when(next, language)}
      {(next ||
        ["queued", "unknown", "unavailable", "missing"].includes(result)) && (
        <Button
          icon={<IconRefresh />}
          aria-label={t("Refresh data")}
          title={t("Refresh data")}
          size="small"
          theme="borderless"
          onClick={() => setRefresh((value) => value + 1)}
        />
      )}
    </p>
  );
}
