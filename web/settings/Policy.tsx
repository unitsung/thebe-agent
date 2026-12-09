import React, { useEffect, useState } from "react";
import {
  Banner,
  Button,
  IconArrowDown,
  IconArrowUp,
  IconDelete,
  IconPlus,
  IconRefresh,
  Input,
  Progress,
  Radio,
  RadioGroup,
  Select,
  Switch,
  Tag,
  Typography,
} from "../semi/index.ts";
import { formatNumber, useI18n } from "../i18n/index.ts";
import type {
  AgentClient,
  BackgroundBudgetView,
  ModelInfo,
  SourcesSettingsView,
} from "../lib/agent-client.ts";
import { formatTimestamp, localizePausedNotice } from "./model.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";

interface PolicyRule {
  id?: string;
  text: string;
}

interface PolicyData {
  acceptMode: "off" | "observe" | "auto";
  modes?: string[];
  rules: PolicyRule[];
  model?: { providerId: string; modelId: string };
  revision?: number;
  updatedAt?: string;
}

const MODE_OPTIONS: Array<{
  value: "off" | "observe" | "auto";
  label: string;
  extra: string;
}> = [
  {
    value: "off",
    label: "关闭评估",
    extra: "仅记录来源事件，不调用模型进行评估。",
  },
  {
    value: "observe",
    label: "仅观察（推荐）",
    extra: "根据规则评估事件并记录候选决策，但不会自动创建工单。",
  },
  {
    value: "auto",
    label: "自动接管",
    extra: "命中规则且通过门槛的事件会自动创建工单并交给执行器处理。",
  },
];

const MAX_RULES = 20;
const MAX_RULE_LENGTH = 500;

export function PolicyTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<PolicyData>(() => client.getPolicy());
  const modelsLoader = useLoader<ModelInfo[]>(() => client.listModels());
  const action = useAction();

  const [acceptMode, setAcceptMode] = useState<"off" | "observe" | "auto">(
    "observe"
  );
  const [rules, setRules] = useState<string[]>([]);
  const [newRule, setNewRule] = useState("");
  const [modelKey, setModelKey] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const sourcesLoader = useLoader<SourcesSettingsView>(() =>
    client.getSourcesSettings()
  );
  const budgetLoader = useLoader<BackgroundBudgetView>(() =>
    client.getBackgroundBudget()
  );
  const [srcContainerHealth, setSrcContainerHealth] = useState(false);
  const [srcDownloadCompleted, setSrcDownloadCompleted] = useState(false);
  const [srcIntervalSec, setSrcIntervalSec] = useState("60");
  const [evalMaxPerHour, setEvalMaxPerHour] = useState("60");
  const [sourcesDirty, setSourcesDirty] = useState(false);
  const [dailyTokensDraft, setDailyTokensDraft] = useState("1000000");
  const [budgetDirty, setBudgetDirty] = useState(false);

  useEffect(() => {
    if (
      sourcesLoader.status === "ready" &&
      sourcesLoader.data &&
      !sourcesDirty
    ) {
      setSrcContainerHealth(sourcesLoader.data.sources.containerHealth);
      setSrcDownloadCompleted(sourcesLoader.data.sources.downloadCompleted);
      setSrcIntervalSec(
        String(
          Math.max(1, Math.round(sourcesLoader.data.sources.intervalMs / 1000))
        )
      );
      setEvalMaxPerHour(String(sourcesLoader.data.evalMaxPerHour));
    }
  }, [sourcesLoader.status, sourcesLoader.data, sourcesDirty]);

  useEffect(() => {
    if (budgetLoader.status === "ready" && budgetLoader.data && !budgetDirty) {
      setDailyTokensDraft(String(budgetLoader.data.dailyTokens));
    }
  }, [budgetLoader.status, budgetLoader.data, budgetDirty]);

  async function saveSources() {
    const sec = Number(srcIntervalSec);
    const maxHour = Number(evalMaxPerHour);
    if (!Number.isFinite(sec) || sec < 1) {
      action.fail(t("轮询间隔不能少于 1 秒。"));
      return;
    }
    if (!Number.isInteger(maxHour) || maxHour < 0) {
      action.fail(t("每小时最大评估次数必须是不小于 0 的整数。"));
      return;
    }
    const result = await action.run(
      () =>
        client.putSourcesSettings({
          sources: {
            containerHealth: srcContainerHealth,
            downloadCompleted: srcDownloadCompleted,
            intervalMs: Math.round(sec * 1000),
          },
          evalMaxPerHour: maxHour,
        }),
      t("事件源与评估限流已保存，重启后生效")
    );
    if (result.ok && result.result) {
      sourcesLoader.setData(result.result);
      setSourcesDirty(false);
    }
  }

  async function saveBudget() {
    const tokens = Number(dailyTokensDraft);
    if (!Number.isSafeInteger(tokens) || tokens < 0) {
      action.fail(t("每日 Token 预算必须是不小于 0 的整数。"));
      return;
    }
    const result = await action.run(
      () => client.setBackgroundBudget({ dailyTokens: tokens }),
      t("每日后台 Token 预算已更新")
    );
    if (result.ok && result.result) {
      budgetLoader.setData(result.result);
      setBudgetDirty(false);
    }
  }

  useEffect(() => {
    if (loader.status === "ready" && loader.data && !dirty) {
      setAcceptMode(loader.data.acceptMode ?? "observe");
      setRules((loader.data.rules ?? []).map((rule) => rule.text));
      setModelKey(
        loader.data.model
          ? `${loader.data.model.providerId}::${loader.data.model.modelId}`
          : ""
      );
    }
  }, [loader.status, loader.data, dirty]);

  function addRule() {
    const trimmed = newRule.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_RULE_LENGTH) {
      action.fail(
        t("单条规则不能超过 {max} 个字符。", { max: MAX_RULE_LENGTH })
      );
      return;
    }
    if (rules.length >= MAX_RULES) {
      action.fail(t("最多只能配置 {max} 条规则。", { max: MAX_RULES }));
      return;
    }
    if (rules.includes(trimmed)) {
      action.fail(t("该规则已存在。"));
      return;
    }
    setRules((prev) => [...prev, trimmed]);
    setNewRule("");
    setDirty(true);
  }

  function removeRule(index: number) {
    setRules((prev) => prev.filter((_, idx) => idx !== index));
    setDirty(true);
  }

  function moveRule(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    setRules((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item!);
      return next;
    });
    setDirty(true);
  }

  function updateRule(index: number, text: string) {
    setRules((prev) => prev.map((item, idx) => (idx === index ? text : item)));
    setDirty(true);
  }

  async function save() {
    const cleanedRules = rules.map((r) => r.trim()).filter(Boolean);
    if (cleanedRules.some((r) => r.length > MAX_RULE_LENGTH)) {
      action.fail(
        t("单条规则不能超过 {max} 个字符。", { max: MAX_RULE_LENGTH })
      );
      return;
    }
    let modelPayload: { providerId: string; modelId: string } | null = null;
    if (modelKey) {
      const sep = modelKey.indexOf("::");
      if (sep > 0) {
        modelPayload = {
          providerId: modelKey.slice(0, sep),
          modelId: modelKey.slice(sep + 2),
        };
      }
    }
    const result = await action.run(
      () =>
        client.setPolicy({
          acceptMode,
          rules: cleanedRules,
          model: modelPayload,
        }),
      t("自主策略已保存")
    );
    if (result.ok && result.result) {
      loader.setData(result.result as PolicyData);
      setDirty(false);
    }
  }

  const availableModels = modelsLoader.data ?? [];
  const modelOptions = [
    { value: "", label: t("使用主机默认模型") },
    ...availableModels.map((m) => ({
      value: `${m.providerId}::${m.modelId}`,
      label: m.displayName
        ? `${m.displayName} (${m.providerId}/${m.modelId})`
        : `${m.providerId}/${m.modelId}`,
    })),
  ];
  if (modelKey && !modelOptions.some((opt) => opt.value === modelKey)) {
    modelOptions.push({
      value: modelKey,
      label: modelKey.replace("::", "/"),
    });
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label={t("自主策略")}>
        {(data) => {
          const allowedModes = new Set(
            data.modes?.length ? data.modes : ["off", "observe", "auto"]
          );
          return (
            <>
              <Section
                title={t("自主接管模式")}
                hint={t("控制事件评估（Eval）在命中规则后如何处理。")}
                actions={
                  data.updatedAt ? (
                    <Tag type="light">
                      {t("版本 #{rev} · {time}", {
                        rev: data.revision ?? 0,
                        time: formatTimestamp(data.updatedAt),
                      })}
                    </Tag>
                  ) : null
                }
              >
                <RadioGroup
                  direction="vertical"
                  value={acceptMode}
                  disabled={action.busy}
                  onChange={(event) => {
                    setAcceptMode(
                      event.target.value as "off" | "observe" | "auto"
                    );
                    setDirty(true);
                  }}
                >
                  {MODE_OPTIONS.filter((opt) =>
                    allowedModes.has(opt.value)
                  ).map((option) => (
                    <Radio
                      key={option.value}
                      value={option.value}
                      extra={t(option.extra)}
                    >
                      {t(option.label)}
                    </Radio>
                  ))}
                </RadioGroup>
              </Section>

              <Section
                title={t("评估规则（{count}/{max}）", {
                  count: rules.length,
                  max: MAX_RULES,
                })}
                hint={t(
                  "用自然语言描述何时应该接管事件，例如「当媒体服务器容器意外停止时尝试诊断并重启，但凌晨静默」。"
                )}
              >
                <div className="st-row">
                  <Input
                    value={newRule}
                    placeholder={t("输入新规则，最多 500 字符…")}
                    disabled={action.busy || rules.length >= MAX_RULES}
                    onChange={setNewRule}
                    onEnterPress={addRule}
                  />
                  <Button
                    icon={<IconPlus />}
                    onClick={addRule}
                    disabled={
                      action.busy ||
                      !newRule.trim() ||
                      rules.length >= MAX_RULES
                    }
                  >
                    {t("添加规则")}
                  </Button>
                </div>

                {rules.length === 0 ? (
                  <Typography.Text type="tertiary" size="small">
                    {t("尚未配置评估规则。")}
                  </Typography.Text>
                ) : (
                  <ul className="st-list">
                    {rules.map((ruleText, index) => (
                      <li key={index} className="st-item">
                        <div className="st-item-main">
                          <Input
                            value={ruleText}
                            disabled={action.busy}
                            onChange={(val) => updateRule(index, val)}
                          />
                        </div>
                        <div className="st-item-actions">
                          <Button
                            size="small"
                            icon={<IconArrowUp />}
                            disabled={action.busy || index === 0}
                            aria-label={t("上移")}
                            onClick={() => moveRule(index, -1)}
                          />
                          <Button
                            size="small"
                            icon={<IconArrowDown />}
                            disabled={action.busy || index === rules.length - 1}
                            aria-label={t("下移")}
                            onClick={() => moveRule(index, 1)}
                          />
                          <Button
                            size="small"
                            type="danger"
                            icon={<IconDelete />}
                            disabled={action.busy}
                            aria-label={t("删除")}
                            onClick={() => removeRule(index)}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section
                title={t("评估模型")}
                hint={t(
                  "用于评估来源事件的模型；建议使用响应快、成本低的模型。"
                )}
              >
                <Field label={t("选择模型")}>
                  <Select
                    style={{ width: "100%" }}
                    value={modelKey}
                    disabled={action.busy}
                    optionList={modelOptions}
                    onChange={(next) => {
                      setModelKey((next as string) ?? "");
                      setDirty(true);
                    }}
                  />
                </Field>
                <div className="st-actions">
                  <Button
                    theme="solid"
                    type="primary"
                    loading={action.busy}
                    disabled={action.busy || !dirty}
                    onClick={() => void save()}
                  >
                    {t("保存策略")}
                  </Button>
                  {dirty ? (
                    <Button
                      disabled={action.busy}
                      onClick={() => setDirty(false)}
                    >
                      {t("撤销未保存修改")}
                    </Button>
                  ) : null}
                </div>
              </Section>
            </>
          );
        }}
      </Loaded>

      <Section
        title={t("后台事件源与评估限流")}
        hint={t(
          "配置自动巡检触发的事件源与每小时评估上限；修改后需重启 Core 生效。"
        )}
      >
        <Loaded loader={sourcesLoader} label={t("事件源配置")}>
          {(srcData) => (
            <div className="st-form">
              {srcData.envOverridden ? (
                <Tag color="orange" type="light">
                  {t("当前部分参数由环境变量覆盖，保存后仍以环境变量优先。")}
                </Tag>
              ) : null}
              <div className="st-switch-group">
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>
                      {t("容器健康事件源")} (container-health)
                    </Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {t("监控异常退出的容器或健康检查失败事件。")}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={srcContainerHealth}
                    disabled={action.busy}
                    onChange={(next) => {
                      setSrcContainerHealth(next);
                      setSourcesDirty(true);
                    }}
                  />
                </div>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>
                      {t("下载完成事件源")} (download-completed)
                    </Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {t(
                        "监控 qBittorrent / aria2 下载完成事件并触发后续入库规则。"
                      )}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={srcDownloadCompleted}
                    disabled={action.busy}
                    onChange={(next) => {
                      setSrcDownloadCompleted(next);
                      setSourcesDirty(true);
                    }}
                  />
                </div>
              </div>
              <div className="st-form-row">
                <Field label={t("轮询间隔（秒，最小 1）")}>
                  <Input
                    inputMode="numeric"
                    suffix={t("秒")}
                    value={srcIntervalSec}
                    disabled={action.busy}
                    onChange={(val) => {
                      setSrcIntervalSec(val);
                      setSourcesDirty(true);
                    }}
                  />
                </Field>
                <Field label={t("每小时最大评估次数（0 表示不限制）")}>
                  <Input
                    inputMode="numeric"
                    suffix={t("次/时")}
                    value={evalMaxPerHour}
                    disabled={action.busy}
                    onChange={(val) => {
                      setEvalMaxPerHour(val);
                      setSourcesDirty(true);
                    }}
                  />
                </Field>
              </div>
              <div className="st-actions">
                <Button
                  theme="solid"
                  type="primary"
                  loading={action.busy}
                  disabled={action.busy || !sourcesDirty}
                  onClick={() => void saveSources()}
                >
                  {t("保存事件源设置")}
                </Button>
              </div>
            </div>
          )}
        </Loaded>
      </Section>

      <Section
        title={t("每日后台 Token 预算")}
        hint={t(
          "限制主管后台自主思考与巡检消耗的每日 Token 上限；设为 0 将暂停自主后台执行。"
        )}
        actions={
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => void budgetLoader.reload()}
          >
            {t("刷新")}
          </Button>
        }
      >
        <Loaded loader={budgetLoader} label={t("后台预算")}>
          {(budget) => {
            const pct = Math.min(
              100,
              Math.max(0, Math.round(budget.usage.percentUsed ?? 0))
            );
            const notice = localizePausedNotice(budget.pausedNotice);
            const presets: Array<{ label: string; value: number }> = [
              { label: "500K", value: 500_000 },
              { label: "1M", value: 1_000_000 },
              { label: "2M", value: 2_000_000 },
              { label: t("暂停 (0)"), value: 0 },
            ];
            return (
              <div className="st-form">
                <div className="usage-hero">
                  <div className="usage-hero-head">
                    <div className="usage-hero-numbers">
                      <span className="usage-label">{t("今日已用")}</span>
                      <strong className="usage-value">
                        {formatNumber(budget.usage.counted)}
                      </strong>
                      <span className="usage-limit">
                        / {formatNumber(budget.dailyTokens)} Token ({pct}%)
                      </span>
                    </div>
                    <Tag
                      color={budget.paused ? "amber" : "green"}
                      type="light"
                      size="small"
                    >
                      {budget.paused ? t("已达到上限并暂停") : t("运行中")}
                    </Tag>
                  </div>
                  <Progress
                    percent={pct}
                    stroke={
                      budget.paused ? "var(--semi-color-warning)" : undefined
                    }
                    showInfo={false}
                    aria-label={t("今日后台预算使用进度")}
                  />
                  <div className="usage-hero-meta">
                    <span>
                      {t("剩余 {count} Token", {
                        count: formatNumber(budget.usage.remaining),
                      })}
                    </span>
                    <span>{t("每日 00:00（UTC）重置")}</span>
                  </div>
                </div>
                {notice ? (
                  <Banner
                    fullMode={false}
                    bordered
                    closeIcon={null}
                    type="warning"
                    description={notice}
                  />
                ) : null}
                <Field label={t("每日预算上限 (tokens)")}>
                  <Input
                    inputMode="numeric"
                    suffix="Token"
                    value={dailyTokensDraft}
                    disabled={action.busy}
                    onChange={(val) => {
                      setDailyTokensDraft(val);
                      setBudgetDirty(true);
                    }}
                  />
                </Field>
                <div className="st-budget-presets">
                  {presets.map((preset) => (
                    <Button
                      key={preset.value}
                      size="small"
                      type={
                        dailyTokensDraft.trim() === String(preset.value)
                          ? "primary"
                          : "tertiary"
                      }
                      disabled={action.busy}
                      onClick={() => {
                        setDailyTokensDraft(String(preset.value));
                        setBudgetDirty(true);
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="st-actions">
                  <Button
                    theme="solid"
                    type="primary"
                    loading={action.busy}
                    disabled={action.busy || !budgetDirty}
                    onClick={() => void saveBudget()}
                  >
                    {t("保存预算")}
                  </Button>
                </div>
              </div>
            );
          }}
        </Loaded>
      </Section>
    </div>
  );
}
