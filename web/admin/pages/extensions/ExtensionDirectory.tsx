import { useEffect, useState } from "react";
import {
  Tooltip,
  Banner,
  Button,
  Input,
  List,
  Pagination,
  Modal,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconSearch,
  IconEyeOpened,
  IconPlay,
  IconPause,
  IconDownload,
} from "@douyinfe/semi-icons";
import type { PluginsOverview } from "../../../../src/agent/extensions/plugins.ts";
import type { AdminApi, AdminAction } from "../../shared/types.ts";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import {
  ExtensionDetails,
  ExtensionIcon,
  type ExtensionInfo,
} from "./ExtensionDetails.tsx";

type SkillDirectoryHit = {
  name: string;
  skillId: string;
  description?: string;
  source: string;
  path?: string;
};
type Resource = ExtensionInfo & {
  install?: { path: string; body: object; source: string };
  toggle?: { id: string; enabled: boolean };
};
function packageName(source: string) {
  return source.replace(/^(npm:(?:@[^/]+\/)?[^@]+)@.+$/, "$1");
}
async function plugins(api: AdminApi): Promise<Resource[]> {
  const data = (await api("/v1/plugins")) as PluginsOverview;
  const installed = data.community.installed;
  return [
    ...data.builtin.map((p) => ({
      label: p.name,
      source:
        p.id === "nas-codemode"
          ? "https://github.com/earendil-works/pi/tree/main/packages/codemode"
          : undefined,
      tags: p.tools,
      note: p.note,
      description: p.description,
      state: p.enabled ? "Enabled" : "Disabled",
      toggle: { id: p.id, enabled: p.enabled },
    })),
    ...installed.map((p) => ({
      label: p.source,
      source: p.source,
      state: "Installed",
      description: p.scope,
    })),
    ...data.community.suggestions
      .filter(
        (p) =>
          !installed.some(
            (i) => packageName(p.source) === packageName(i.source)
          )
      )
      .map((p) => ({
        label: p.name,
        source: p.source,
        tags: p.tags,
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
  installedSkills = [],
  apiCall,
  disabled,
  panel,
  action,
}: {
  apiCall: AdminApi;
  disabled: boolean;
  installedSkills?: string[];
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
  const [detail, setDetail] = useState<Resource>();
  const [page, setPage] = useState(1);
  const pageSize = 5;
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
  const unique = new Map<string, Resource>();
  for (const row of remote ?? local ?? []) {
    const key = packageName(row.install?.source ?? row.source ?? row.label);
    const installed =
      row.install &&
      (panel === "Skills"
        ? installedSkills.includes(row.label) ||
          installedSkills.includes((row.install.body as { name: string }).name)
        : items?.some(
            (p) =>
              p.state === "Installed" &&
              p.source &&
              packageName(p.source) === key
          ));
    if (!unique.has(key))
      unique.set(
        key,
        installed ? { ...row, state: "Installed", install: undefined } : row
      );
  }
  const rows = [...unique.values()];
  const current = Math.min(
    page,
    Math.max(1, Math.ceil(rows.length / pageSize))
  );
  async function discover() {
    setPage(1);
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
            source: "https://github.com/" + s.source,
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
            source: p.source,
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
      setPage(1);
      reload(version + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="acp-settings">
      {detail && (
        <ExtensionDetails
          item={detail}
          api={apiCall}
          close={() => setDetail(undefined)}
        />
      )}
      <div className="toolbar-controls">
        <Input
          prefix={<IconSearch />}
          showClear
          value={query}
          disabled={pending}
          aria-label={t(panel === "Skills" ? "Search skills.sh" : "Search")}
          placeholder={t(panel === "Skills" ? "Search skills.sh" : "Search")}
          onEnterPress={() => {
            if (query.trim().length >= 2 && !pending && items) void discover();
          }}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
            setRemote(undefined);
            setNotice("");
          }}
        />
        <Tooltip content={t(panel === "Skills" ? "Search" : "Search npm")}>
          <Button
            icon={<IconSearch />}
            aria-label={t(panel === "Skills" ? "Search" : "Search npm")}
            theme="solid"
            disabled={!items || pending || query.trim().length < 2}
            onClick={() => void discover()}
          />
        </Tooltip>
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
        <>
          <List
            className="extension-list"
            dataSource={rows.slice(
              (current - 1) * pageSize,
              current * pageSize
            )}
            emptyContent={t("No results")}
            renderItem={(item) => (
              <List.Item
                main={
                  <div className="extension-summary">
                    <ExtensionIcon name={item.label} />
                    <div>
                      <div className="row-actions">
                        <Button
                          className="extension-name"
                          theme="borderless"
                          size="small"
                          htmlType="button"
                          onClick={() => setDetail(item)}
                        >
                          {item.label}
                        </Button>
                        {item.state && (
                          <Tag
                            color={item.state === "Enabled" ? "green" : "grey"}
                          >
                            {t(item.state)}
                          </Tag>
                        )}
                      </div>
                      {item.description && (
                        <Typography.Text type="secondary">
                          {item.description}
                        </Typography.Text>
                      )}
                    </div>
                    <div className="row-actions">
                      <Button
                        size="small"
                        theme="borderless"
                        icon={<IconEyeOpened />}
                        title={t("Details")}
                        aria-label={t("Details")}
                        onClick={() => setDetail(item)}
                      />
                      {item.install && (
                        <Button
                          icon={<IconDownload />}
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
                          icon={
                            item.toggle.enabled ? <IconPause /> : <IconPlay />
                          }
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
          {rows.length > 0 && (
            <div className="toolbar">
              <Typography.Text type="secondary">
                {t("Total")} · {rows.length}
              </Typography.Text>
              {rows.length > pageSize && (
                <Pagination
                  size="small"
                  total={rows.length}
                  currentPage={current}
                  pageSize={pageSize}
                  onPageChange={setPage}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
