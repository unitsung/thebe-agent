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
  PushIdentity,
} from "../../shared/types.ts";
import { expiryDelay, pathName, when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

export function Push({
  devices,
  pushIdentity,
  apiCall,
  action,
  busy,
}: {
  devices: Device[] | null;
  pushIdentity: PushIdentity | null;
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
      </List.Item>
    );
  }

  return (
    <>
      <Card title={t("Pair for push notifications")}>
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

function TestResult({
  apiCall,
  id,
  device,
}: {
  apiCall: AdminApi;
  id: string;
  device: string;
}) {
  const { t } = useAdminLocale();
  const [result, setResult] =
    useState<ReturnType<typeof testPushResult>>("queued");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let checks = 0;
    async function check() {
      try {
        const { items } = await apiCall("/v1/notifications/history");
        if (cancelled) return;
        const status = testPushResult(items, id);
        setResult(status);
        if (++checks < 5 && ["queued", "retry", "unknown"].includes(status))
          timer = window.setTimeout(check, 1_000 * checks);
      } catch {
        if (!cancelled) setResult("unknown");
      }
    }
    void check();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiCall, id, refresh]);
  const messages = {
    queued: t("Test push queued. Device receipt is unconfirmed."),
    accepted: t("APNs accepted the test. Device receipt is unconfirmed."),
    unknown: t("Test push result unknown. Check the device."),
    retry: t("Test push waiting for retry."),
    failed: t("Test push failed."),
    skipped: t("Test push skipped."),
  };
  return (
    <p role="status">
      {t("Test push")} · {device.slice(-6)} · {messages[result]}
      {["queued", "unknown", "retry"].includes(result) && (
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
