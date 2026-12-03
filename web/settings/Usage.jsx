import React, { useState } from "react";
import {
  Banner,
  Button,
  Descriptions,
  IconRefresh,
  Input,
  Tag,
  Typography,
} from "../semi/index.js";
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
        <Input
          inputMode="numeric"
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
          description="预算设为 0 会暂停所有自主模型工作，直到调高预算。再次点击“确认保存”以继续。"
        />
      ) : null}
      <div className="st-actions">
        <Button
          htmlType="submit"
          theme="solid"
          type={warn ? "warning" : "primary"}
          disabled={action.busy}
        >
          {warn ? "确认保存" : "保存"}
        </Button>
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
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => void loader.reload()}
          >
            刷新
          </Button>
        }
      >
        <Loaded loader={loader} label="用量">
          {(data) => (
            <>
              <Descriptions
                align="left"
                data={[
                  { key: "日期", value: data.day ?? "—" },
                  { key: "今日已用", value: number(data.usage?.counted) },
                  {
                    key: "每日预算",
                    value: number(data.budget?.dailyTokens),
                  },
                  {
                    key: "剩余",
                    value: number(data.budget?.remainingTokens),
                  },
                  {
                    key: "状态",
                    value: (
                      <Tag
                        color={data.budget?.paused ? "amber" : "green"}
                        type="light"
                        size="small"
                      >
                        {data.budget?.paused ? "已暂停" : "运行中"}
                      </Tag>
                    ),
                  },
                ]}
              />
              {data.budget?.pausedNotice ? (
                <Typography.Text type="tertiary" size="small">
                  {data.budget.pausedNotice}
                </Typography.Text>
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
