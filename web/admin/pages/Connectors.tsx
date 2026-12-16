import { useMemo, useState } from "react";
import { Button, Card, Input, Modal, Table, Tag } from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type { AdminAction, AdminApi, Json } from "../shared/types.ts";
import { pathName, when } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

export function Connectors({
  enabled,
  connections,
  apiCall,
  action,
  busy,
  setError,
}: {
  enabled: boolean;
  connections: Json[] | null;
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  setError: (value: string) => void;
}) {
  const { t, language } = useAdminLocale();
  const [pairing, setPairing] = useState<Json | null>(null);
  const [search, setSearch] = useState("");

  const visibleConnections = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return connections?.filter((connection) => {
      const name = String(
        connection.clientName ?? connection.clientId ?? "Connector"
      );
      const scopes = Array.isArray(connection.scopes)
        ? connection.scopes.join(" ")
        : "";
      return (
        !normalized ||
        `${name} ${scopes}`.toLocaleLowerCase().includes(normalized)
      );
    });
  }, [connections, search]);

  async function issueCode() {
    setError("");
    await action(
      async () => {
        const data = await apiCall("/v1/oauth/pairing-code", "POST", {});
        setPairing(data);
      },
      t("One time pairing code issued"),
      false
    );
  }

  const columns = [
    {
      title: t("Connector"),
      dataIndex: "clientName",
      render: (_value: unknown, connection: Json) => (
        <span className="row-primary">
          {String(connection.clientName ?? connection.clientId ?? "Connector")}
        </span>
      ),
    },
    {
      title: t("Scopes"),
      dataIndex: "scopes",
      render: (_value: unknown, connection: Json) =>
        Array.isArray(connection.scopes) ? connection.scopes.join(", ") : "—",
    },
    {
      title: t("Expires"),
      dataIndex: "expiresAt",
      render: (_value: unknown, connection: Json) => (
        <Tag color="grey">
          {when(
            typeof connection.expiresAt === "string"
              ? connection.expiresAt
              : undefined,
            language
          )}
        </Tag>
      ),
    },
    {
      title: t("Actions"),
      dataIndex: "id",
      width: 140,
      render: (_value: unknown, connection: Json) => (
        <Button
          size="small"
          theme="borderless"
          type="danger"
          disabled={busy}
          onClick={() =>
            Modal.confirm({
              title: t("Revoke this connector grant?"),
              content: String(
                connection.clientName ?? connection.clientId ?? "Connector"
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
      <Card
        className="admin-card connector-pairing-card"
        title={t("External connector pairing")}
      >
        <p className="card-description">
          {t("Issue a one time code for the configured HTTPS OAuth issuer.")}
        </p>
        {enabled ? (
          <Button
            type="primary"
            theme="solid"
            loading={busy}
            onClick={() => void issueCode()}
          >
            {t("Issue pairing code")}
          </Button>
        ) : (
          <Tag color="orange">
            {t("OAuth issuer is not configured for this Core instance.")}
          </Tag>
        )}
        {pairing && (
          <div className="pair-code-block">
            <span className="pair-code-label">
              {t("One time pairing code")}
            </span>
            <strong>{String(pairing.code ?? "—")}</strong>
            <span>
              {t("Expires")}:{" "}
              {when(
                typeof pairing.expiresAt === "string"
                  ? pairing.expiresAt
                  : undefined,
                language
              )}
            </span>
          </div>
        )}
      </Card>
      {connections && visibleConnections && (
        <>
          <div className="toolbar">
            <div>
              <p>
                {t("Review active OAuth grants and their permission scopes.")}
              </p>
              <span className="toolbar-count">
                {t("Total")}: {visibleConnections.length}
              </span>
            </div>
            <Input
              prefix={<IconSearch />}
              showClear
              value={search}
              placeholder={t("Search connectors or scopes")}
              onChange={setSearch}
              aria-label={t("Search connectors or scopes")}
            />
          </div>
          <div className="table-wrap">
            <Table
              rowKey={(connection) =>
                String(
                  connection?.id ??
                    connection?.clientId ??
                    connection?.clientName
                )
              }
              columns={columns}
              dataSource={visibleConnections}
              loading={busy}
              pagination={{ pageSize: 10 }}
              empty={
                <p className="empty">
                  {connections.length
                    ? t("No matching items")
                    : t("No active connector grants.")}
                </p>
              }
            />
          </div>
        </>
      )}
    </>
  );
}
