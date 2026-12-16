import {
  connectionStatus,
  loadMcpTools,
  mcpConnectionStatus,
} from "../shared/status.ts";
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Input, Modal, Table, Tag } from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type {
  AdminAction,
  AdminApi,
  Json,
  MachineService,
  McpServer,
  McpTool,
} from "../shared/types.ts";
import { pathName } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

export function Mcp({
  servers,
  machineServices,
  apiCall,
  action,
  busy,
}: {
  servers: McpServer[];
  machineServices: MachineService[] | null;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [tools, setTools] = useState<McpTool[] | null>();
  const [probe, setProbe] = useState<MachineService | null>(null);
  useEffect(() => {
    let active = true;
    setProbe(null);
    setTools(undefined);
    void loadMcpTools(apiCall).then(
      (rows) => {
        if (active) setTools(rows);
      },
      () => {
        if (active) setTools(null);
      }
    );
    return () => {
      active = false;
    };
  }, [apiCall, servers]);
  const services = probe
    ? [probe, ...(machineServices ?? [])]
    : machineServices;
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState({
    name: "",
    url: "",
    description: "",
    readTools: "",
  });

  const filteredServers = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return servers.filter((server) =>
      [server.name, server.url, server.command, server.status]
        .filter((part): part is string => typeof part === "string")
        .some((part) => part.toLocaleLowerCase().includes(normalized))
    );
  }, [search, servers]);

  const visibleTools = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return tools?.filter((tool) =>
      [tool.name, tool.description, tool.serverName]
        .filter((part): part is string => typeof part === "string")
        .some((part) => part.toLocaleLowerCase().includes(normalized))
    );
  }, [search, tools]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const input: Json = {
      name: draft.name.trim(),
      url: draft.url.trim(),
    };
    if (draft.description.trim()) input.description = draft.description.trim();
    const readTools = draft.readTools
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    if (readTools.length) input.readTools = readTools;
    if (
      await action(
        () => apiCall("/v1/extensions/mcp/servers", "POST", input),
        t("MCP server added. Enable it to connect.")
      )
    ) {
      setDraft({ name: "", url: "", description: "", readTools: "" });
    }
  }

  const columns = [
    {
      title: t("Server"),
      dataIndex: "name",
      render: (_value: unknown, server: McpServer) => (
        <>
          <span className="row-primary">{server.name}</span>
          <span className="row-secondary">
            {server.url ?? server.command ?? t("Configured by environment")}
          </span>
        </>
      ),
    },
    {
      title: t("Connection"),
      dataIndex: "status",
      render: (_value: unknown, server: McpServer) => {
        const state = mcpConnectionStatus(server, services);
        return (
          <Tag
            color={
              state === "Online"
                ? "green"
                : state === "Configured"
                  ? "blue"
                  : state === "Disabled"
                    ? "grey"
                    : "orange"
            }
          >
            {t(state)}
          </Tag>
        );
      },
    },
    {
      title: t("Discovered tools"),
      dataIndex: "toolCount",
      render: (_value: unknown, server: McpServer) =>
        tools?.filter((tool) => tool.serverName === server.name).length ??
        t("Unavailable"),
    },
    {
      title: t("Actions"),
      dataIndex: "name",
      width: 235,
      render: (_value: unknown, server: McpServer) => (
        <div className="row-actions">
          <Button
            size="small"
            theme="light"
            type="primary"
            disabled={busy}
            onClick={() =>
              void action(
                () =>
                  apiCall(
                    `/v1/extensions/mcp/servers/${pathName(server.name)}`,
                    "PATCH",
                    { enabled: Boolean(server.disabled) }
                  ),
                server.disabled
                  ? t("MCP server enabled")
                  : t("MCP server disabled")
              )
            }
          >
            {server.disabled ? t("Enable") : t("Disable")}
          </Button>
          {!server.disabled && (
            <Button
              size="small"
              theme="borderless"
              disabled={
                busy ||
                machineServices?.find(
                  (service) => service.id === `mcp:${server.name}`
                )?.canCheck !== true
              }
              onClick={() =>
                void action(
                  async () => {
                    const response = await apiCall(
                      "/v1/machines/services/" +
                        pathName("mcp:" + server.name) +
                        "/check",
                      "POST"
                    );
                    const service = response.service as
                      | MachineService
                      | undefined;
                    if (service) setProbe(service);
                    const state = connectionStatus(service?.check?.status);
                    if (state !== "Online")
                      throw new Error(server.name + " · " + t(state));
                  },
                  t("Connection test completed"),
                  false
                )
              }
            >
              {t("Test connection")}
            </Button>
          )}
          <Button
            size="small"
            theme="borderless"
            type="danger"
            disabled={busy || server.removable !== true}
            onClick={() =>
              Modal.confirm({
                title: t("Remove MCP server?"),
                content: server.name,
                okText: t("Remove"),
                cancelText: t("Cancel"),
                okType: "danger",
                onOk: () =>
                  action(
                    () =>
                      apiCall(
                        `/v1/extensions/mcp/servers/${pathName(server.name)}`,
                        "DELETE"
                      ),
                    t("MCP server removed")
                  ),
              })
            }
          >
            {t("Remove")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Card className="admin-card mcp-form-card" title={t("Add MCP server")}>
        <form className="form-grid" onSubmit={(event) => void save(event)}>
          <label>
            {t("Server name")}
            <Input
              required
              value={draft.name}
              onChange={(name) => setDraft({ ...draft, name })}
            />
          </label>
          <label>
            {t("Server URL")}
            <Input
              type="url"
              required
              value={draft.url}
              onChange={(url) => setDraft({ ...draft, url })}
              placeholder="https://mcp.example.com/mcp"
            />
          </label>
          <label>
            {t("Description")}
            <Input
              value={draft.description}
              onChange={(description) => setDraft({ ...draft, description })}
            />
          </label>
          <label className="field-wide">
            {t("Tools confirmed read only, one per line")}
            <textarea
              value={draft.readTools}
              onChange={(event) =>
                setDraft({ ...draft, readTools: event.target.value })
              }
            />
          </label>
          <div className="form-actions field-wide">
            <Button
              type="primary"
              theme="solid"
              htmlType="submit"
              disabled={busy}
            >
              + {t("Add server")}
            </Button>
          </div>
        </form>
        <p className="help">
          {t(
            "Server credentials and environment managed entries are not shown here. Writes still follow Core permissions and approval policy."
          )}
        </p>
      </Card>

      <div className="toolbar">
        <div>
          <p>
            {t("Review server availability and the tools Core has discovered.")}
          </p>
          <span className="toolbar-count">
            {t("Total")}: {filteredServers.length} {t("servers")} ·{" "}
            {visibleTools
              ? `${visibleTools.length} ${t("tools")}`
              : t("Tools unavailable")}
          </span>
        </div>
        <Input
          prefix={<IconSearch aria-hidden="true" />}
          showClear
          value={search}
          placeholder={t("Search server or tool")}
          onChange={setSearch}
          aria-label={t("Search server or tool")}
        />
      </div>
      <div className="table-wrap">
        <Table
          rowKey="name"
          columns={columns}
          dataSource={filteredServers}
          loading={busy}
          pagination={{ pageSize: 8 }}
          empty={
            <p className="empty">
              {servers.length
                ? t("No matching items")
                : t("No MCP servers configured.")}
            </p>
          }
        />
      </div>
      <Card className="admin-card" title={t("Connection checks")}>
        {!machineServices ? (
          <p className="empty">{t("Connection test status is unavailable.")}</p>
        ) : filteredServers.length ? (
          <ul className="tool-list">
            {filteredServers.map((server) => {
              const result = services?.find(
                (item) => item.id === `mcp:${server.name}`
              );
              const check = result?.check;
              const status = server.disabled ? "disabled" : check?.status;
              return (
                <li key={server.name}>
                  <strong>{server.name}</strong> · {t(connectionStatus(status))}
                  {check && typeof check.checkedAt === "string" && (
                    <small>
                      {t("Checked")}:{" "}
                      {new Date(check.checkedAt).toLocaleString(language)}
                    </small>
                  )}
                  {check && Array.isArray(check.capabilities) && (
                    <small>
                      {check.capabilities.length} {t("capabilities discovered")}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="empty">
            {t(
              servers.length
                ? "No matching items"
                : "Add an MCP server to run a connection check."
            )}
          </p>
        )}
      </Card>
      <Card className="admin-card" title={t("Available tools")}>
        <p className="card-description">
          {t(
            "Tool names and permission metadata only. The public Web page does not execute tools."
          )}
        </p>
        {tools === undefined ? (
          <p>{t("Loading…")}</p>
        ) : !visibleTools ? (
          <p className="empty">{t("Unavailable")}</p>
        ) : visibleTools.length ? (
          <ul className="tool-list tool-catalog">
            {visibleTools.map((tool) => (
              <li key={tool.id}>
                <strong>{tool.name}</strong> · {t(tool.permission)}
                {tool.description && <small>{tool.description}</small>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">
            {t(
              tools?.length ? "No matching tools" : "No tools discovered yet."
            )}
          </p>
        )}
      </Card>
    </>
  );
}
