import React, { useState } from "react";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import { formatDateTime, useI18n } from "../i18n/index.ts";
import {
  Banner,
  Button,
  Card,
  Empty,
  IconCopy,
  IconLink,
  IconRefresh,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import {
  ConfirmButton,
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";

interface PairingCode {
  code: string;
  expiresAt?: string;
  issuer?: string;
  resource?: string;
}

interface OAuthConnection {
  id: string;
  clientName?: string;
  clientId?: string;
  refreshToken?: string;
  expiresAt?: string;
  createdAt?: string;
  scopes?: string[];
}

interface OAuthConnectionsPayload {
  connections?: OAuthConnection[];
}

function formatTimestamp(value: string | undefined): string {
  if (!value) return "—";
  const formatted = formatDateTime(value);
  return formatted || value;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function PairingSection({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [issued, setIssued] = useState<PairingCode | null>(null);
  const [copied, setCopied] = useState(false);

  async function issue() {
    setCopied(false);
    const result = await action.run(() => client.issuePairingCode());
    if (result.ok) setIssued(result.result);
  }

  async function copy() {
    if (!issued?.code) return;
    const ok = await copyText(issued.code);
    setCopied(ok);
    if (!ok) action.fail(t("浏览器不允许写入剪贴板，请手动复制配对码"));
  }

  return (
    <Section
      title={t("生成配对码")}
      hint={t(
        "为外部 MCP 客户端签发一次性授权码。配对码在有效期内只能使用一次。"
      )}
      actions={
        <Button
          theme="solid"
          type="primary"
          size="small"
          icon={<IconLink />}
          loading={action.busy}
          onClick={() => void issue()}
        >
          {t("生成配对码")}
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      {issued ? (
        <div className="st-pairing-card">
          <div className="st-pairing-code" aria-label={t("配对码")}>
            {issued.code}
          </div>
          <Typography.Text type="tertiary" size="small">
            {t("有效期至 {time}", {
              time: formatTimestamp(issued.expiresAt),
            })}
          </Typography.Text>
          {issued.issuer ? (
            <Typography.Text type="tertiary" size="small" className="st-mono">
              {t("Issuer: {value}", { value: issued.issuer })}
            </Typography.Text>
          ) : null}
          {issued.resource ? (
            <Typography.Text type="tertiary" size="small" className="st-mono">
              {t("Resource: {value}", { value: issued.resource })}
            </Typography.Text>
          ) : null}
          <Space>
            <Button
              size="small"
              icon={<IconCopy />}
              onClick={() => void copy()}
            >
              {copied ? t("已复制") : t("复制配对码")}
            </Button>
            <Button size="small" onClick={() => setIssued(null)}>
              {t("收起")}
            </Button>
          </Space>
        </div>
      ) : (
        <Typography.Text type="tertiary" size="small">
          {t("生成后把配对码填入客户端的 OAuth 授权页。终端里也可以使用")}
          <code className="st-code">/pair</code>。
        </Typography.Text>
      )}
    </Section>
  );
}

function ConnectionsSection({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<OAuthConnectionsPayload>(() =>
    client.listOAuthConnections()
  );
  const action = useAction();

  async function revoke(connection: OAuthConnection) {
    const result = await action.run(
      () => client.revokeOAuthConnection(connection.id),
      t("已撤销「{name}」", {
        name: connection.clientName || connection.id,
      })
    );
    if (result.ok) void loader.reload();
  }

  return (
    <Section
      title={t("已授权的 MCP 连接")}
      hint={t("撤销后客户端需要重新用配对码授权才能访问。")}
      actions={
        <Button
          size="small"
          icon={<IconRefresh />}
          loading={loader.status === "loading"}
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label={t("授权连接")}>
        {(data) => {
          const connections = data.connections ?? [];
          if (connections.length === 0) {
            return <Empty description={t("还没有已授权的 MCP 连接。")} />;
          }
          return (
            <div className="st-stack">
              {connections.map((connection) => (
                <Card key={connection.id} bodyStyle={{ padding: "12px 16px" }}>
                  <div className="st-item" style={{ padding: 0, borderTop: 0 }}>
                    <div className="st-item-main">
                      <div className="st-item-title">
                        <Typography.Text strong>
                          {connection.clientName || connection.clientId}
                        </Typography.Text>
                        {connection.refreshToken ? (
                          <Tag color="green" type="light" size="small">
                            {t("可续期")}
                          </Tag>
                        ) : null}
                        {connection.expiresAt ? (
                          <Tag color="grey" type="light" size="small">
                            {t("过期 {time}", {
                              time: formatTimestamp(connection.expiresAt),
                            })}
                          </Tag>
                        ) : null}
                      </div>
                      <Typography.Text type="tertiary" size="small">
                        {t("授权于 {time}", {
                          time: formatTimestamp(connection.createdAt),
                        })}
                      </Typography.Text>
                      <Space wrap>
                        {(connection.scopes ?? []).map((scope) => (
                          <Tag
                            key={scope}
                            type="light"
                            size="small"
                            color="blue"
                          >
                            {scope}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                    <div className="st-item-actions">
                      <ConfirmButton
                        label={t("撤销")}
                        confirmLabel={t("确认撤销")}
                        disabled={action.busy}
                        onConfirm={() => void revoke(connection)}
                      />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          );
        }}
      </Loaded>
    </Section>
  );
}

export function OAuthTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const probe = useLoader<OAuthConnectionsPayload>(() =>
    client.listOAuthConnections()
  );
  const probeError = probe.error as { status?: number } | null;
  const disabled =
    probe.status === "error" &&
    (probeError?.status === 404 || probeError?.status === 503);

  if (disabled) {
    return (
      <div className="st-stack">
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="info"
          description={t(
            "此 Core 未启用 MCP OAuth。设置 THEBE_OAUTH_ISSUER 并重启后，可在这里生成配对码和管理授权连接。"
          )}
        />
      </div>
    );
  }

  if (probe.status === "loading") {
    return (
      <div className="st-stack">
        <Loaded loader={probe} label={t("配对与连接")}>
          {() => null}
        </Loaded>
      </div>
    );
  }

  if (probe.status === "forbidden" || probe.status === "error") {
    return (
      <Banner
        fullMode={false}
        bordered
        closeIcon={null}
        type="danger"
        description={connectionError(probe.error)}
      />
    );
  }

  return (
    <div className="st-stack">
      <PairingSection client={client} />
      <ConnectionsSection client={client} />
    </div>
  );
}
