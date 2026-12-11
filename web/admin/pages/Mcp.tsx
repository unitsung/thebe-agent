import { useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Input,
  Modal,
  Table,
  Tag,
} from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type {
  AdminAction,
  AdminApi,
  Json,
  MachineService,
  McpServer,
} from "../shared/types.ts";
import { pathName } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

export function Mcp({
  servers,
  tools,
  apiCall,
  action,
  busy,
}: {
  servers: McpServer[];
  tools: Json[] | null;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [machineServices, setMachineServices] = useState<MachineService[]>([]);
  const [checkLoadError, setCheckLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState({
    name: "",
    url: "",
    description: "",
    readTools: "",
  });

  useEffect(() => {
    let active = true;
    void apiCall("/v1/machines/services")
      .then((data) => {
        if (!active) return;
        setMachineServices(machineServiceList(data));
        setCheckLoadError("");
      })
      .catch(() => {
        if (active)
          setCheckLoadError(t("Connection test status is unavailable."));
      });
    return () => {
      active = false;
    };
  }, [apiCall, t]);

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
      description: draft.description.trim(),
      readTools: draft.readTools
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean),
    };
    if (
      await action(
        () => apiCall("/v1/extensions/mcp/servers", "POST", input),
        t("MCP server added")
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
      render: (_value: unknown, server: McpServer) => (
        <Tag
          color={
            server.disabled
              ? "grey"
              : server.status === "online"
                ? "green"
                : "blue"
          }
        >
          {server.disabled ? t("Disabled") : t(server.status ?? "Configured")}
        </Tag>
      ),
    },
    {
      title: t("Discovered tools"),
      dataIndex: "toolCount",
      render: (_value: unknown, server: McpServer) =>
        tools.filter((tool) => tool.serverName === server.name).length,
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
              disabled={busy || !checkable(server, machineServices)}
              onClick={() =>
                void action(async () => {
                  const data = await apiCall(
                    `/v1/machines/services/${pathName(`mcp:${server.name}`)}/check`,
                    "POST"
                  );
                  const checked = machineService(data.service);
                  if (!checked)
                    throw new Error(
                      t("Core returned an invalid connection test result.")
                    );
                  setMachineServices((current) => [
                    ...current.filter((item) => item.id !== checked.id),
                    checked,
                  ]);
                }, t("Connection test completed"))
              }
            >
              {t("Test connection")}
            </Button>
          )}
          <Button
            size="small"
            theme="borderless"
            type="danger"
            disabled={server.configSource === "env"}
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
              loading={busy}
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
            {visibleTools.length} {t("tools")}
          </span>
        </div>
        <Input
          prefix={<IconSearch />}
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
      {checkLoadError && (
        <Banner
          className="page-banner"
          fullMode={false}
          type="warning"
          title={t("Connection checks unavailable")}
          description={checkLoadError}
        />
      )}
      <Card className="admin-card" title={t("Connection checks")}>
        {servers.length ? (
          <ul className="tool-list">
            {servers.map((server) => {
              const result = machineServices.find(
                (item) => item.id === `mcp:${server.name}`
              );
              const check = result?.check;
              const status =
                check && typeof check.status === "string"
                  ? check.status
                  : server.disabled
                    ? "disabled"
                    : "not tested";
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
            {t("Add an MCP server to run a connection check.")}
          </p>
        )}
      </Card>
      <Card className="admin-card" title={t("Available tools")}>
        <p className="card-description">
          {t(
            "Tool names and permission metadata only. The public Web page does not execute tools."
          )}
        </p>
        {!visibleTools ? (
          <p className="empty">{t("Unavailable")}</p>
        ) : visibleTools.length ? (
          <ul className="tool-list tool-catalog">
            {visibleTools.map((tool, index) => (
              <li key={`${String(tool.name)}-${index}`}>
                <strong>{String(tool.name ?? "Tool")}</strong> ·{" "}
                {t(String(tool.permission ?? "permission unknown"))}
                {tool.description ? (
                  <small>{String(tool.description)}</small>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">{t("No tools discovered yet.")}</p>
        )}
      </Card>
    </>
  );
}

function checkable(server: McpServer, services: MachineService[]) {
  return (
    services.find((service) => service.id === `mcp:${server.name}`)
      ?.canCheck === true
  );
}

function connectionStatus(status: string) {
  switch (status) {
    case "online":
      return "Online";
    case "unauthorized":
      return "Unauthorized";
    case "offline":
      return "Offline";
    case "no_schema":
      return "No schema";
    case "error":
      return "Failed";
    case "disabled":
      return "Disabled";
    default:
      return "Not tested";
  }
}

function machineService(value: unknown): MachineService | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !("canCheck" in value) ||
    typeof value.canCheck !== "boolean"
  )
    return undefined;
  const check = "check" in value ? value.check : null;
  return {
    id: value.id,
    canCheck: value.canCheck,
    check: isRecord(check) ? check : null,
  };
}

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function machineServiceList(value: Json): MachineService[] {
  if (!Array.isArray(value.services)) return [];
  return value.services.flatMap((row) => {
    const service = machineService(row);
    return service ? [service] : [];
  });
}
