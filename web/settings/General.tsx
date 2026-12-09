import React, { useEffect, useState } from "react";
import {
  Button,
  Input,
  Radio,
  RadioGroup,
  Select,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { useI18n, type Locale } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { confirmDialog } from "../semi/confirm.tsx";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  Switch,
  useAction,
  useLoader,
} from "./ui.tsx";

const PERMISSION_OPTIONS = [
  {
    value: "plan",
    label: "只读规划",
    extra: "仅浏览和分析信息，不修改文件或执行写入命令。",
  },
  {
    value: "manual",
    label: "逐项审批",
    extra: "每次涉及文件改动或命令执行前都会请求确认。",
  },
  {
    value: "acceptEdits",
    label: "工作区自动放行",
    extra: "工作区内的文件修改与沙箱受控命令自动执行，高风险操作仍需确认。",
  },
  {
    value: "bypassPermissions",
    label: "完全放行",
    extra: "跳过此 Core 的工具审批与沙箱限制。",
  },
];

interface AgentSettings {
  instructions?: string;
  mutable?: string[];
  autoCompact?: boolean;
  autoSummaryDelayMs: number;
  autoSummary?: boolean;
  sandboxEnabled?: boolean;
  sandboxAllowedDomains?: string[];
  sandboxDeniedDomains?: string[];
  workspacePath?: string;
  outputDirectory?: string;
  maxSubagentConcurrency?: number;
  maxSubagentsPerParent?: number;
  sources?: Record<string, string>;
  [key: string]: unknown;
}

const SETTING_SOURCE_LABEL: Record<string, string> = {
  configured: "已配置",
  default: "默认值",
  environment: "环境变量",
  derived: "派生",
};

function parseDomainLines(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\n,]/)
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ];
}

interface PermissionSettings {
  mode: string;
  [key: string]: unknown;
}

interface HealthInfo {
  runtimeId?: string;
  [key: string]: unknown;
}

interface PersonaData {
  mbti?: Array<{
    code: string;
    nameZh: string;
    nameEn: string;
    summaryZh: string;
    summaryEn: string;
    promptZh: string;
    promptEn: string;
  }>;
  templates?: Array<{
    id: string;
    nameZh: string;
    nameEn: string;
    descriptionZh: string;
    descriptionEn: string;
    promptZh: string;
    promptEn: string;
  }>;
}

export function GeneralTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { locale, setLocale, t } = useI18n();
  const settingsLoader = useLoader<AgentSettings>(() =>
    client.getAgentSettings()
  );
  const permLoader = useLoader<PermissionSettings>(() =>
    client.getPermissionSettings()
  );
  const health = useLoader<HealthInfo>(() => client.health());
  const personasLoader = useLoader<PersonaData>(() => client.listPersonas());
  const action = useAction();
  const [instructions, setInstructions] = useState("");
  const [dirtyInstructions, setDirtyInstructions] = useState(false);
  const [summaryDelay, setSummaryDelay] = useState<string | null>(null);
  const [allowedDomainsDraft, setAllowedDomainsDraft] = useState<string | null>(
    null
  );
  const [deniedDomainsDraft, setDeniedDomainsDraft] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (settingsLoader.status === "ready" && !dirtyInstructions) {
      setInstructions(settingsLoader.data?.instructions ?? "");
    }
  }, [settingsLoader.status, settingsLoader.data, dirtyInstructions]);

  async function patchAgent(
    patch: Record<string, unknown>,
    okMessage = t("已保存")
  ) {
    const result = await action.run(
      () => client.patchAgentSettings(patch),
      okMessage
    );
    if (result.ok && result.result) {
      settingsLoader.setData(result.result);
    }
    return result;
  }

  async function changePermission(mode: string) {
    if (
      mode === "bypassPermissions" &&
      !(await confirmDialog({
        title: t("允许此 Core 跳过工具审批和沙箱？"),
        okText: t("确认允许"),
        cancelText: t("取消"),
      }))
    )
      return;
    const result = await action.run(
      () => client.patchPermissionSettings(mode),
      t("权限策略已更新")
    );
    if (result.ok && result.result) {
      permLoader.setData(result.result);
    }
  }

  async function saveDelay(event: React.FormEvent) {
    event.preventDefault();
    const seconds = Number(summaryDelay);
    if (!Number.isInteger(seconds) || seconds < 60 || seconds > 900) {
      action.fail(t("摘要等待时间应为 60 到 900 秒之间的整数。"));
      return;
    }
    const result = await patchAgent(
      { autoSummaryDelayMs: seconds * 1000 },
      t("已更新摘要等待时间")
    );
    if (result.ok) setSummaryDelay(null);
  }

  const instructionBytes = new TextEncoder().encode(instructions).length;

  async function toggleSandbox(next: boolean) {
    if (
      !next &&
      !(await confirmDialog({
        title: t("关闭系统沙箱隔离？"),
        content: t("关闭后，助手执行命令时将不再受文件系统与网络边界限制。"),
        okText: t("确认关闭"),
        cancelText: t("取消"),
      }))
    ) {
      return;
    }
    await patchAgent({ sandboxEnabled: next }, t("已更新沙箱设置"));
  }

  async function saveInstructions(event: React.FormEvent) {
    event.preventDefault();
    if (instructionBytes > 4096) {
      action.fail(t("常驻指令不能超过 4096 字节。"));
      return;
    }
    const result = await patchAgent({ instructions }, t("常驻指令已保存"));
    if (result.ok) setDirtyInstructions(false);
  }

  async function saveNetworkPolicy(event: React.FormEvent) {
    event.preventDefault();
    const patch: Record<string, unknown> = {};
    if (allowedDomainsDraft !== null) {
      patch.sandboxAllowedDomains = parseDomainLines(allowedDomainsDraft);
    }
    if (deniedDomainsDraft !== null) {
      patch.sandboxDeniedDomains = parseDomainLines(deniedDomainsDraft);
    }
    if (Object.keys(patch).length === 0) return;
    const result = await patchAgent(patch, t("沙箱网络策略已保存"));
    if (result.ok) {
      setAllowedDomainsDraft(null);
      setDeniedDomainsDraft(null);
    }
  }

  function applyPromptSnippet(snippet: string, mode: "replace" | "append") {
    const next =
      mode === "append" && instructions.trim()
        ? `${instructions.trim()}\n\n${snippet}`
        : snippet;
    setInstructions(next);
    setDirtyInstructions(true);
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Section
        title={t("界面语言")}
        hint={t("选择管理界面的显示语言，选择会保存在此浏览器。")}
      >
        <RadioGroup
          type="button"
          value={locale}
          onChange={(event) => setLocale(event.target.value as Locale)}
        >
          <Radio value="zh">{t("中文")}</Radio>
          <Radio value="en">English</Radio>
        </RadioGroup>
      </Section>
      <Section
        title={t("助手行为")}
        hint={t("调整对话压缩、会话摘要与运行隔离选项。")}
      >
        <Loaded loader={settingsLoader} label={t("助手设置")}>
          {(data) => {
            const mutable = new Set(data.mutable ?? []);
            const dsh = health.data?.runtimeId === "deepseek-harness";
            return (
              <>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>
                      {t("自动压缩上下文")}
                    </Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {dsh
                        ? t(
                            "DeepSeek Harness 管理自己的上下文。此设置由 Pi 使用。"
                          )
                        : t("对话较长时自动整理早期内容，节省上下文窗口。")}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.autoCompact)}
                    label={t("自动压缩上下文")}
                    disabled={dsh || action.busy || !mutable.has("autoCompact")}
                    onChange={(next) =>
                      void patchAgent(
                        { autoCompact: next },
                        t("已更新上下文设置")
                      )
                    }
                  />
                </div>
                <form className="st-form" onSubmit={saveDelay}>
                  <Field
                    label={t("摘要等待时间（秒）")}
                    hint={t("会话空闲后等待 60 到 900 秒再生成摘要。")}
                  >
                    <Input
                      aria-label={t("摘要等待时间（秒）")}
                      inputMode="numeric"
                      value={
                        summaryDelay ?? String(data.autoSummaryDelayMs / 1000)
                      }
                      disabled={
                        action.busy || !mutable.has("autoSummaryDelayMs")
                      }
                      onChange={(next) => setSummaryDelay(next)}
                    />
                  </Field>
                  <Button
                    htmlType="submit"
                    disabled={
                      action.busy ||
                      summaryDelay === null ||
                      !mutable.has("autoSummaryDelayMs")
                    }
                  >
                    {t("保存等待时间")}
                  </Button>
                </form>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>
                      {t("自动生成会话摘要")}
                    </Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {t("对话静置后自动提炼摘要，方便日后回顾。")}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.autoSummary)}
                    label={t("自动生成会话摘要")}
                    disabled={action.busy || !mutable.has("autoSummary")}
                    onChange={(next) =>
                      void patchAgent(
                        { autoSummary: next },
                        t("已更新摘要设置")
                      )
                    }
                  />
                </div>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>
                      {t("系统沙箱隔离")}
                    </Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {t("限制命令执行时的文件系统与网络访问边界。")}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.sandboxEnabled)}
                    label={t("系统沙箱隔离")}
                    disabled={action.busy || !mutable.has("sandboxEnabled")}
                    onChange={(next) => void toggleSandbox(next)}
                  />
                </div>
                <form className="st-form" onSubmit={saveInstructions}>
                  {personasLoader.status === "ready" && personasLoader.data ? (
                    <Field
                      label={t("Octop 人格与提示词预设")}
                      hint={t(
                        "选择 MBTI 人格风格或 NAS/Office 场景提示词模板，一键追加或替换下方常驻指令。"
                      )}
                    >
                      <div className="st-stack" style={{ gap: 8 }}>
                        <Select
                          style={{ width: "100%" }}
                          placeholder={t("选择场景提示词模板（点击即应用）")}
                          disabled={action.busy || !mutable.has("instructions")}
                          optionList={(personasLoader.data.templates ?? []).map(
                            (tpl) => ({
                              value: tpl.id,
                              label: locale === "en" ? tpl.nameEn : tpl.nameZh,
                            })
                          )}
                          onChange={(val) => {
                            const tpl = (
                              personasLoader.data?.templates ?? []
                            ).find((x) => x.id === String(val));
                            if (tpl) {
                              applyPromptSnippet(
                                locale === "en" ? tpl.promptEn : tpl.promptZh,
                                "replace"
                              );
                            }
                          }}
                        />
                        <Space wrap>
                          {(personasLoader.data.mbti ?? []).map((m) => (
                            <Tag
                              key={m.code}
                              size="small"
                              color="blue"
                              type="light"
                              style={{ cursor: "pointer" }}
                              onClick={() =>
                                applyPromptSnippet(
                                  locale === "en" ? m.promptEn : m.promptZh,
                                  "append"
                                )
                              }
                            >
                              {m.code} · {locale === "en" ? m.nameEn : m.nameZh}
                            </Tag>
                          ))}
                        </Space>
                      </div>
                    </Field>
                  ) : null}
                  <Field
                    label={t("常驻指令")}
                    hint={`${t(
                      "附加到每次对话中的偏好说明，如回复风格或工作习惯。"
                    )} (${instructionBytes} / 4096 bytes)`}
                  >
                    <TextArea
                      autosize={{ minRows: 3, maxRows: 8 }}
                      value={instructions}
                      disabled={action.busy || !mutable.has("instructions")}
                      placeholder={t(
                        "例如：优先用简洁中文回复，涉及系统修改前先列出方案…"
                      )}
                      onChange={(next) => {
                        setInstructions(next);
                        setDirtyInstructions(true);
                      }}
                    />
                  </Field>
                  <div className="st-actions">
                    <Button
                      htmlType="submit"
                      theme="solid"
                      type="primary"
                      disabled={
                        action.busy ||
                        !dirtyInstructions ||
                        instructionBytes > 4096 ||
                        !mutable.has("instructions")
                      }
                    >
                      {t("保存指令")}
                    </Button>
                  </div>
                </form>
              </>
            );
          }}
        </Loaded>
      </Section>

      <Section
        title={t("工具审批策略")}
        hint={t("控制助手在调用修改文件或运行命令等工具时的确认级别。")}
      >
        <Loaded loader={permLoader} label={t("审批策略")}>
          {(data) => (
            <RadioGroup
              direction="vertical"
              value={data.mode}
              disabled={action.busy}
              onChange={(event) => void changePermission(event.target.value)}
            >
              {PERMISSION_OPTIONS.map((option) => (
                <Radio
                  key={option.value}
                  value={option.value}
                  extra={t(option.extra)}
                >
                  {t(option.label)}
                </Radio>
              ))}
            </RadioGroup>
          )}
        </Loaded>
      </Section>

      <Section
        title={t("沙箱网络策略")}
        hint={t("管理沙箱命令可访问或拒绝的域名列表，每行一个主机名或域名。")}
      >
        <Loaded loader={settingsLoader} label={t("沙箱网络策略")}>
          {(data) => {
            const mutable = new Set(data.mutable ?? []);
            const canAllow = mutable.has("sandboxAllowedDomains");
            const canDeny = mutable.has("sandboxDeniedDomains");
            const allowedValue =
              allowedDomainsDraft ??
              (data.sandboxAllowedDomains ?? []).join("\n");
            const deniedValue =
              deniedDomainsDraft ??
              (data.sandboxDeniedDomains ?? []).join("\n");
            const dirty =
              allowedDomainsDraft !== null || deniedDomainsDraft !== null;
            return (
              <form className="st-form" onSubmit={saveNetworkPolicy}>
                <div className="st-form-row">
                  <Field
                    label={t("允许的域名")}
                    hint={t("沙箱内的命令可直接连接这些域名。")}
                  >
                    <TextArea
                      autosize={{ minRows: 3, maxRows: 8 }}
                      value={allowedValue}
                      disabled={action.busy || !canAllow}
                      placeholder={t("例如：registry.npmjs.org")}
                      onChange={(next) => setAllowedDomainsDraft(next)}
                    />
                  </Field>
                  <Field
                    label={t("拒绝的域名")}
                    hint={t("命中拒绝列表的域名会在请求前直接拦截。")}
                  >
                    <TextArea
                      autosize={{ minRows: 3, maxRows: 8 }}
                      value={deniedValue}
                      disabled={action.busy || !canDeny}
                      placeholder={t("例如：internal.example.local")}
                      onChange={(next) => setDeniedDomainsDraft(next)}
                    />
                  </Field>
                </div>
                <div className="st-actions">
                  <Button
                    htmlType="submit"
                    theme="solid"
                    type="primary"
                    disabled={action.busy || !dirty || (!canAllow && !canDeny)}
                  >
                    {t("保存网络策略")}
                  </Button>
                  {dirty ? (
                    <Button
                      onClick={() => {
                        setAllowedDomainsDraft(null);
                        setDeniedDomainsDraft(null);
                      }}
                    >
                      {t("重置")}
                    </Button>
                  ) : null}
                </div>
              </form>
            );
          }}
        </Loaded>
      </Section>

      <Section
        title={t("运行参数概览")}
        hint={t("由 Core 启动配置或环境变量决定的只读运行参数。")}
      >
        <Loaded loader={settingsLoader} label={t("运行参数")}>
          {(data) => {
            const sources = data.sources ?? {};
            const sourceText = (key: string) =>
              sources[key]
                ? t(SETTING_SOURCE_LABEL[sources[key]] ?? sources[key])
                : "—";
            return (
              <dl className="st-facts">
                <dt>{t("工作区目录")}</dt>
                <dd>
                  <code>{data.workspacePath || "—"}</code>{" "}
                  <span className="st-muted">
                    ({sourceText("workspacePath")})
                  </span>
                </dd>
                <dt>{t("输出目录")}</dt>
                <dd>
                  <code>{data.outputDirectory || "—"}</code>{" "}
                  <span className="st-muted">
                    ({sourceText("outputDirectory")})
                  </span>
                </dd>
                <dt>{t("子代理最大并发")}</dt>
                <dd>
                  {data.maxSubagentConcurrency ?? "—"}{" "}
                  <span className="st-muted">
                    ({sourceText("maxSubagentConcurrency")})
                  </span>
                </dd>
                <dt>{t("单会话子代理上限")}</dt>
                <dd>
                  {data.maxSubagentsPerParent ?? "—"}{" "}
                  <span className="st-muted">
                    ({sourceText("maxSubagentsPerParent")})
                  </span>
                </dd>
              </dl>
            );
          }}
        </Loaded>
      </Section>
    </div>
  );
}
