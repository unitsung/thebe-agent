import React, { useEffect, useState } from "react";
import {
  Banner,
  Button,
  IconPlay,
  IconPlus,
  IconRefresh,
  Input,
  Select,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";

interface SecuritySettingsInfo {
  remoteBashAllowed?: boolean;
  sandboxMode?: string;
  isolation?: {
    sandbox?: {
      mode?: string;
    };
  };
}

interface SessionItem {
  thebeSessionId: string;
  title?: string;
}

interface TerminalEntry {
  id: number;
  command: string;
  exitCode: number | null;
  output: string;
  truncated?: boolean;
  error?: string;
  durationMs: number;
  at: string;
}

const PRESET_COMMANDS = [
  { label: "uptime", command: "uptime" },
  { label: "df -h", command: "df -h" },
  { label: "free -h / vm_stat", command: "free -h 2>/dev/null || vm_stat" },
  { label: "ls -la", command: "ls -la" },
];

export function Terminal({
  client,
  bodyProps,
  onOpenSecurity,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenSecurity?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [security, setSecurity] = useState<SecuritySettingsInfo | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionId, setSessionId] = useState<string>("");
  const [command, setCommand] = useState("");
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<TerminalEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refreshState() {
    setError(null);
    try {
      const [sec, sess] = await Promise.all([
        client.getSecuritySettings() as Promise<SecuritySettingsInfo>,
        client.listSessions(),
      ]);
      setSecurity(sec);
      setSessions(sess.sessions ?? []);
      setSessionId((prev) => prev || sess.sessions?.[0]?.thebeSessionId || "");
    } catch (err) {
      setError(connectionError(err));
    }
  }

  useEffect(() => {
    void refreshState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ensureSession(): Promise<string> {
    if (sessionId) return sessionId;
    const created = await client.createSession("Web Terminal");
    const newId = created.thebeSessionId;
    setSessions((prev) => [
      { thebeSessionId: newId, title: "Web Terminal" },
      ...prev,
    ]);
    setSessionId(newId);
    return newId;
  }

  async function execute(cmdRaw: string) {
    const trimmed = cmdRaw.trim();
    if (!trimmed || running) return;
    setRunning(true);
    setError(null);
    const started = performance.now();
    try {
      const sid = await ensureSession();
      const res = (await client.runSessionBash(sid, trimmed)) as {
        exitCode: number | null;
        cancelled?: boolean;
        output?: string;
        truncated?: boolean;
      };
      setHistory((prev) => [
        {
          id: Date.now(),
          command: trimmed,
          exitCode: res.exitCode ?? 0,
          output: res.output ?? "",
          truncated: res.truncated,
          durationMs: Math.round(performance.now() - started),
          at: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      setCommand("");
    } catch (err) {
      const msg = connectionError(err);
      setHistory((prev) => [
        {
          id: Date.now(),
          command: trimmed,
          exitCode: null,
          output: "",
          error: msg,
          durationMs: Math.round(performance.now() - started),
          at: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
    } finally {
      setRunning(false);
    }
  }

  const bashAllowed = security?.remoteBashAllowed !== false;

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <div>
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {t("受控终端")}
          </Typography.Title>
          <Typography.Text type="tertiary" size="small">
            {t(
              "复用会话 bash 执行边界（受安全策略、命令风险拦截与审计哈希约束）"
            )}
          </Typography.Text>
        </div>

        <Space wrap>
          {(security?.isolation?.sandbox?.mode ?? security?.sandboxMode) ? (
            <Tag size="small" color="blue">
              {t("沙盒")}:{" "}
              {security?.isolation?.sandbox?.mode ?? security?.sandboxMode}
            </Tag>
          ) : null}
          <Tag size="small" color={bashAllowed ? "green" : "red"}>
            {bashAllowed ? t("远程命令已开启") : t("远程命令未开启")}
          </Tag>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => void refreshState()}
          >
            {t("刷新")}
          </Button>
        </Space>
      </div>

      {!bashAllowed ? (
        <Banner
          type="warning"
          style={{ marginBottom: 12 }}
          description={
            <Space vertical align="start" spacing={6}>
              <Typography.Text>
                {t(
                  "当前主机未启用远程终端命令执行（THEBE_REMOTE_BASH_ALLOWED）。请在主机环境变量启用后重启 Core，或在「安全与边界」查看当前策略。"
                )}
              </Typography.Text>
              {onOpenSecurity ? (
                <Button size="small" onClick={() => onOpenSecurity()}>
                  {t("查看安全与边界设置")}
                </Button>
              ) : null}
            </Space>
          }
        />
      ) : null}

      {error ? (
        <Banner
          type="danger"
          style={{ marginBottom: 12 }}
          description={error}
        />
      ) : null}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <Select
          style={{ minWidth: 220 }}
          value={sessionId}
          placeholder={t("选择或自动创建会话")}
          optionList={sessions.map((s) => ({
            value: s.thebeSessionId,
            label: s.title || s.thebeSessionId.slice(0, 12),
          }))}
          onChange={(v) => setSessionId(String(v))}
        />
        <Button
          size="small"
          icon={<IconPlus />}
          onClick={() => {
            void (async () => {
              const created = await client.createSession("Web Terminal");
              setSessions((prev) => [
                {
                  thebeSessionId: created.thebeSessionId,
                  title: "Web Terminal",
                },
                ...prev,
              ]);
              setSessionId(created.thebeSessionId);
            })();
          }}
        >
          {t("新建终端会话")}
        </Button>
        {PRESET_COMMANDS.map((preset) => (
          <Button
            key={preset.label}
            size="small"
            type="tertiary"
            disabled={!bashAllowed || running}
            onClick={() => void execute(preset.command)}
          >
            {preset.label}
          </Button>
        ))}
        {history.length > 0 ? (
          <Button size="small" type="tertiary" onClick={() => setHistory([])}>
            {t("清空记录")}
          </Button>
        ) : null}
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <Input
          value={command}
          onChange={setCommand}
          placeholder={t("输入 NAS 检查命令，回车执行（高危命令会被自动拒绝）")}
          disabled={!bashAllowed || running}
          onEnterPress={() => void execute(command)}
        />
        <Button
          type="primary"
          icon={<IconPlay />}
          loading={running}
          disabled={!bashAllowed || !command.trim()}
          onClick={() => void execute(command)}
        >
          {t("执行")}
        </Button>
      </div>

      <div style={{ display: "grid", gap: 10 }}>
        {history.map((item) => (
          <div
            key={item.id}
            style={{
              padding: 12,
              borderRadius: 10,
              border: "1px solid var(--semi-color-border)",
              background: "#0b1120",
              color: "#e2e8f0",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                gap: 8,
              }}
            >
              <span style={{ color: "#38bdf8", fontWeight: 600 }}>
                $ {item.command}
              </span>
              <Space>
                <Tag
                  size="small"
                  color={
                    item.error ? "red" : item.exitCode === 0 ? "green" : "amber"
                  }
                >
                  {item.error
                    ? t("已拦截 / 失败")
                    : `exit ${item.exitCode ?? "?"}`}
                </Tag>
                {item.truncated ? (
                  <Tag size="small" color="amber">
                    truncated
                  </Tag>
                ) : null}
                <span style={{ color: "#94a3b8" }}>{item.durationMs}ms</span>
                <span style={{ color: "#64748b" }}>{item.at}</span>
              </Space>
            </div>
            {item.error ? (
              <div style={{ color: "#fca5a5", whiteSpace: "pre-wrap" }}>
                {item.error}
              </div>
            ) : (
              <pre
                style={{
                  margin: 0,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  lineHeight: 1.5,
                  color: "#e2e8f0",
                }}
              >
                {item.output || t("(无输出)")}
              </pre>
            )}
          </div>
        ))}
      </div>
    </SemiSurface>
  );
}
