import { useEffect, useRef, useState } from "react";
import { Banner, Input, Spin } from "@douyinfe/semi-ui-19";
import { IconRefresh, IconSearch } from "@douyinfe/semi-icons";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { configuration, type Config, type SettingsTab } from "./config.ts";
import { ConnectionsEditor } from "./ConnectionsEditor.tsx";
import { Discovery } from "./Discovery.tsx";
import { failure } from "./errors.ts";
import { LoadError } from "../../shared/LoadError.tsx";
import "./connections.css";

export type ConnectionProps = {
  api: AdminApi;
  busy: boolean;
  paused: boolean;
  filter: string;
  perform: (
    operation: () => Promise<string>,
    reload?: boolean
  ) => Promise<boolean>;
};

export function Connections({
  apiCall,
  tab,
  paused,
}: {
  apiCall: AdminApi;
  tab: SettingsTab;
  paused: boolean;
}) {
  const { copy, t } = useTaskLabels();
  const [revision, refresh] = useState(0);
  const [query, search] = useState("");
  const [config, setConfig] = useState<Config>();
  const [problem, fail] = useState("");
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const lock = useRef(false);
  const current = useRef(0);
  useEffect(() => {
    const ticket = ++current.current;
    setLoading(true);
    setConfig(undefined);
    fail("");
    void configuration(apiCall, tab)
      .then(
        (next) => {
          if (ticket === current.current) setConfig(next);
        },
        (error) => {
          if (ticket === current.current) fail(failure(error, copy));
        }
      )
      .finally(() => {
        if (ticket === current.current) setLoading(false);
      });
    return () => {
      current.current++;
    };
  }, [apiCall, revision, tab]);
  const perform: ConnectionProps["perform"] = async (
    operation,
    reload = true
  ) => {
    if (lock.current || loading) return false;
    const ticket = current.current;
    lock.current = true;
    setBusy(true);
    report("");
    fail("");
    try {
      const summary = await operation();
      if (ticket !== current.current) return false;
      report(summary);
      if (reload) refresh((n) => n + 1);
      return true;
    } catch (error) {
      if (ticket === current.current) fail(failure(error, copy));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <section className="connection-page">
      <PageActions>
        <PageAction
          icon={<IconRefresh />}
          label={t("Refresh")}
          loading={loading}
          disabled={busy || loading}
          onClick={() => {
            report("");
            refresh((n) => n + 1);
          }}
        />
      </PageActions>
      <Input
        className="connection-search"
        prefix={<IconSearch />}
        showClear
        value={query}
        onChange={search}
        aria-label={t("Search")}
        placeholder={t("Search")}
      />
      {message && (
        <div role="status">
          <Banner
            type="info"
            description={message}
            onClose={() => report("")}
          />
        </div>
      )}
      {problem && config && (
        <Banner type="warning" description={problem} onClose={() => fail("")} />
      )}
      {tab === "integrations" && (
        <Discovery
          api={apiCall}
          busy={busy || loading}
          paused={paused}
          perform={perform}
          config={config}
        />
      )}
      {loading ? (
        <Spin />
      ) : !config ? (
        <LoadError
          title={copy("无法读取服务配置", "Cannot read service settings")}
          detail={problem}
          onRetry={() => refresh((n) => n + 1)}
        />
      ) : (
        config && (
          <ConnectionsEditor
            api={apiCall}
            busy={busy}
            paused={paused}
            perform={perform}
            filter={query.trim().toLocaleLowerCase()}
            config={config}
          />
        )
      )}
    </section>
  );
}
