import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  connectionError,
  settingsSectionState,
  type SettingsSectionState,
} from "../lib/agent-client.ts";
import { useI18n } from "../i18n/index.ts";
import type { QuietHoursInput } from "./model.ts";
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
} from "../semi/index.ts";

export interface LoaderState<T> {
  status: SettingsSectionState | "loading";
  data: T | null;
  error: unknown;
}

export interface Loader<T> extends LoaderState<T> {
  reload: () => Promise<void>;
  setData: (data: T) => void;
}

/** Loads one resource; `status` is loading | ready | unavailable | forbidden | error. */
export function useLoader<T>(load: () => Promise<T>): Loader<T> {
  const [state, setState] = useState<LoaderState<T>>({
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
    (data: T) => setState({ status: "ready", data, error: null }),
    []
  );
  return { ...state, reload, setData };
}

export type RunAction = <T>(
  fn: () => Promise<T>,
  okMessage?: string | ((result: T) => string)
) => Promise<{ ok: true; result: T } | { ok: false; error: unknown }>;

/** Runs a write: tracks busy, a success note and an error message. */
export function useAction(): {
  busy: boolean;
  message: string;
  error: string;
  run: RunAction;
  fail: (text: string) => void;
} {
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

  const run = useCallback<RunAction>(async (fn, okMessage = "") => {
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
  const fail = useCallback((text: string) => {
    setMessage("");
    setError(text);
  }, []);
  return { busy, message, error, run, fail };
}

export function Feedback({
  message,
  error,
}: {
  message?: string;
  error?: string;
}): React.JSX.Element {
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
export function Loaded<T>({
  loader,
  children,
  label,
}: {
  loader: Loader<T>;
  children: (data: T) => React.ReactNode;
  label?: string;
}): React.ReactNode {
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
  return children(loader.data as T);
}

export function Section({
  title,
  hint,
  actions,
  children,
}: {
  title: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}): React.JSX.Element {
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

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <SemiSwitch
      checked={checked}
      onChange={(next) => onChange(next)}
      disabled={disabled}
      aria-label={label}
    />
  );
}

export function Field({
  label,
  required,
  extra,
  children,
  hint,
}: {
  label: React.ReactNode;
  required?: boolean;
  extra?: React.ReactNode;
  children?: React.ReactNode;
  hint?: React.ReactNode;
}): React.JSX.Element {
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
}: {
  label: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  danger?: boolean;
}): React.JSX.Element {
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

export function QuietHoursFields({
  value,
  onChange,
  idPrefix,
}: {
  value: QuietHoursInput;
  onChange: (value: QuietHoursInput) => void;
  idPrefix: string;
}): React.JSX.Element {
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
            onChange({ ...value, start: (timeString as string) ?? "" })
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
            onChange({ ...value, end: (timeString as string) ?? "" })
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
