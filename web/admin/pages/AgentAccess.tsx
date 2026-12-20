import { useEffect, useState } from "react";
import { Button, Card, Input, Modal } from "@douyinfe/semi-ui-19";
import qrcode from "../../vendor/qrcode-generator/qrcode.mjs";
import { useAdminLocale } from "../shared/locale.tsx";
import { apiOrigin, errorMessage } from "../shared/api.ts";
import type { AdminApi } from "../shared/types.ts";

type Device = { name: string; createdAt: string };
type Access = { accountSet: boolean; owner: boolean; devices: Device[] };

export function AgentAccess({ apiCall }: { apiCall: AdminApi }) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const [state, setState] = useState<Access>();
  const [form, setForm] = useState(false);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [image, setImage] = useState("");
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
            if (image && info.pairing === false) setImage("");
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
  }, [apiCall, image, zh]);

  useEffect(() => {
    if (!image) return;
    const timer = window.setTimeout(() => setImage(""), 120000);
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
      setImage(qr.createDataURL(5));
    });
  const cancel = () =>
    run(async () => {
      await apiCall("/v1/access/cancel", "POST", {});
      setImage("");
    });
  const save = () =>
    run(async () => {
      await apiCall("/v1/access/account", "POST", {
        username: user,
        password: pass,
      });
      setForm(false);
      setPass("");
      setImage("");
      setMessage(
        zh
          ? "账号已保存，下次可用账号密码登录。"
          : "Account saved. Use it next time you sign in."
      );
    });
  if (!state) return message ? <p role="status">{message}</p> : null;
  return (
    <Card className="agent-access">
      <div className="agent-access-row">
        <strong>{zh ? "连接手机" : "Connect phone"}</strong>
        <Button
          theme="solid"
          disabled={busy || local}
          onClick={() => void connect()}
        >
          {image
            ? zh
              ? "重新生成"
              : "New code"
            : zh
              ? "显示配对二维码"
              : "Show pairing QR"}
        </Button>
        {state.owner && (
          <Button
            disabled={busy}
            onClick={() => {
              setForm(!form);
              setPass("");
              setMessage("");
            }}
          >
            {form
              ? t("Cancel")
              : state.accountSet
                ? zh
                  ? "重设网页账号"
                  : "Reset Web account"
                : zh
                  ? "设置网页账号"
                  : "Set up Web account"}
          </Button>
        )}
      </div>
      <p>
        {local
          ? zh
            ? "请用手机能访问的服务器地址打开此页。"
            : "Open this page at an address reachable from your phone."
          : zh
            ? "手机打开「设置 → 助手 → Thebe Agent → 连接设置 → 扫码配对」。"
            : "On your phone open Settings → Assistant → Thebe Agent → Connection settings → Scan to pair."}
      </p>
      {form && (
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            {zh ? "账号" : "Username"}
            <Input
              autoComplete="username"
              value={user}
              onChange={setUser}
              maxLength={64}
              required
            />
          </label>
          <label>
            {zh ? "密码（至少 15 个字符）" : "Password (15 characters minimum)"}
            <Input
              mode="password"
              autoComplete="new-password"
              value={pass}
              onChange={setPass}
              maxLength={512}
              required
            />
          </label>
          <div className="form-actions">
            <Button
              htmlType="submit"
              type="primary"
              theme="solid"
              disabled={busy || !user.trim() || Array.from(pass).length < 15}
            >
              {zh ? "保存账号" : "Save account"}
            </Button>
            {state.accountSet && (
              <span>
                {zh
                  ? "保存后其他网页登录会话将失效。"
                  : "Saving ends existing password sessions."}
              </span>
            )}
          </div>
        </form>
      )}
      {image && (
        <div className="agent-code">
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
            <Button disabled={busy} onClick={() => void cancel()}>
              {zh ? "取消配对" : "Cancel pairing"}
            </Button>
          </div>
        </div>
      )}
      {state.devices.map((device) => (
        <div className="agent-access-row" key={device.name}>
          <span>
            {device.name} ·{" "}
            {new Date(device.createdAt).toLocaleString(language)}
          </span>
          <Button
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
      {message && <p role="status">{message}</p>}
    </Card>
  );
}
