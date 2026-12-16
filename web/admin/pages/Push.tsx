import { useEffect, useMemo, useState } from "react";
import { Button, Card, Input, Modal, Table, Tag } from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import qrcode from "../../vendor/qrcode-generator/qrcode.mjs";
import type {
  AdminAction,
  AdminApi,
  Device,
  PushIdentity,
} from "../shared/types.ts";
import { expiryDelay, pathName, when } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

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

  async function pair() {
    await action(
      async () => {
        const invite = await apiCall("/v1/push/invitations", "POST", {});
        if (
          typeof invite.url !== "string" ||
          typeof invite.expiresAt !== "string"
        ) {
          throw new Error(t("Core did not return a pairing invitation"));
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

  const columns = [
    {
      title: t("Device"),
      dataIndex: "alias",
      render: (_value: unknown, device: Device) => (
        <>
          <span className="row-primary">{device.alias || device.platform}</span>
          <span className="row-secondary">
            {device.registrationId} ·{" "}
            {device.categories.join(", ") || t("No categories")}
          </span>
        </>
      ),
    },
    {
      title: t("Relay status"),
      dataIndex: "relayDeviceId",
      render: (_value: unknown, device: Device) => {
        const status = device.revocation
          ? `${t("Revocation")}: ${t(device.revocation)}`
          : device.relayDeviceId
            ? t("Registered with Relay")
            : t("Registration pending");
        return (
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
        );
      },
    },
    {
      title: t("Actions"),
      dataIndex: "registrationId",
      width: 220,
      render: (_value: unknown, device: Device) => (
        <div className="row-actions">
          <Button
            size="small"
            theme="light"
            type="primary"
            disabled={
              !canTest ||
              !device.relayDeviceId ||
              Boolean(device.revocation) ||
              busy
            }
            onClick={() =>
              void action(
                () =>
                  apiCall(
                    `/v1/push/devices/${pathName(device.registrationId)}/test`,
                    "POST",
                    {}
                  ),
                t("Test push queued by Core; device receipt is not confirmed.")
              )
            }
          >
            {t("Test push")}
          </Button>
          <Button
            size="small"
            theme="borderless"
            type="danger"
            disabled={Boolean(device.revocation) || busy}
            onClick={() =>
              Modal.confirm({
                title: t("Revoke this device pairing?"),
                content: device.alias || device.platform,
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
      ),
    },
  ];

  return (
    <>
      <Card className="admin-card pairing-card" title={t("Pair an App device")}>
        <p className="card-description">
          {t(
            "Open this page over HTTPS and keep the App authenticated to Core while scanning. The App confirms the server fingerprint."
          )}
        </p>
        <div className="pairing-toolbar">
          <Button
            type="primary"
            theme="solid"

            disabled={busy || !canPair || !secureOrigin}
            onClick={() => void pair()}
          >
            {t("Create five minute pairing QR")}
          </Button>
          {!pushIdentity ? (
            <span className="help">
              {t("Push capabilities could not be loaded.")}
            </span>
          ) : !canPair ? (
            <span className="help">
              {t("Pairing invitations are unavailable on this Core.")}
            </span>
          ) : (
            !secureOrigin && (
              <span className="help">
                {t(
                  "Use the HTTPS Core address to create a pairing invitation."
                )}
              </span>
            )
          )}
        </div>
        {invitation && (
          <div className="qr">
            <img src={invitation.image} alt={t("App pairing QR code")} />
            <p>
              {t("Expires")}: {when(invitation.expiresAt, language)}
            </p>
          </div>
        )}
      </Card>
      {devices === null && <p className="empty">{t("Unavailable")}</p>}
      {devices && visibleDevices && (
        <>
          <div className="toolbar">
            <div>
              <p>{t("Review paired devices and test Core push delivery.")}</p>
              {pushIdentity && !canTest && (
                <p className="help">
                  {t("Test push is unavailable on this Core.")}
                </p>
              )}
              <span className="toolbar-count">
                {t("Total")}: {visibleDevices.length} ·{" "}
                {devices.filter((device) => !device.revocation).length}{" "}
                {t("active")}
              </span>
            </div>
            <Input
              prefix={<IconSearch aria-hidden="true" />}
              showClear
              value={search}
              placeholder={t("Search devices")}
              onChange={setSearch}
              aria-label={t("Search devices")}
            />
          </div>
          <div className="table-wrap">
            <Table
              rowKey="registrationId"
              columns={columns}
              dataSource={visibleDevices}

              pagination={{ pageSize: 10 }}
              empty={
                <p className="empty">
                  {devices.length
                    ? t("No matching items")
                    : t("No paired devices.")}
                </p>
              }
            />
          </div>
        </>
      )}
    </>
  );
}
