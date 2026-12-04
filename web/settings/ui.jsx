import React, { useCallback, useEffect, useRef, useState } from "react";
import { connectionError, settingsSectionState } from "../lib/agent-client.js";
import { useI18n } from "../i18n/index.js";
import {
  Banner,
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Spin,
  Switch as SemiSwitch,
  TimePicker,
  Typography,
} from "../semi/index.js";

/** Loads one resource; `status` is loading | ready | unavailable | forbidden | error. */
export function useLoader(load) {
  const [state, setState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const loadRef = useRef(load);
  loadRef.current = load;
  const alive = useRef(true);
  const seq = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const mine = (seq.current += 1);
    setState((prev) => ({ ...prev, status: "loading" }));
    try {
      const data = await loadRef.current();
      if (alive.current && mine === seq.current) {
        setState({ status: "ready", data, error: null });
      }
    } catch (error) {
      if (alive.current && mine === seq.current) {
        setState({
          status: settingsSectionState(error),
          data: null,
          error,
        });
      }
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setData = useCallback(
    (data) => setState({ status: "ready", data, error: null }),
    []
  );
  return { ...state, reload, setData };
}

/** Runs a write: tracks busy, a success note and an error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(async (fn, okMessage = "") => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await fn();
      if (alive.current) {
        setMessage(
          typeof okMessage === "function" ? okMessage(result) : okMessage
        );
      }
      return { ok: true, result };
    } catch (err) {
      if (alive.current) setError(connectionError(err));
      return { ok: false, error: err };
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);
  const fail = useCallback((text) => {
    setMessage("");
    setError(text);
  }, []);
  return { busy, message, error, run, fail };
}

export function Feedback({ message, error }) {
  return (
    <>
      {error ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="danger"
          description={error}
        />
      ) : null}
      {message ? (
        <div role="status">
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="success"
            description={message}
          />
        </div>
      ) : null}
    </>
  );
}

/** Renders loader states; children render only when ready. */
export function Loaded({ loader, children, label }) {
  const { t } = useI18n();
  if (loader.status === "loading" && !loader.data) {
    return (
      <div className="st-loading">
        <Spin />
        <Typography.Text type="tertiary" size="small">
          {t("正在读取{label}…", { label: label ? t(label) : t("内容") })}
        </Typography.Text>
      </div>
    );
  }
  if (loader.status === "unavailable") {
    return <Empty description={t("此 Core 未启用该功能。")} />;
  }
  if (loader.status === "forbidden" || loader.status === "error") {
    return (
      <Banner
        fullMode={false}
        bordered
        closeIcon={null}
        type={loader.status === "forbidden" ? "warning" : "danger"}
        description={connectionError(loader.error)}
      >
        <div className="st-banner-action">
          <Button size="small" onClick={() => void loader.reload()}>
            {t("重试")}
          </Button>
        </div>
      </Banner>
    );
  }
  return children(loader.data);
}

export function Section({ title, hint, actions, children }) {
  return (
    <Card
      className="st-section-card"
      headerStyle={{ padding: "12px 16px" }}
      bodyStyle={{ padding: "14px 16px" }}
      title={
        <div className="st-card-head">
          <Typography.Title
            heading={5}
            component="h3"
            className="st-card-title"
          >
            {title}
          </Typography.Title>
          {hint ? (
            <Typography.Text type="tertiary" size="small">
              {hint}
            </Typography.Text>
          ) : null}
        </div>
      }
      headerExtraContent={actions}
    >
      <div className="st-section-body">{children}</div>
    </Card>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <SemiSwitch
      checked={checked}
      onChange={(next) => onChange(next)}
      disabled={disabled}
      aria-label={label}
    />
  );
}

export function Field({ label, required, extra, children, hint }) {
  return (
    <label className="st-field">
      <span className="st-label">
        <span>
          {label}
          {required ? (
            <b className="st-required" aria-hidden="true">
              {" "}
              *
            </b>
          ) : null}
        </span>
        {extra}
      </span>
      {children}
      {hint ? (
        <Typography.Text type="tertiary" size="small">
          {hint}
        </Typography.Text>
      ) : null}
    </label>
  );
}

/** Confirmation popover backed by Semi Popconfirm. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  danger = true,
}) {
  const { t } = useI18n();
  return (
    <Popconfirm
      title={t("确定要{action}吗？", { action: t(label) })}
      okText={confirmLabel ? t(confirmLabel) : t("确认")}
      cancelText={t("取消")}
      okType={danger ? "danger" : "primary"}
      okButtonProps={danger ? { type: "danger", theme: "solid" } : undefined}
      disabled={disabled}
      onConfirm={onConfirm}
    >
      <Button
        size="small"
        type={danger ? "danger" : "tertiary"}
        theme="borderless"
        disabled={disabled}
      >
        {t(label)}
      </Button>
    </Popconfirm>
  );
}

export function QuietHoursFields({ value, onChange, idPrefix }) {
  const { t } = useI18n();
  return (
    <div className="st-row">
      <Field label={t("开始")}>
        <TimePicker
          id={`${idPrefix}-start`}
          format="HH:mm"
          placeholder="HH:mm"
          style={{ width: "100%" }}
          value={value.start || undefined}
          onChange={(_, timeString) =>
            onChange({ ...value, start: timeString ?? "" })
          }
        />
      </Field>
      <Field label={t("结束")}>
        <TimePicker
          id={`${idPrefix}-end`}
          format="HH:mm"
          placeholder="HH:mm"
          style={{ width: "100%" }}
          value={value.end || undefined}
          onChange={(_, timeString) =>
            onChange({ ...value, end: timeString ?? "" })
          }
        />
      </Field>
      <Field label={t("时区（可选）")} hint={t("例如：Asia/Shanghai")}>
        <Input
          id={`${idPrefix}-zone`}
          value={value.timeZone}
          autoComplete="off"
          spellCheck={false}
          onChange={(next) => onChange({ ...value, timeZone: next })}
        />
      </Field>
    </div>
  );
}
