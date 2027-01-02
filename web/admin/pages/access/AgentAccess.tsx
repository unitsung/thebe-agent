import { PageAction } from "../../shell/PageActions.tsx";
import { newPasswordError, requiredField } from "../../shared/validation.ts";
import { useEffect, useState } from "react";
import {
  IconLock,
  IconQrCode,
  IconRefresh,
  IconSave,
  IconDelete,
} from "@douyinfe/semi-icons";
import {
  Button,
  Card,
  Form,
  Modal,
  Space,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import qrcode from "../../../vendor/qrcode-generator/qrcode.mjs";
import { useAdminLocale } from "../../shared/locale.tsx";
import { apiOrigin, errorMessage } from "../../shared/api.ts";
import type { AdminApi } from "../../shared/types.ts";
import { formatDateTime } from "../../shared/format.ts";

type Device = { name: string; createdAt: string };
type Access = { accountSet: boolean; owner: boolean; devices: Device[] };
type Dialog = { kind: "account" } | { kind: "pairing"; image: string };

export function AgentAccess({
  apiCall,
  manageAccount,
  onPasswordChanged,
  updatedAt,
}: {
  apiCall: AdminApi;
  manageAccount: boolean;
  onPasswordChanged?: () => void;
  updatedAt: Date | null;
}) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const [state, setState] = useState<Access>();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const image = dialog?.kind === "pairing" ? dialog.image : "";
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const local = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(
    location.hostname
  );

  useEffect(() => {
    let active = true;
    const refresh = () =>
      void apiCall("/v1/access")
        .then((info) => {
          if (active && Array.isArray(info.devices)) {
            setState(info as Access);
            if (image && info.pairing === false) setDialog(null);
          }
        })
        .catch(() => {
          if (active)
            setMessage(
              zh ? "无法读取配对设备。" : "Could not load paired devices."
            );
        });
    refresh();
    const timer = image ? window.setInterval(refresh, 4000) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [apiCall, image, zh, updatedAt]);

  useEffect(() => {
    if (!image) return;
    const timer = window.setTimeout(() => setDialog(null), 120000);
    return () => window.clearTimeout(timer);
  }, [image]);

  async function run(change: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await change();
      setState((await apiCall("/v1/access")) as Access);
    } catch (error) {
      setMessage(t(errorMessage(error)));
    } finally {
      setBusy(false);
    }
  }
  const connect = () =>
    run(async () => {
      const result = await apiCall("/v1/access/invite", "POST", {});
      const qr = qrcode(0, "M");
      qr.addData(
        JSON.stringify({
          kind: "thebe-agent-v1",
          url: apiOrigin(),
          code: result.code,
        })
      );
      qr.make();
      setDialog({ kind: "pairing", image: qr.createDataURL(5) });
    });
  const cancel = () =>
    run(async () => {
      await apiCall("/v1/access/cancel", "POST", {});
      setDialog(null);
    });
  type Account = {
    username?: string;
    password: string;
    current?: string;
    confirmation: string;
  };
  const changing = !!onPasswordChanged && !state?.owner;
  const save = async (values: Account) => {
    if (values.password !== values.confirmation) {
      setMessage(t("Passwords do not match"));
      return;
    }
    if (changing && onPasswordChanged) {
      if (busy) return;
      setBusy(true);
      setMessage("");
      try {
        await apiCall("/v1/access/password", "POST", {
          password: values.current,
          newPassword: values.password,
        });
        onPasswordChanged();
      } catch (error) {
        setMessage(t(errorMessage(error)));
      } finally {
        setBusy(false);
      }
      return;
    }
    return run(async () => {
      await apiCall("/v1/access/account", "POST", {
        username: values.username,
        password: values.password,
      });
      setDialog(null);
      setMessage(
        zh
          ? "账号已保存，下次可用账号密码登录。"
          : "Account saved. Use it next time you sign in."
      );
    });
  };
  if (!state) return message ? <p role="status">{message}</p> : null;
  const accountTitle = changing
    ? t("Change password")
    : state.accountSet
      ? zh
        ? "重设网页账号"
        : "Reset Web account"
      : zh
        ? "设置网页账号"
        : "Set up Web account";
  const pairingTitle = zh ? "显示配对二维码" : "Show pairing QR";
  const closeAccount = () => {
    if (busy) return;
    setDialog(null);
    setMessage("");
  };
  const status = message && <p role="status">{message}</p>;
  return (
    <Card
      title={
        onPasswordChanged
          ? t("Web account")
          : zh
            ? "手机连接 Thebe Agent"
            : "Connect your phone to Thebe Agent"
      }
      headerExtraContent={
        <Space spacing={4}>
          {!onPasswordChanged && (
            <PageAction
              label={pairingTitle}
              icon={<IconQrCode />}
              disabled={busy || local || !!dialog}
              onClick={() => void connect()}
            />
          )}
          {(onPasswordChanged || (manageAccount && state.owner)) && (
            <Button
              theme="borderless"
              icon={<IconLock />}
              disabled={busy || !!dialog}
              onClick={() => {
                setDialog({ kind: "account" });
                setMessage("");
              }}
            >
              {accountTitle}
            </Button>
          )}
        </Space>
      }
    >
      <div className="agent-access-row">
        {onPasswordChanged ? (
          <Typography.Text type="secondary">
            {changing
              ? t("Changing your password signs out all Web sessions.")
              : t("Access key")}
          </Typography.Text>
        ) : (
          <strong>
            {zh
              ? `已授权手机 · ${state.devices.length}`
              : `Authorized phones · ${state.devices.length}`}
          </strong>
        )}
      </div>
      {!onPasswordChanged && local && (
        <p>
          {zh
            ? "请用手机能访问的服务器地址打开此页。"
            : "Open this page at an address reachable from your phone."}
        </p>
      )}
      <Modal
        centered
        visible={dialog?.kind === "account"}
        maskClosable={false}
        width="min(480px, 96vw)"
        title={accountTitle}
        onCancel={closeAccount}
        footer={
          <Space>
            <Button disabled={busy} type="tertiary" onClick={closeAccount}>
              {t("Cancel")}
            </Button>
            <Button
              icon={<IconSave />}
              form="web-account"
              htmlType="submit"
              theme="solid"
              disabled={busy}
              loading={busy}
            >
              {changing
                ? t("Change password")
                : zh
                  ? "保存账号"
                  : "Save account"}
            </Button>
          </Space>
        }
      >
        {dialog?.kind === "account" && (
          <Form<Account>
            id="web-account"
            disabled={busy}
            trigger="blur"
            onSubmit={save}
          >
            {changing ? (
              <Form.Input
                field="current"
                label={t("Current password")}
                mode="password"
                autoComplete="current-password"
                maxLength={512}
                rules={requiredField(t)}
              />
            ) : (
              <Form.Input
                field="username"
                label={t("Username")}
                autoComplete="username"
                maxLength={64}
                rules={requiredField(t)}
              />
            )}
            <Form.Input
              field="password"
              label={t("New password")}
              autoComplete="new-password"
              mode="password"
              maxLength={512}
              validate={(v, all) => t(newPasswordError(v, all.current))}
            />
            <Form.Input
              field="confirmation"
              label={t("Confirm password")}
              mode="password"
              autoComplete="new-password"
              maxLength={512}
              validate={(v, all) =>
                !v
                  ? t("Required field")
                  : v !== all.password
                    ? t("Passwords do not match")
                    : ""
              }
            />
            {changing ? (
              <Typography.Text type="warning">
                {t("Changing your password signs out all Web sessions.")}
              </Typography.Text>
            ) : (
              state.accountSet && (
                <Typography.Text type="warning">
                  {zh
                    ? "保存后其他网页登录会话将失效。"
                    : "Saving ends existing password sessions."}
                </Typography.Text>
              )
            )}
            {status}
          </Form>
        )}
      </Modal>
      <Modal
        centered
        visible={!!image}
        width="min(620px, 96vw)"
        title={zh ? "手机配对" : "Pair your phone"}
        onCancel={() => void cancel()}
        footer={
          <Space>
            <Button
              disabled={busy}
              type="tertiary"
              onClick={() => void cancel()}
            >
              {zh ? "取消配对" : "Cancel pairing"}
            </Button>
            <Button
              icon={<IconRefresh />}
              disabled={busy}
              theme="solid"
              onClick={() => void connect()}
            >
              {zh ? "重新生成" : "New code"}
            </Button>
          </Space>
        }
      >
        {image && (
          <div className="agent-code">
            <p>
              {zh
                ? "手机打开「设置 → 助手 → Thebe Agent → 连接设置 → 扫码配对」。"
                : "On your phone open Settings → Assistant → Thebe Agent → Connection settings → Scan to pair."}
            </p>
            <img
              src={image}
              alt={zh ? "一次性手机配对二维码" : "Single-use phone QR code"}
            />
            <div>
              <strong>{apiOrigin()}</strong>
              <p>
                {zh
                  ? "仅限本人的手机。扫码后将获得此 Agent 的完整访问权限。二维码两分钟内有效，仅能使用一次。"
                  : "Only scan with your own phone. Pairing grants full Agent access. This code works once for two minutes."}
              </p>
              {status}
            </div>
          </div>
        )}
      </Modal>
      {!onPasswordChanged &&
        state.devices.map((device) => (
          <div className="agent-access-row" key={device.name}>
            <div>
              <Tooltip content={device.name}>
                <Typography.Text strong>
                  {/^phone-[0-9a-f]{12,}$/i.test(device.name)
                    ? (zh ? "手机" : "Phone") + " · " + device.name.slice(-6)
                    : device.name}
                </Typography.Text>
              </Tooltip>
              <br />
              <Typography.Text size="small" type="secondary">
                {formatDateTime(device.createdAt)}
              </Typography.Text>
            </div>
            <Button
              icon={<IconDelete />}
              type="danger"
              theme="borderless"
              disabled={busy}
              onClick={() =>
                Modal.confirm({
                  title: zh ? "撤销这台手机的访问权限？" : "Revoke this phone?",
                  content: device.name,
                  onOk: () =>
                    run(async () => {
                      await apiCall("/v1/access/revoke", "POST", {
                        name: device.name,
                      });
                    }),
                })
              }
            >
              {zh ? "撤销访问" : "Revoke"}
            </Button>
          </div>
        ))}
      {!dialog && status}
    </Card>
  );
}
