import React, { useCallback, useEffect, useRef, useState } from "react";
import { connectionError, settingsSectionState } from "../agent-client.js";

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
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="st-note" role="status">
          {message}
        </p>
      ) : null}
    </>
  );
}

/** Renders loader states; children render only when ready. */
export function Loaded({ loader, children, label = "内容" }) {
  if (loader.status === "loading" && !loader.data) {
    return <p className="st-muted">正在读取{label}…</p>;
  }
  if (loader.status === "unavailable") {
    return <p className="st-empty">此 Core 未启用该功能。</p>;
  }
  if (loader.status === "forbidden" || loader.status === "error") {
    return (
      <div className="st-empty" role="alert">
        <p>{connectionError(loader.error)}</p>
        <button
          type="button"
          className="st-btn"
          onClick={() => void loader.reload()}
        >
          重试
        </button>
      </div>
    );
  }
  return children(loader.data);
}

export function Section({ title, hint, actions, children }) {
  return (
    <section className="st-section">
      <header className="st-section-head">
        <div>
          <h3>{title}</h3>
          {hint ? <p className="st-muted">{hint}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      className="st-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true" />
    </button>
  );
}

export function Field({ label, required, children, hint }) {
  return (
    <label className="st-field">
      <span className="st-label">
        {label}
        {required ? (
          <b className="st-required" aria-hidden="true">
            {" "}
            *
          </b>
        ) : null}
      </span>
      {children}
      {hint ? <span className="st-muted">{hint}</span> : null}
    </label>
  );
}

/** Two-step button: first click arms it, second click confirms. */
export function ConfirmButton({
  label,
  confirmLabel = "确认",
  onConfirm,
  disabled,
  danger = true,
}) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button
        type="button"
        className={`st-btn${danger ? " st-danger" : ""}`}
        disabled={disabled}
        onClick={() => setArmed(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="st-confirm" role="group" aria-label={`确认${label}`}>
      <button
        type="button"
        className="st-btn st-danger-solid"
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="st-btn" onClick={() => setArmed(false)}>
        取消
      </button>
    </span>
  );
}

export function QuietHoursFields({ value, onChange, idPrefix }) {
  const set = (key) => (event) =>
    onChange({ ...value, [key]: event.target.value });
  return (
    <div className="st-row">
      <Field label="开始">
        <input
          id={`${idPrefix}-start`}
          type="time"
          value={value.start}
          onChange={set("start")}
        />
      </Field>
      <Field label="结束">
        <input
          id={`${idPrefix}-end`}
          type="time"
          value={value.end}
          onChange={set("end")}
        />
      </Field>
      <Field label="时区（可选）" hint="IANA 名称，如 Asia/Shanghai">
        <input
          id={`${idPrefix}-zone`}
          type="text"
          value={value.timeZone}
          autoComplete="off"
          spellCheck={false}
          onChange={set("timeZone")}
        />
      </Field>
    </div>
  );
}
