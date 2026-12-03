import React, { useState } from "react";
import { connectionError } from "../agent-client.js";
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
} from "../semi/index.js";
import {
  ConfirmButton,
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.jsx";

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function PairingSection({ client }) {
  const action = useAction();
  const [issued, setIssued] = useState(null);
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
    if (!ok) action.fail("浏览器不允许写入剪贴板，请手动复制配对码");
  }

  return (
    <Section
      title="生成配对码"
      hint="为外部 MCP 客户端签发一次性授权码。配对码在有效期内只能使用一次。"
      actions={
        <Button
          theme="solid"
          type="primary"
          size="small"
          icon={<IconLink />}
          loading={action.busy}
          onClick={() => void issue()}
        >
          生成配对码
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      {issued ? (
        <div className="st-pairing-card">
          <div className="st-pairing-code" aria-label="配对码">
            {issued.code}
          </div>
          <Typography.Text type="tertiary" size="small">
            有效期至 {formatTimestamp(issued.expiresAt)}
          </Typography.Text>
          {issued.issuer ? (
            <Typography.Text type="tertiary" size="small" className="st-mono">
              Issuer: {issued.issuer}
            </Typography.Text>
          ) : null}
          {issued.resource ? (
            <Typography.Text type="tertiary" size="small" className="st-mono">
              Resource: {issued.resource}
            </Typography.Text>
          ) : null}
          <Space>
            <Button size="small" icon={<IconCopy />} onClick={() => void copy()}>
              {copied ? "已复制" : "复制配对码"}
            </Button>
            <Button size="small" onClick={() => setIssued(null)}>
              收起
            </Button>
          </Space>
        </div>
      ) : (
        <Typography.Text type="tertiary" size="small">
          生成后把配对码填入客户端的 OAuth 授权页。终端里也可以使用
          <code className="st-code">/pair</code>。
        </Typography.Text>
      )}
    </Section>
  );
}

function ConnectionsSection({ client }) {
  const loader = useLoader(() => client.listOAuthConnections());
  const action = useAction();

  async function revoke(connection) {
    const result = await action.run(
      () => client.revokeOAuthConnection(connection.id),
      `已撤销「${connection.clientName || connection.id}」`
    );
    if (result.ok) void loader.reload();
  }

  return (
    <Section
      title="已授权的 MCP 连接"
      hint="撤销后客户端需要重新用配对码授权才能访问。"
      actions={
        <Button
          size="small"
          icon={<IconRefresh />}
          loading={loader.status === "loading"}
          onClick={() => void loader.reload()}
        >
          刷新
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label="授权连接">
        {(data) => {
          const connections = data.connections ?? [];
          if (connections.length === 0) {
            return <Empty description="还没有已授权的 MCP 连接。" />;
          }
          return (
            <div className="st-stack">
              {connections.map((connection) => (
                <Card
                  key={connection.id}
                  bodyStyle={{ padding: "12px 16px" }}
                >
                  <div className="st-item" style={{ padding: 0, borderTop: 0 }}>
                    <div className="st-item-main">
                      <div className="st-item-title">
                        <Typography.Text strong>
                          {connection.clientName || connection.clientId}
                        </Typography.Text>
                        {connection.refreshToken ? (
                          <Tag color="green" type="light" size="small">
                            可续期
                          </Tag>
                        ) : null}
                        {connection.expiresAt ? (
                          <Tag color="grey" type="light" size="small">
                            过期 {formatTimestamp(connection.expiresAt)}
                          </Tag>
                        ) : null}
                      </div>
                      <Typography.Text type="tertiary" size="small">
                        授权于 {formatTimestamp(connection.createdAt)}
                      </Typography.Text>
                      <Space wrap>
                        {(connection.scopes ?? []).map((scope) => (
                          <Tag key={scope} type="light" size="small" color="blue">
                            {scope}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                    <div className="st-item-actions">
                      <ConfirmButton
                        label="撤销"
                        confirmLabel="确认撤销"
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

export function OAuthTab({ client }) {
  const probe = useLoader(() => client.listOAuthConnections());
  const disabled =
    probe.status === "error" &&
    (probe.error?.status === 404 || probe.error?.status === 503);

  if (disabled) {
    return (
      <div className="st-stack">
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="info"
          description="此 Core 未启用 MCP OAuth。设置 THEBE_OAUTH_ISSUER 并重启后，可在这里生成配对码和管理授权连接。"
        />
      </div>
    );
  }

  if (probe.status === "loading") {
    return (
      <div className="st-stack">
        <Loaded loader={probe} label="配对与连接">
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
