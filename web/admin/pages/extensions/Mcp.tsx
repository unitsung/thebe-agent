import { ExtensionIcon } from "./ExtensionDetails.tsx";
import "./directory.css";
import { Pager, usePageSize } from "../../shared/Pager.tsx";
import { CardList } from "../../shared/CardList.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import { brandInName } from "../../shared/brand-icons.tsx";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { LineTabs } from "../../shared/LineTabs.tsx";
import { httpUrl } from "../../shared/validation.ts";
import {
  connectionStatus,
  loadMcpTools,
  mcpConnectionStatus,
} from "../../shared/status.ts";
import { useEffect, useMemo, useState } from "react";
import {
  Button,
  TabPane,
  List,
  SideSheet,
  Tooltip,
  Typography,
  Empty,
  Form,
  Input,
  Modal,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconPlus,
  IconSearch,
  IconDelete,
  IconPlay,
  IconPause,
  IconPulse,
  IconRefresh,
  IconServer,
} from "@douyinfe/semi-icons";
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
import { formatDateTime } from "../../shared/format.ts";

function PagedList<T>({
  dataSource,
  ...props
}: import("@douyinfe/semi-ui-19/lib/es/list").ListProps<T> & {
  dataSource: T[];
}) {
  const [page, setPage] = useState(1);
  const size = usePageSize();
  const current = Math.min(
    page,
    Math.max(1, Math.ceil(dataSource.length / size))
  );
  return (
    <List
      {...props}
      dataSource={dataSource.slice((current - 1) * size, current * size)}
      footer={
        dataSource.length > 0 && (
          <Pager page={current} total={dataSource.length} onChange={setPage} />
        )
      }
    />
  );
}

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
  const { t } = useAdminLocale();
  const [tools, setTools] = useState<McpTool[] | null>();
  const [probes, setProbes] = useState<MachineService[]>([]);
  useEffect(() => {
    let active = true;
    setProbes([]);
    setTools(undefined);
    void loadMcpTools(apiCall).then(
      (rows) => {
        if (active)
          setTools(
            rows &&
              Array.from(new Map(rows.map((row) => [row.id, row])).values())
          );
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
  const [adding, setAdding] = useState(false);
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
        icon={enable ? <IconPlay /> : <IconPause />}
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
    if (readTools.length) input.readTools = [...new Set(readTools)];
    if (
      await action(
        () => apiCall("/v1/extensions/mcp/servers", "POST", input),
        t("MCP server added. Enable it to connect.")
      )
    ) {
      form.reset();
      setAdding(false);
      setSearch("");
    }
  }

  const checkLabel = (server: McpServer) =>
    t(
      services.find((row) => row.id === `mcp:${server.name}`)?.check
        ? "Recheck"
        : "Test connection"
    );
  const [status, actions] = [
    {
      title: t("Connection"),
      dataIndex: "status",
      width: 120,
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
      title: t("Actions"),
      dataIndex: "name",
      width: 185,
      render: (_value: unknown, server: McpServer) => (
        <div className="row-actions">
          <Button
            size="small"
            theme="light"
            icon={server.disabled ? <IconPlay /> : <IconPause />}
            aria-label={server.disabled ? t("Enable") : t("Disable")}
            title={server.disabled ? t("Enable") : t("Disable")}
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
          />
          {!server.disabled && (
            <Button
              size="small"
              theme="borderless"
              icon={<IconPulse />}
              title={checkLabel(server)}
              aria-label={checkLabel(server)}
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
            />
          )}
          <Button
            size="small"
            theme="borderless"
            type="danger"
            icon={<IconDelete />}
            title={t("Remove")}
            aria-label={t("Remove")}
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
          />
        </div>
      ),
    },
  ] as const;

  const empty = <Empty description={t("No matching items")} />;
  return (
    <>
      <div className="toolbar">
        <Input
          style={{ width: "min(100%,360px)" }}
          prefix={<IconSearch />}
          showClear
          value={search}
          placeholder={t("Search server or tool")}
          aria-label={t("Search server or tool")}
          onChange={setSearch}
        />
        <PageActions>
          <Tooltip
            content={t(
              "Discover tools on enabled servers without calling them."
            )}
          >
            <Button
              icon={<IconRefresh />}
              aria-label={t("Discover services")}
              data-testid="mcp-discover"
              theme="borderless"
              disabled={busy || tools === undefined}
              onClick={() => void refresh()}
            />
          </Tooltip>
          <PageAction
            icon={<IconPlus />}
            label={t("Add MCP server")}
            disabled={busy}
            onClick={() => setAdding(true)}
          />
        </PageActions>
      </div>
      <SideSheet
        title={t("Add MCP server")}
        visible={adding}
        width="min(500px,100vw)"
        onCancel={() => {
          if (!busy) {
            form.reset();
            setAdding(false);
          }
        }}
      >
        <Form form={form} trigger="blur" onSubmit={save}>
          <Form.Input
            field="name"
            label={t("Server name")}
            validate={(v) =>
              !v?.trim()
                ? t("Enter a server name.")
                : servers.some(
                      (server) =>
                        server.name.toLowerCase() === v.trim().toLowerCase()
                    )
                  ? t("Server already exists.")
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
      </SideSheet>
      <LineTabs>
        <TabPane
          itemKey="servers"
          tab={
            <>
              <IconServer /> {t("Server")} · {filteredServers.length}
            </>
          }
        >
          <CardList
            key={search}
            rows={filteredServers}
            empty={t(
              servers.length
                ? "No matching items"
                : "No MCP servers configured."
            )}
            render={(server) => {
              const pack =
                /(?:^|\s)((?:@[\w.-]+\/)?[\w.-]*(?:mcp|server-)[\w.-]*)/.exec(
                  server.command ?? ""
                )?.[1];
              const brand = brandInName(server.name + " " + (pack ?? ""));
              return (
                <EntityCard
                  key={server.name}
                  icon={
                    <ExtensionIcon
                      name={"mcp " + server.name}
                      brand={brand ?? (pack ? undefined : "mcp")}
                      source={pack ? "npm:" + pack : undefined}
                    />
                  }
                  title={server.name}
                  subtitle={
                    server.url ??
                    server.command ??
                    t("Configured by environment")
                  }
                  description={[
                    server.command ? "stdio" : "HTTP",
                    server.configSource &&
                      t(
                        server.configSource === "config"
                          ? "Configuration file"
                          : "Environment"
                      ),
                    t("Discovered tools") +
                      " " +
                      (tools?.filter((tool) => tool.serverName === server.name)
                        .length ?? t("Unavailable")),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  tags={status.render(null, server)}
                  actions={actions.render(null, server)}
                />
              );
            }}
          />
        </TabPane>
        <TabPane itemKey="checks" tab={t("Connection checks")}>
          {!machineServices ? (
            <Empty description={t("Connection test status is unavailable.")} />
          ) : (
            <PagedList
              key={search}
              dataSource={filteredServers}
              emptyContent={empty}
              renderItem={(server) => {
                const result = services.find(
                  (item) => item.id === `mcp:${server.name}`
                );
                const check = server.disabled ? null : result?.check;
                const status = server.disabled ? "disabled" : check?.status;
                const hint = checkHint(status);
                return (
                  <List.Item
                    main={
                      <div className="mcp-check">
                        <strong>{server.name}</strong> ·{" "}
                        {t(connectionStatus(status))}
                        {check && typeof check.checkedAt === "string" && (
                          <small>
                            {t("Checked")}: {formatDateTime(check.checkedAt)}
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
                      </div>
                    }
                  />
                );
              }}
            />
          )}
        </TabPane>
        <TabPane
          itemKey="tools"
          tab={t("Available tools") + " · " + (visibleTools?.length ?? "—")}
        >
          <Typography.Text type="secondary">
            {t(
              "Tool names and permission metadata only. The public Web page does not execute tools."
            )}
          </Typography.Text>
          <PagedList
            key={search}
            loading={tools === undefined}
            dataSource={visibleTools ?? []}
            emptyContent={t(
              !visibleTools
                ? "Tools unavailable"
                : tools?.length
                  ? "No matching tools"
                  : "No tools discovered yet."
            )}
            renderItem={(tool) => (
              <List.Item
                main={
                  <>
                    <Typography.Text strong>{tool.name}</Typography.Text>{" "}
                    <Tag>{t(tool.permission)}</Tag>
                    <div>
                      <Typography.Text type="secondary">
                        {tool.description}
                      </Typography.Text>
                    </div>
                  </>
                }
                extra={
                  tool.serverName &&
                  tool.originalName &&
                  toolControl(tool.serverName, tool.originalName, false)
                }
              />
            )}
          />
        </TabPane>
        <TabPane
          itemKey="disabled"
          tab={t("Disabled tools") + " · " + disabledTools.length}
        >
          <Typography.Text type="secondary">
            {t("Restoring a tool keeps its approval requirements.")}
          </Typography.Text>
          <PagedList
            key={search}
            dataSource={disabledTools}
            emptyContent={empty}
            renderItem={({ serverName, tool }) => (
              <List.Item
                main={"mcp:" + serverName + "/" + tool}
                extra={toolControl(serverName, tool, true)}
              />
            )}
          />
        </TabPane>
      </LineTabs>
    </>
  );
}
