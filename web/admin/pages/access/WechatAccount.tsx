import { useEffect, useRef, useState } from "react";
import { Button, Input, Select } from "@douyinfe/semi-ui-19";
import { IconQrCode, IconRefresh } from "@douyinfe/semi-icons";
import { wechatLoginPath } from "./notification-actions.ts";
import { when } from "../../shared/types.ts";
import type {
  ImChannelView,
  ImLoginView,
} from "../../../../src/agent/communication/im/types.ts";
import qrcode from "../../../vendor/qrcode-generator/qrcode.mjs";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";

const logins = "/v1/im/logins";

export function WechatAccount({
  api,
  value,
  onChange,
}: {
  api: AdminApi;
  value?: string;
  onChange(id: string): void;
}) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const [revision, refresh] = useState(0);
  const [state, display] = useState<ImLoginView["state"]>();
  const [accounts, setAccounts] = useState<ImChannelView[]>([]);
  const [image, setImage] = useState("");
  const [pin, setPin] = useState("");
  const [needPin, setNeedPin] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const session = useRef<{
    path?: string;
    timer?: number;
    expiry?: number;
    working?: boolean;
  } | null>(null);
  const selected = accounts.find((account) => account.id === value);

  useEffect(() => {
    let active = true;
    void api("/v1/im/channels")
      .then(({ channels }) => {
        if (active) {
          setFailed(false);
          setAccounts(
            (channels as ImChannelView[]).filter(
              (c) => c.platform === "wechat" && c.enabled
            )
          );
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, value, revision]);

  function cancel() {
    const current = session.current;
    session.current = null;
    window.clearTimeout(current?.timer);
    window.clearTimeout(current?.expiry);
    if (current?.path) void api(current.path, "DELETE").catch(() => {});
  }
  useEffect(() => cancel, [api]);

  function reset() {
    cancel();
    setPending(false);
    setImage("");
    setNeedPin(false);
    setPin("");
    display(undefined);
  }

  async function login(code?: string) {
    const current: NonNullable<typeof session.current> = session.current ?? {};
    if (current.working || (code && !current.path)) return;
    current.working = true;
    session.current = current;
    setPending(true);
    setFailed(false);
    setNeedPin(false);
    setPin("");
    try {
      if (!current.path) {
        onChange("");
        const result = await api(logins, "POST", {
          platform: "wechat",
          label: "WeChat ClawBot",
        });
        const challenge = result.login as ImLoginView;
        if (challenge?.platform !== "wechat" || challenge.kind !== "qr")
          throw new Error();
        current.path = wechatLoginPath(challenge.id);
        if (session.current !== current) {
          await api(current.path, "DELETE");
          return;
        }
        if (!challenge.content) throw new Error("Missing QR");
        const remaining = Date.parse(challenge.expiresAt) - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) throw new Error();
        current.expiry = window.setTimeout(() => {
          if (session.current === current) {
            reset();
            display("expired");
          }
        }, remaining);
        const qr = qrcode(0, "M");
        qr.addData(challenge.content);
        qr.make();
        setImage(qr.createDataURL(5));
      } else if (code) {
        await api(current.path + "/code", "POST", { code });
      }
      if (session.current !== current) return;
      const result = await api(current.path);
      if (session.current !== current) return;
      const status = result.login as ImLoginView;
      if (
        status?.platform !== "wechat" ||
        wechatLoginPath(status.id) !== current.path
      )
        throw new Error();
      display(status.state);
      if (status.state === "confirmed" && status.accountId) {
        window.clearTimeout(current.expiry);
        session.current = null;
        reset();
        onChange(status.accountId);
      } else if (status.state === "need_verifycode") {
        setNeedPin(true);
      } else if (status.state === "pending" || status.state === "scanned") {
        current.timer = window.setTimeout(
          () => void login(),
          Math.max(1000, status.retryAfterMs ?? 2000)
        );
      } else throw new Error("Login ended");
    } catch {
      if (session.current !== current) return;
      reset();
      setFailed(true);
    } finally {
      current.working = false;
    }
  }

  return (
    <div className="field-wide">
      <div className="row-actions">
        <Select
          style={{ flex: "1 1 126px", minWidth: 0 }}
          filter
          searchPosition="dropdown"
          searchPlaceholder={t("Search channels")}
          aria-label={t("WeChat channel ID")}
          placeholder={t("WeChat channel ID")}
          value={value || undefined}
          disabled={pending}
          optionList={accounts.map((c) => ({
            value: c.id,
            label: c.label + " · " + c.id,
          }))}
          onChange={(id) => onChange(String(id))}
        />
        <Button
          htmlType="button"
          theme="borderless"
          icon={<IconRefresh />}
          aria-label={t("Refresh data")}
          title={t("Refresh data")}
          disabled={pending}
          onClick={() => refresh((v) => v + 1)}
        />
        {pending ? (
          <Button htmlType="button" onClick={reset}>
            {t("Cancel")}
          </Button>
        ) : (
          <Button
            htmlType="button"
            theme="borderless"
            icon={<IconQrCode />}
            aria-label={t("Scan with WeChat")}
            title={t("Scan with WeChat")}
            onClick={() => void login()}
          />
        )}
      </div>
      {selected && (
        <p>
          {zh ? "账号状态" : "Account status"} · {selected.health?.state} ·{" "}
          {zh ? "最近收到消息" : "Last inbound"} ·{" "}
          {when(selected.lastInboundAt, language)}
        </p>
      )}
      {state === "scanned" && (
        <p role="status">
          {zh ? "已扫码，请在微信中确认。" : "Scanned. Confirm in WeChat."}
        </p>
      )}
      {state === "expired" && (
        <p role="alert">
          {zh
            ? "二维码已过期，请重新获取。"
            : "QR code expired. Start a new login."}
        </p>
      )}
      {image && !needPin && (
        <div className="qr">
          <img src={image} alt={t("Scan with WeChat")} />
        </div>
      )}
      {needPin && (
        <div className="row-actions">
          <Input
            type="password"
            autoComplete="off"
            aria-label={t("PIN shown in WeChat")}
            placeholder={t("PIN shown in WeChat")}
            value={pin}
            onChange={setPin}
          />
          <Button
            htmlType="button"
            disabled={!pin.trim()}
            onClick={() => void login(pin.trim())}
          >
            {t("Verify")}
          </Button>
        </div>
      )}
      {failed && (
        <p role="alert">{t("Could not connect to WeChat. Try again.")}</p>
      )}
      <p>
        {t(
          "Send ClawBot a text in WeChat before testing. Only the account that scanned the code receives notifications."
        )}
      </p>
    </div>
  );
}
