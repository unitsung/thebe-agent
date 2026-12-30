import { httpUrl } from "../../shared/validation.ts";
import {
  connectionStatus,
  loadMcpTools,
  mcpConnectionStatus,
} from "../../shared/status.ts";
import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Empty,
  Form,
  Input,
  Modal,
  Table,
  Tag,
} from "@douyinfe/semi-ui-19";
import { IconPlus, IconSearch } from "@douyinfe/semi-icons";
import type {
  AdminAction,
  AdminApi,
  Json,
  MachineService,
  McpServer,
  McpTool,
} from "../../shared/types.ts";
import { pathName } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

function checkHint(status: unknown) {
  if (status === "unauthorized")
    return "Check the credentials and server access permissions.";
  if (status === "offline") return "Check the address or process, then retry.";
  if (status === "error")
    return "Verify that this endpoint supports MCP and tool discovery.";
  return undefined;
}

export function Mcp({
  refresh,
  servers,
  machineServices,
  apiCall,
  action,
  busy,
}: {
  refresh: () => Promise<boolean>;
  servers: McpServer[];
  machineServices: MachineService[] | null;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [tools, setTools] = useState<McpTool[] | null>();
  const [probes, setProbes] = useState<MachineService[]>([]);
  useEffect(() => {
    let active = true;
    setProbes([]);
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
  const services = [...probes, ...(machineServices ?? [])];
  const [search, setSearch] = useState("");
  const [form] = Form.useForm<{
    name: string;
    url: string;
    description?: string;
    readTools?: string;
  }>();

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

  const disabledTools = servers.flatMap((server) =>
    (server.disabledTools ?? [])
      .filter((tool) =>
        `mcp:${server.name}/${tool}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase())
      )
      .map((tool) => ({ serverName: server.name, tool }))
  );

  function toolControl(server: string, tool: string, enable: boolean) {
    return (
      <Button
        size="small"
        theme="borderless"
        data-testid={enable ? "mcp-enable-tool" : "mcp-disable-tool"}
        disabled={busy}
        onClick={() =>
          void action(
            () =>
              apiCall(
                `/v1/extensions/mcp/servers/${pathName(server)}`,
                "PATCH",
                { tool, toolEnabled: enable }
              ),
            t(enable ? "MCP tool enabled" : "MCP tool disabled")
          )
        }
      >
        {t(enable ? "Enable tool" : "Disable tool")}
      </Button>
    );
  }

  async function save(draft: ReturnType<typeof form.getValues>) {
    const input: Json = {
      name: draft.name.trim(),
      url: draft.url.trim(),
    };
    if (draft.description?.trim()) input.description = draft.description.trim();
    const readTools = (draft.readTools ?? "")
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
      form.reset();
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
          <span className="row-secondary">
            {server.command ? "stdio" : "HTTP"}
            {server.configSource &&
              " · " +
                t(
                  server.configSource === "config"
                    ? "Configuration file"
                    : "Environment"
                )}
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
                    if (service)
                      setProbes((prior) => [
                        service,
                        ...prior.filter((row) => row.id !== service.id),
                      ]);
                    const state = connectionStatus(service?.check?.status);
                    if (state !== "Online")
                      throw new Error(server.name + " · " + t(state));
                  },
                  t("Connection test completed"),
                  false
                )
              }
            >
              {t(
                services.find((row) => row.id === `mcp:${server.name}`)?.check
                  ? "Recheck"
                  : "Test connection"
              )}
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
      <Card title={t("Add MCP server")}>
        <Form form={form} className="mcp-form" trigger="blur" onSubmit={save}>
          <Form.Input
            field="name"
            label={t("Server name")}
            validate={(v) =>
              !v?.trim()
                ? t("Enter a server name.")
                : /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(v.trim())
                  ? ""
                  : t("Invalid MCP server name")
            }
          />
          <Form.Input
            field="url"
            label={t("Server URL")}
            placeholder="https://mcp.example.com/mcp"
            validate={(v) =>
              !v?.trim()
                ? t("Enter a server URL.")
                : httpUrl(v)
                  ? ""
                  : t(
                      "MCP URL must use HTTP or HTTPS without embedded credentials"
                    )
            }
          />
          <Form.TextArea
            field="description"
            maxLength={300}
            rows={2}
            label={t("Description")}
          />
          <Form.TextArea
            field="readTools"
            rows={2}
            label={t("Tools confirmed read only, one per line")}
          />
          <div className="mcp-form-footer">
            <Button
              theme="solid"
              icon={<IconPlus />}
              htmlType="submit"
              disabled={busy}
            >
              {t("Add server")}
            </Button>
          </div>
        </Form>
      </Card>

      <div className="toolbar">
        <span>
          {t("Discover tools on enabled servers without calling them.")}
        </span>
        <Button
          data-testid="mcp-discover"
          disabled={busy || tools === undefined}
          onClick={() => void refresh()}
        >
          {t("Discover services")}
        </Button>
      </div>
      {servers.length === 0 && tools?.length === 0 ? (
        <Card>
          <Empty
            title={t("No MCP servers configured.")}
            description={t("Add an MCP server to run a connection check.")}
          />
        </Card>
      ) : (
        <>
          <div className="toolbar">
            <div>
              <span>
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
              showHeader={filteredServers.length > 0}
              scroll={
                filteredServers.length ? { x: "max(100%, 680px)" } : undefined
              }
              rowKey="name"
              columns={columns}
              dataSource={filteredServers}
              loading={busy}
              pagination={filteredServers.length > 8 ? { pageSize: 8 } : false}
              empty={
                <Empty
                  description={
                    servers.length
                      ? t("No matching items")
                      : t("No MCP servers configured.")
                  }
                />
              }
            />
          </div>
          <Card title={t("Connection checks")}>
            {!machineServices ? (
              <p>{t("Connection test status is unavailable.")}</p>
            ) : filteredServers.length ? (
              <ul className="tool-list">
                {filteredServers.map((server) => {
                  const result = services.find(
                    (item) => item.id === `mcp:${server.name}`
                  );
                  const check = server.disabled ? null : result?.check;
                  const status = server.disabled ? "disabled" : check?.status;
                  const hint = checkHint(status);
                  return (
                    <li key={server.name}>
                      <strong>{server.name}</strong> ·{" "}
                      {t(connectionStatus(status))}
                      {check && typeof check.checkedAt === "string" && (
                        <small>
                          {t("Checked")}:{" "}
                          {new Date(check.checkedAt).toLocaleString(language)}
                          {typeof check.durationMs === "number" &&
                            ` · ${check.durationMs} ms`}
                        </small>
                      )}
                      {hint && <small>{t(hint)}</small>}
                      {check && Array.isArray(check.capabilities) && (
                        <small>
                          {typeof check.capabilityCount === "number"
                            ? check.capabilityCount
                            : check.capabilities.length}{" "}
                          {t("capabilities discovered")}
                          {check.capabilities.length > 0 &&
                            " · " + check.capabilities.join(", ")}
                        </small>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>
                {t(
                  servers.length
                    ? "No matching items"
                    : "Add an MCP server to run a connection check."
                )}
              </p>
            )}
          </Card>
          {disabledTools.length > 0 && (
            <Card title={t("Disabled tools")}>
              <p>{t("Restoring a tool keeps its approval requirements.")}</p>
              <ul className="tool-list">
                {disabledTools.map(({ serverName, tool }) => (
                  <li key={`${serverName}/${tool}`}>
                    <strong>{`mcp:${serverName}/${tool}`}</strong>
                    {toolControl(serverName, tool, true)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title={t("Available tools")}>
            <p>
              {t(
                "Tool names and permission metadata only. The public Web page does not execute tools."
              )}
            </p>
            {tools === undefined ? (
              <p>{t("Loading…")}</p>
            ) : !visibleTools ? (
              <p>{t("Unavailable")}</p>
            ) : visibleTools.length ? (
              <ul className="tool-list tool-catalog">
                {visibleTools.map((tool) => (
                  <li key={tool.id}>
                    <strong>{tool.name}</strong> · {t(tool.permission)}
                    {tool.serverName &&
                      tool.originalName &&
                      toolControl(tool.serverName, tool.originalName, false)}
                    {tool.description && <small>{tool.description}</small>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {t(
                  tools?.length
                    ? "No matching tools"
                    : "No tools discovered yet."
                )}
              </p>
            )}
          </Card>
        </>
      )}
    </>
  );
}
