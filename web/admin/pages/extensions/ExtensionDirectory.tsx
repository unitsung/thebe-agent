import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Input,
  List,
  Modal,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type { PluginsOverview } from "../../../../src/agent/extensions/plugins.ts";
import type { AdminApi, AdminAction } from "../../shared/types.ts";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

type SkillDirectoryHit = {
  name: string;
  skillId: string;
  description?: string;
  source: string;
  path?: string;
};
type Resource = {
  label: string;
  description?: string;
  state?: string;
  install?: { path: string; body: object; source: string };
  toggle?: { id: string; enabled: boolean };
};
async function plugins(api: AdminApi): Promise<Resource[]> {
  const data = (await api("/v1/plugins")) as PluginsOverview;
  if (data.community.engine !== "pi") throw new Error("Pi is not active.");
  const installed = data.community.installed;
  return [
    ...data.builtin
      .filter((p) => p.runtimeSupport.includes("pi"))
      .map((p) => ({
        label: p.name,
        description: p.description,
        state: p.enabled ? "Enabled" : "Disabled",
        toggle: { id: p.id, enabled: p.enabled },
      })),
    ...installed.map((p) => ({
      label: p.source,
      state: "Installed",
      description: p.scope,
    })),
    ...data.community.suggestions
      .filter((p) => !installed.some((i) => p.source === i.source))
      .map((p) => ({
        label: p.name,
        description: p.description,
        install: data.community.supported
          ? {
              path: "/v1/plugins/install",
              body: { source: p.source, scope: "user" },
              source: p.source,
            }
          : undefined,
      })),
  ];
}

export function ExtensionDirectory({
  apiCall,
  disabled,
  panel,
  action,
}: {
  apiCall: AdminApi;
  disabled: boolean;
  panel: "Skills" | "Pi plugins";
  action: AdminAction;
}) {
  const { t } = useAdminLocale();
  const [items, setItems] = useState<Resource[]>();
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Resource[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    setItems(undefined);
    if (panel === "Skills") {
      setItems([]);
      return;
    }
    void plugins(apiCall)
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [apiCall, panel, version]);
  const local = items?.filter((item) =>
    (item.label + " " + (item.description ?? ""))
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
  async function discover() {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const path =
        panel === "Skills" ? "/v1/skills/directory" : "/v1/plugins/search";
      const response = await apiCall(
        path + "?q=" + encodeURIComponent(query.trim())
      );
      if (panel === "Skills") {
        setRemote(
          (response.hits as SkillDirectoryHit[]).map((s) => ({
            label: s.name,
            description: [s.source, s.description].filter(Boolean).join(" · "),
            install: {
              path: "/v1/skills/directory/install",
              body: { source: s.source, name: s.skillId, path: s.path },
              source: s.source + " / " + s.skillId,
            },
          }))
        );
      } else {
        setRemote(
          (
            response.results as {
              name: string;
              description: string;
              source: string;
              version: string;
            }[]
          ).map((p) => ({
            label: p.name + " · " + p.version,
            description: p.description,
            install: {
              path: "/v1/plugins/install",
              body: { source: p.source, scope: "user" },
              source: p.source,
            },
          }))
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  async function mutate(row: Resource) {
    if (pending || disabled) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      if (row.install) {
        const { path, body } = row.install;
        if (panel === "Skills") {
          if (
            !(await action(
              () => apiCall(path, "POST", body),
              t("Imported. Review and enable it in Skills.")
            ))
          )
            return;
        } else await apiCall(path, "POST", body);
      } else if (row.toggle)
        await apiCall(
          "/v1/plugins/builtin/" + encodeURIComponent(row.toggle.id),
          "PATCH",
          { enabled: !row.toggle.enabled }
        );
      setNotice(
        t(
          panel === "Skills"
            ? "Imported. Review and enable it in Skills."
            : "Plugin settings saved. Reopen the session to apply changes."
        )
      );
      setRemote(undefined);
      setQuery("");
      reload(version + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="acp-settings">
      <div className="toolbar-controls">
        <Input
          prefix={<IconSearch />}
          showClear
          value={query}
          disabled={pending}
          placeholder={t(panel === "Skills" ? "Search skills.sh" : "Search")}
          onEnterPress={() => {
            if (query.trim().length >= 2 && !pending && items) void discover();
          }}
          onChange={(v) => {
            setQuery(v);
            setRemote(undefined);
            setNotice("");
          }}
        />
        <Button
          disabled={!items || pending || query.trim().length < 2}
          onClick={() => void discover()}
        >
          {panel === "Skills" ? t("Search") : t("Search npm")}
        </Button>
      </div>
      {error && (
        <Banner type="danger" description={t(error)} closeIcon={null} />
      )}
      {notice && (
        <Banner type="success" description={notice} closeIcon={null} />
      )}
      {remote && panel !== "Skills" && (
        <Button
          onClick={() => {
            setRemote(undefined);
            setQuery("");
          }}
        >
          {t("Back to local list")}
        </Button>
      )}
      {(pending || (!items && !error)) && <Spin />}
      {items && (remote || panel !== "Skills") && (
        <List
          dataSource={remote ?? local}
          emptyContent={t("No results")}
          renderItem={(item) => (
            <List.Item
              main={
                <div className="quick-links">
                  <div className="row-actions">
                    <Typography.Text strong>{item.label}</Typography.Text>
                    {item.state && <Tag>{t(item.state)}</Tag>}
                  </div>
                  {item.description && (
                    <Typography.Text type="secondary">
                      {item.description}
                    </Typography.Text>
                  )}
                  <div className="row-actions">
                    {item.install && (
                      <Button
                        size="small"
                        disabled={disabled || pending}
                        onClick={() =>
                          Modal.confirm({
                            title: t(
                              panel === "Skills"
                                ? "Import skill?"
                                : "Install Pi plugin?"
                            ),
                            content: (
                              <>
                                {item.install!.source}
                                <p>
                                  {t(
                                    panel === "Skills"
                                      ? "Review third-party instructions before enabling."
                                      : "Plugins run code on the Agent. Only install trusted packages."
                                  )}
                                </p>
                              </>
                            ),
                            onOk: () => mutate(item),
                          })
                        }
                      >
                        {t(panel === "Skills" ? "Import skill" : "Install")}
                      </Button>
                    )}
                    {item.toggle && (
                      <Button
                        size="small"
                        disabled={disabled || pending}
                        onClick={() => void mutate(item)}
                      >
                        {t(item.toggle.enabled ? "Disable" : "Enable")}
                      </Button>
                    )}
                  </div>
                </div>
              }
            />
          )}
        />
      )}
    </div>
  );
}
