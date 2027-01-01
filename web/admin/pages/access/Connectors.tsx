import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Table,
  Tag,
} from "@douyinfe/semi-ui-19";
import { IconKey, IconCopy, IconSearch } from "@douyinfe/semi-icons";
import type {
  AdminAction,
  AdminApi,
  OAuthConnection,
} from "../../shared/types.ts";
import { expiryDelay, pathName, when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

export function Connectors({
  enabled,
  connections,
  apiCall,
  action,
  busy,
}: {
  enabled: boolean;
  connections: OAuthConnection[] | null;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [pairing, setPairing] = useState<{
    code: string;
    expiresAt: string;
    issuer?: string;
    resource?: string;
  } | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (!pairing) return;
    const delay = expiryDelay(pairing.expiresAt);
    if (delay === undefined) return;
    const timer = window.setTimeout(() => setPairing(null), delay);
    return () => window.clearTimeout(timer);
  }, [pairing]);
  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy manually");
    }
  }
  const [search, setSearch] = useState("");

  const visibleConnections = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return connections?.filter((connection) => {
      const name = String(
        connection.clientName ?? connection.clientId ?? t("Connector")
      );
      const scopes = Array.isArray(connection.scopes)
        ? connection.scopes.join(" ")
        : "";
      return (
        !normalized ||
        `${name} ${scopes}`.toLocaleLowerCase().includes(normalized)
      );
    });
  }, [connections, search, t]);

  async function issueCode() {
    await action(
      async () => {
        const data = await apiCall("/v1/oauth/pairing-code", "POST", {});
        if (
          typeof data.code !== "string" ||
          !data.code ||
          typeof data.expiresAt !== "string" ||
          !expiryDelay(data.expiresAt)
        )
          throw new Error(t("Invalid pairing code"));
        setCopyStatus("");
        setPairing({
          code: data.code,
          expiresAt: data.expiresAt,
          issuer: typeof data.issuer === "string" ? data.issuer : undefined,
          resource:
            typeof data.resource === "string" ? data.resource : undefined,
        });
      },
      t("One time pairing code issued"),
      false
    );
  }

  const columns = [
    {
      title: t("Connector"),
      dataIndex: "clientName",
      render: (_value: unknown, connection: OAuthConnection) => (
        <span className="row-primary">
          {String(
            connection.clientName ?? connection.clientId ?? t("Connector")
          )}
        </span>
      ),
    },
    {
      title: t("Scopes"),
      dataIndex: "scopes",
      render: (_value: unknown, connection: OAuthConnection) =>
        Array.isArray(connection.scopes) ? connection.scopes.join(", ") : "—",
    },
    {
      title: t("Expires"),
      dataIndex: "expiresAt",
      render: (_value: unknown, connection: OAuthConnection) => (
        <Tag color="grey">{when(connection.expiresAt, language)}</Tag>
      ),
    },
    {
      title: t("Actions"),
      dataIndex: "id",
      width: 140,
      render: (_value: unknown, connection: OAuthConnection) => (
        <Button
          size="small"
          theme="borderless"
          type="danger"
          disabled={busy}
          onClick={() =>
            Modal.confirm({
              title: t("Revoke this connector grant?"),
              content: String(
                connection.clientName ?? connection.clientId ?? t("Connector")
              ),
              okText: t("Revoke"),
              cancelText: t("Cancel"),
              okType: "danger",
              onOk: () =>
                action(
                  () =>
                    apiCall(
                      `/v1/oauth/connections/${pathName(String(connection.id))}`,
                      "DELETE"
                    ),
                  t("Connector revoked")
                ),
            })
          }
        >
          {t("Revoke")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <Card title={t("External connector pairing")}>
        <p>
          {t("Issue a one time code for the configured HTTPS OAuth issuer.")}
        </p>
        {enabled ? (
          <Button
            type="primary"
            theme="solid"
            disabled={busy}
            icon={<IconKey />}
            onClick={() => void issueCode()}
          >
            {t("Issue pairing code")}
          </Button>
        ) : (
          <Tag color="orange">
            {t("OAuth issuer is not configured for this server.")}
          </Tag>
        )}
        {pairing && (
          <Modal
            visible
            title={t("One time pairing code")}
            width="min(440px,95vw)"
            footer={null}
            onCancel={() => setPairing(null)}
          >
            <div className="pair-code-block">
              <strong>{pairing.code}</strong>
              <Button
                icon={<IconCopy />}
                onClick={() => void copyCode(pairing.code)}
              >
                {t("Copy code")}
              </Button>
              <span role="status">{t(copyStatus)}</span>
              {pairing.issuer && (
                <span>
                  {t("Issuer")} · {pairing.issuer}
                </span>
              )}
              {pairing.resource && (
                <span>
                  {t("Resource")} · {pairing.resource}
                </span>
              )}
              <span>
                {t("Expires")}: {when(pairing.expiresAt, language)}
              </span>
            </div>
          </Modal>
        )}
      </Card>
      {enabled && connections === null && (
        <Empty description={t("Unavailable")} />
      )}
      {connections && visibleConnections && (
        <>
          <div className="toolbar">
            <div>
              <span>
                {t("Total")}: {visibleConnections.length}
              </span>
            </div>
            <Input
              prefix={<IconSearch aria-hidden="true" />}
              showClear
              value={search}
              placeholder={t("Search connectors or scopes")}
              onChange={setSearch}
              aria-label={t("Search connectors or scopes")}
            />
          </div>
          <div className="table-wrap">
            <Table
              showHeader={visibleConnections.length > 0}
              scroll={
                visibleConnections.length
                  ? { x: "max(100%, 680px)" }
                  : undefined
              }
              rowKey="id"
              columns={columns}
              dataSource={visibleConnections}

              pagination={
                visibleConnections.length > 10 ? { pageSize: 10 } : false
              }
              empty={
                <Empty
                  description={
                    connections.length
                      ? t("No matching items")
                      : t("No active connector grants.")
                  }
                />
              }
            />
          </div>
        </>
      )}
    </>
  );
}
