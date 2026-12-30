import { useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  List,
  Tag,
  Typography,
  Tooltip,
} from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import { isPairedForPush, testPushResult } from "../../shared/status.ts";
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

export function Push({
  devices,
  pushIdentity,
  health,
  apiCall,
  action,
  busy,
}: {
  devices: Device[] | null;
  pushIdentity: PushIdentity | null;
  health: Json;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [search, setSearch] = useState("");
  const [test, setTest] = useState<{ id: string; device: string } | null>(null);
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
        ? t("Push stopped locally. Waiting for Relay confirmation.")
        : device.revocation
          ? `${t("Revocation")}: ${t(device.revocation)}`
          : device.relayDeviceId
            ? t("Registered with Relay")
            : t("Registration pending");
    return (
      <List.Item key={device.registrationId} className="paired-device">
        <Tooltip
          content={
            <>
              {device.registrationId}
              <br />
              {device.categories.join(", ") || t("No categories")}
            </>
          }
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
              size="small"
              theme="light"
              type="primary"
              disabled={!isPairedForPush(device) || busy}
              onClick={() =>
                void action(
                  async () => {
                    const { id } = await apiCall(path + "/test", "POST", {});
                    if (typeof id === "string")
                      setTest({ id, device: device.registrationId });
                  },
                  "",
                  false
                )
              }
            >
              {t("Test push")}
            </Button>
          )}
          <Button
            size="small"
            theme="borderless"
            type="danger"
            disabled={Boolean(device.revocation) || busy}
            onClick={() =>
              Modal.confirm({
                title: t("Stop push notifications for this device?"),
                content: [
                  device.alias || device.platform,
                  device.registrationId,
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
          >
            {t("Revoke")}
          </Button>
        </div>
        {device.relayDeviceId && (
          <DeviceHistory apiCall={apiCall} target={device.relayDeviceId} />
        )}
      </List.Item>
    );
  }

  return (
    <>
      <Card title={t("Pair for push notifications")}>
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
        {test && (
          <TestResult
            key={test.id}
            apiCall={apiCall}
            id={test.id}
            device={test.device}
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
          <>
            <p>
              {t(
                "Sign in to Thebe in the App, then scan the code to verify the server fingerprint."
              )}
            </p>
            <Button theme="solid" disabled={busy} onClick={() => void pair()}>
              {t("Create five minute pairing QR")}
            </Button>
          </>
        )}
        {invitation && (
          <div className="qr">
            <img src={invitation.image} alt={t("App pairing QR code")} />
            <p>
              {t("Expires")}: {when(invitation.expiresAt, language)}
            </p>
          </div>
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
  result: ReturnType<typeof testPushResult>,
  t: (value: string) => string
) {
  const messages = {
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

function DeviceHistory({
  apiCall,
  target,
}: {
  apiCall: AdminApi;
  target: string;
}) {
  const { t, language } = useAdminLocale();
  const [rows, setRows] = useState<Json[]>();
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const query = new URLSearchParams({
      transport: "app",
      targetId: target,
      limit: "100",
    });
    void apiCall("/v1/notifications/history?" + query)
      .then(({ items }) => {
        if (!active) return;
        setRows(
          Array.isArray(items)
            ? items.filter(
                (row) =>
                  row?.targetId === target &&
                  row.transport === "app" &&
                  typeof row.eventId === "string"
              )
            : []
        );
        setUnavailable(false);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [apiCall, target, open, reload]);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("Delivery history")}</summary>
      {unavailable ? (
        <p>{t("Could not load delivery history.")}</p>
      ) : !rows ? (
        <p>{t("Loading")}</p>
      ) : rows.length === 0 ? (
        <p>{t("No retained records for this device.")}</p>
      ) : (
        rows.slice(0, 10).map((row) => (
          <p key={String(row.id)}>
            {t(
              String(row.eventId).startsWith("device-test-")
                ? "Test push"
                : "Alert"
            )}{" "}
            · {when(String(row.at), language)} ·{" "}
            {deliveryText(testPushResult([row], String(row.eventId)), t)}
            {typeof row.nextAttemptAt === "string" &&
              " · " +
                t("Next attempt") +
                " " +
                when(row.nextAttemptAt, language)}
          </p>
        ))
      )}
      <Button size="small" onClick={() => setReload((value) => value + 1)}>
        {t("Refresh data")}
      </Button>
    </details>
  );
}

function TestResult({
  apiCall,
  id,
  device,
}: {
  apiCall: AdminApi;
  id: string;
  device: string;
}) {
  const { t, language } = useAdminLocale();
  const [result, setResult] =
    useState<ReturnType<typeof testPushResult>>("queued");
  const [next, setNext] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let checks = 0;
    async function check() {
      try {
        const { items } = await apiCall(
          "/v1/notifications/history?transport=app&eventId=" +
            encodeURIComponent(id)
        );
        if (cancelled) return;
        const record = Array.isArray(items)
          ? items.find((row) => row?.transport === "app" && row.eventId === id)
          : undefined;
        const status = testPushResult(items, id);
        setResult(!record && checks >= 4 ? "unknown" : status);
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
          setResult("unknown");
          setNext(undefined);
        }
      }
    }
    void check();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiCall, id, refresh]);
  return (
    <p role="status">
      {t("Test push")} · {device.slice(-6)} · {deliveryText(result, t)}
      {next && " · " + t("Next attempt") + " " + when(next, language)}
      {(next || result === "queued" || result === "unknown") && (
        <Button
          size="small"
          theme="borderless"
          onClick={() => setRefresh((value) => value + 1)}
        >
          {t("Refresh data")}
        </Button>
      )}
    </p>
  );
}
