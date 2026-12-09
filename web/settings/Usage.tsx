import React, { useState } from "react";
import {
  Banner,
  Button,
  IconRefresh,
  Input,
  Progress,
  Tag,
  Typography,
} from "../semi/index.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";
import { formatNumber, useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { localizePausedNotice, parseDailyTokens } from "./model.ts";

interface UsageSummary {
  budget?: {
    dailyTokens?: number;
    remainingTokens?: number;
    paused?: boolean;
    pausedNotice?: string;
  };
  usage?: { counted?: number };
  history?: Array<{ day: string; counted?: number }>;
}

function BudgetForm({
  client,
  summary,
  onSaved,
}: {
  client: AgentClient;
  summary: UsageSummary;
  onSaved: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const current = summary.budget?.dailyTokens;
  const [input, setInput] = useState(
    typeof current === "number" ? String(current) : ""
  );
  const [warn, setWarn] = useState(false);
  const action = useAction();

  async function save(value: number) {
    const result = await action.run(
      () => client.putUsageBudget(value),
      t("已保存")
    );
    if (result.ok) {
      setWarn(false);
      onSaved();
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseDailyTokens(input);
    if (!parsed.ok) return action.fail(parsed.error);
    if (parsed.pauses && !warn) {
      setWarn(true);
      return undefined;
    }
    return save(parsed.value);
  }

  return (
    <form className="st-form usage-form" onSubmit={submit}>
      <Field
        label={t("每日上限")}
        hint={t(
          "达到上限后，后台任务会暂停到次日 00:00（UTC），正常聊天不受影响。设为 0 可完全暂停后台任务。"
        )}
      >
        <Input
          inputMode="numeric"
          suffix={t("Token")}
          value={input}
          onChange={(next) => {
            setInput(next);
            setWarn(false);
          }}
        />
      </Field>
      {warn ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="warning"
          description={t(
            "上限设为 0 将暂停所有后台自主任务，直到调高额度。再次点击「确认保存」以继续。"
          )}
        />
      ) : null}
      <div className="st-actions">
        <Button
          htmlType="submit"
          theme="solid"
          type={warn ? "warning" : "primary"}
          disabled={action.busy}
        >
          {warn ? t("确认保存") : t("保存")}
        </Button>
      </div>
      <Feedback message={action.message} error={action.error} />
    </form>
  );
}

function UsageHistory({
  history,
}: {
  history?: UsageSummary["history"];
}): React.JSX.Element | null {
  const { t } = useI18n();
  const days = (history ?? []).slice(-14);
  if (days.length === 0) return null;
  const peak = Math.max(1, ...days.map((day) => day.counted ?? 0));
  return (
    <div className="usage-history">
      <div className="usage-history-head">
        <strong>{t("近 14 天")}</strong>
        <Typography.Text type="tertiary" size="small">
          {t("每天的后台 Token 消耗")}
        </Typography.Text>
      </div>
      <div className="usage-bars" role="img" aria-label={t("近 14 天用量")}>
        {days.map((day) => (
          <span
            key={day.day}
            className="usage-bar"
            title={`${day.day} · ${formatNumber(day.counted ?? 0)} Token`}
          >
            <i
              style={{
                height: `${Math.max(3, ((day.counted ?? 0) / peak) * 100)}%`,
              }}
            />
          </span>
        ))}
      </div>
      <div className="usage-bars-axis">
        <span>{days[0]?.day}</span>
        <span>{days.at(-1)?.day}</span>
      </div>
    </div>
  );
}

export function UsageTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<UsageSummary>(() => client.getUsageSummary());
  return (
    <div className="st-stack">
      <Section
        title={t("后台任务额度")}
        hint={t("只统计定时任务和自主跟进消耗的 Token，不占用你的正常聊天。")}
        actions={
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => void loader.reload()}
          >
            {t("刷新")}
          </Button>
        }
      >
        <Loaded loader={loader} label={t("用量")}>
          {(data) => {
            const budget = data.budget ?? {};
            const used = data.usage?.counted ?? 0;
            const limit = budget.dailyTokens ?? 0;
            const remaining = budget.remainingTokens ?? 0;
            const paused = Boolean(budget.paused);
            const percent =
              limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
            const notice = localizePausedNotice(budget.pausedNotice);
            return (
              <>
                <div className="usage-hero">
                  <div className="usage-hero-head">
                    <div className="usage-hero-numbers">
                      <span className="usage-label">{t("今日已用")}</span>
                      <strong className="usage-value">
                        {formatNumber(used)}
                      </strong>
                      <span className="usage-limit">
                        / {formatNumber(limit)} Token
                      </span>
                    </div>
                    <Tag
                      color={paused ? "amber" : "green"}
                      type="light"
                      size="small"
                    >
                      {paused ? t("已暂停") : t("运行中")}
                    </Tag>
                  </div>
                  <Progress
                    percent={percent}
                    showInfo={false}
                    stroke={paused ? "var(--semi-color-warning)" : undefined}
                    aria-label={t("今日后台额度使用进度")}
                  />
                  <div className="usage-hero-meta">
                    <span>
                      {t("剩余 {count} Token", {
                        count: formatNumber(remaining),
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
                <BudgetForm
                  key={budget.dailyTokens}
                  client={client}
                  summary={data}
                  onSaved={() => void loader.reload()}
                />
                <UsageHistory history={data.history} />
              </>
            );
          }}
        </Loaded>
      </Section>
    </div>
  );
}
