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
import { isPairedForPush } from "../../shared/status.ts";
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
    const status = device.revocation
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
          {canTest && (
            <Button
              size="small"
              theme="light"
              type="primary"
              disabled={!isPairedForPush(device) || busy}
              onClick={() =>
                void action(
                  () =>
                    apiCall(
                      `/v1/push/devices/${pathName(device.registrationId)}/test`,
                      "POST",
                      {}
                    ),
                  t("Test push queued. Device receipt is unconfirmed.")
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
                title: t("Revoke this device pairing?"),
                content: [
                  device.alias || device.platform,
                  device.registrationId,
                ].join(" · "),
                okText: t("Revoke"),
                cancelText: t("Cancel"),
                okType: "danger",
                onOk: () =>
                  action(
                    () =>
                      apiCall(
                        `/v1/push/devices/${pathName(device.registrationId)}`,
                        "DELETE"
                      ),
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
