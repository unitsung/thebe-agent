import React, { useState } from "react";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.jsx";
import { parseDailyTokens } from "./model.js";

const number = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString()
    : "—";

function BudgetForm({ client, summary, onSaved }) {
  const current = summary.budget?.dailyTokens;
  const [input, setInput] = useState(
    typeof current === "number" ? String(current) : ""
  );
  const [warn, setWarn] = useState(false);
  const action = useAction();

  async function save(value) {
    const result = await action.run(
      () => client.putUsageBudget(value),
      "已保存"
    );
    if (result.ok) {
      setWarn(false);
      onSaved();
    }
  }

  function submit(event) {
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
    <form className="st-form" onSubmit={submit}>
      <Field label="每日后台 token 预算" hint="0 会暂停 Agent 的自主模型工作。">
        <input
          type="text"
          inputMode="numeric"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setWarn(false);
          }}
        />
      </Field>
      {warn ? (
        <p className="st-error" role="alert">
          预算设为 0
          会暂停所有自主模型工作，直到调高预算。再次点击“确认保存”以继续。
        </p>
      ) : null}
      <div className="st-actions">
        <button
          type="submit"
          className="st-btn st-primary"
          disabled={action.busy}
        >
          {warn ? "确认保存" : "保存"}
        </button>
      </div>
      <Feedback message={action.message} error={action.error} />
    </form>
  );
}

export function UsageTab({ client }) {
  const loader = useLoader(() => client.getUsageSummary());
  return (
    <div className="st-stack">
      <Section
        title="后台用量"
        actions={
          <button
            type="button"
            className="st-btn"
            onClick={() => void loader.reload()}
          >
            刷新
          </button>
        }
      >
        <Loaded loader={loader} label="用量">
          {(data) => (
            <>
              <dl className="st-kv">
                <dt>日期</dt>
                <dd>{data.day ?? "—"}</dd>
                <dt>今日已用</dt>
                <dd>{number(data.usage?.counted)}</dd>
                <dt>每日预算</dt>
                <dd>{number(data.budget?.dailyTokens)}</dd>
                <dt>剩余</dt>
                <dd>{number(data.budget?.remainingTokens)}</dd>
                <dt>状态</dt>
                <dd>{data.budget?.paused ? "已暂停" : "运行中"}</dd>
              </dl>
              {data.budget?.pausedNotice ? (
                <p className="st-muted">{data.budget.pausedNotice}</p>
              ) : null}
              <BudgetForm
                key={data.budget?.dailyTokens}
                client={client}
                summary={data}
                onSaved={() => void loader.reload()}
              />
            </>
          )}
        </Loaded>
      </Section>
    </div>
  );
}
