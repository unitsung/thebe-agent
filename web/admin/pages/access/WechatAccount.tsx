import { useEffect, useRef, useState } from "react";
import { Button, Input, Select } from "@douyinfe/semi-ui-19";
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
  const { t } = useAdminLocale();
  const [accounts, setAccounts] = useState<ImChannelView[]>([]);
  const [image, setImage] = useState("");
  const [pin, setPin] = useState("");
  const [needPin, setNeedPin] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const session = useRef<{ path?: string; timer?: number } | null>(null);

  useEffect(() => {
    let active = true;
    void api("/v1/im/channels")
      .then(({ channels }) => {
        if (active)
          setAccounts(
            (channels as ImChannelView[]).filter(
              (c) => c.platform === "wechat" && c.enabled
            )
          );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, value]);

  function cancel() {
    const current = session.current;
    session.current = null;
    window.clearTimeout(current?.timer);
    if (current?.path) void api(current.path, "DELETE").catch(() => {});
  }
  useEffect(() => cancel, [api]);

  function reset() {
    cancel();
    setPending(false);
    setImage("");
    setNeedPin(false);
    setPin("");
  }

  async function login(code?: string) {
    const current: NonNullable<typeof session.current> = session.current ?? {};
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
        current.path = logins + "/" + encodeURIComponent(challenge.id);
        if (session.current !== current) {
          await api(current.path, "DELETE");
          return;
        }
        if (!challenge.content) throw new Error("Missing QR");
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
      if (status.state === "confirmed" && status.accountId) {
        session.current = null;
        reset();
        onChange(status.accountId);
      } else if (status.state === "need_verifycode") {
        setNeedPin(true);
      } else if (status.state === "pending" || status.state === "scanned") {
        current.timer = window.setTimeout(
          () => void login(),
          status.retryAfterMs ?? 2000
        );
      } else throw new Error("Login ended");
    } catch {
      if (session.current !== current) return;
      reset();
      setFailed(true);
    }
  }

  return (
    <div className="field-wide">
      <div className="row-actions">
        <Select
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
          onClick={() => (pending ? reset() : void login())}
        >
          {t(pending ? "Cancel" : "Scan with WeChat")}
        </Button>
      </div>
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
