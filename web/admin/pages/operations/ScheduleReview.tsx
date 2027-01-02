import { IconRefresh } from "@douyinfe/semi-icons";
import { PageAction } from "../../shell/PageActions.tsx";
import { useEffect, useState } from "react";
import {
  Button,
  Banner,
  Modal,
  Space,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { GoalScheduleInput } from "../../../../src/agent/orchestration/schedules/types.ts";
import { useTaskLabels, stageColor } from "../tasks/labels.ts";
import { performAction } from "../tasks/actions.ts";
import {
  when,
  type AdminApi,
  type AdminAction,
  type Schedule,
} from "../../shared/types.ts";
import {
  scheduleBudget,
  scheduleHistory,
  privateText,
} from "./schedule-plan.ts";
import { compactTokens } from "../usage/costs.ts";
import { bindingPeriod, periodLabels } from "../../shared/budget.ts";
import { formatDateTime } from "../../shared/format.ts";

export function ScheduleReview({
  api,
  input,
  times,
}: {
  api: AdminApi;
  input: GoalScheduleInput;
  times?: string[];
}) {
  const { copy, t, language } = useTaskLabels();
  const [budget, setBudget] = useState<Awaited<
    ReturnType<typeof scheduleBudget>
  > | null>();
  useEffect(() => {
    let current = true;
    void scheduleBudget(api).then(
      (data) => {
        if (current) setBudget(data);
      },
      () => {
        if (current) setBudget(null);
      }
    );
    return () => {
      current = false;
    };
  }, [api]);
  // The tightest of the day, week and month limits decides whether this can run.
  const binding = budget?.periods
    ? bindingPeriod(budget.periods, budget.pausedPeriod)
    : undefined;
  return (
    <div className="schedule-review">
      <strong>
        {input.title && privateText(input.title)
          ? copy("敏感内容已隐藏", "Sensitive content hidden")
          : input.title}{" "}
        · {input.acceptMode === "observe" ? t("Observe only") : t("Automatic")}
      </strong>
      <p>
        {privateText(input.goal)
          ? copy("敏感内容已隐藏", "Sensitive content hidden")
          : input.goal}
      </p>
      {times && (
        <>
          <Banner
            closeIcon={null}
            type="info"
            description={copy(
              "试运行只计算触发时间，不保存、不调用模型或工具。",
              "Dry run calculates timing only. It does not save or invoke models or tools."
            )}
          />
          <strong>
            {t("Next run")} · {copy("本地时间", "Local time")}
          </strong>
          {times.length ? (
            <ol>
              {times.map((time) => (
                <li key={time}>
                  {when(time, language)}
                  {Date.parse(time) <= Date.now() &&
                    copy(
                      " · 保存后可能立即触发",
                      " · May run immediately after saving"
                    )}
                </li>
              ))}
            </ol>
          ) : (
            <p>
              {copy(
                "此计划保留暂停状态或已过期，暂无后续运行。",
                "Paused or expired. No scheduled runs."
              )}
            </p>
          )}
        </>
      )}
      <p>
        {t("Maximum iterations")} · {input.maxIterations ?? 8} ·{" "}
        {input.model
          ? input.model.providerId + " / " + input.model.modelId
          : copy("默认模型", "Default model")}
      </p>
      <p>
        {input.acceptMode === "observe"
          ? copy(
              "只读执行仍会使用模型。",
              "Observation uses the model in read-only mode."
            )
          : copy(
              "自动执行可能修改工作区，已有审批规则继续生效。",
              "Automatic execution may modify the workspace. Runtime approvals still apply."
            )}
      </p>
      {budget === undefined ? (
        <Spin />
      ) : budget === null ? (
        <Banner
          closeIcon={null}
          type="warning"
          description={copy(
            "无法确认后台预算。",
            "Background budget unavailable."
          )}
        />
      ) : (
        <>
          <p>
            {binding
              ? copy(...periodLabels[binding.period])
              : copy("今日", "Today")}
            {copy("后台剩余", " background tokens left")} ·{" "}
            {compactTokens(budget.remainingTokens)} /{" "}
            {compactTokens(binding?.limit ?? budget.dailyTokens)} Token ·{" "}
            {copy("重置时间", "Resets")}{" "}
            {formatDateTime(binding?.resetsAt ?? budget.resetsAt)}
          </p>
          {budget.paused && (
            <Banner
              closeIcon={null}
              type="warning"
              description={copy(
                "后台预算已耗尽，自动触发将跳过，直到预算恢复。",
                "The background budget is spent. Automatic occurrences skip until it is restored."
              )}
            />
          )}
        </>
      )}
      {!times && (
        <Banner
          closeIcon={null}
          type="warning"
          description={copy(
            "手动运行会立即启动，不受后台 Token 预算拦截，可能产生费用。下次定时时间保持不变。",
            "Manual runs start immediately, even when automatic work is over budget. Charges may apply. The next scheduled time is unchanged."
          )}
        />
      )}
    </div>
  );
}

export function ScheduleHistory({
  api,
  row,
  close,
  openTasks,
  busy,
  action,
}: {
  api: AdminApi;
  row: Schedule;
  close: () => void;
  openTasks?: (id: string) => void;
  busy: boolean;
  action: AdminAction;
}) {
  const { copy, t, stage, language } = useTaskLabels();
  const [revision, refresh] = useState(0);
  const [items, setItems] = useState<Awaited<
    ReturnType<typeof scheduleHistory>
  > | null>();
  useEffect(() => {
    let current = true;
    setItems(undefined);
    void scheduleHistory(api, row).then(
      (data) => {
        if (current) setItems(data);
      },
      () => {
        if (current) setItems(null);
      }
    );
    return () => {
      current = false;
    };
  }, [api, row, revision]);
  return (
    <Modal
      visible
      width="min(560px,94vw)"
      onCancel={close}
      footer={null}
      title={
        <Space>
          {copy("运行历史", "Run history")}
          <PageAction
            icon={<IconRefresh />}
            label={t("Refresh")}
            disabled={busy}
            onClick={() => refresh((n) => n + 1)}
          />
        </Space>
      }
    >
      <div className="schedule-review">
        <strong>
          {privateText(row.title)
            ? copy("敏感内容已隐藏", "Sensitive content hidden")
            : row.title}
        </strong>
        <small>
          {copy(
            "最多显示最近 20 个关联会话。旧计划可能只记录最后一次。",
            "Up to 20 linked sessions. Older schedules may retain only the latest run."
          )}
        </small>
        {items === undefined ? (
          <Spin />
        ) : items === null ? (
          <Banner
            type="warning"
            closeIcon={null}
            description={t("Unavailable")}
          />
        ) : !items.length ? (
          <p>{t("Not run")}</p>
        ) : (
          items.map(({ id, task }) => (
            <article key={id}>
              {task ? (
                <>
                  <Space wrap>
                    <Tag color={stageColor(task.stage)}>
                      {stage(task.stage)}
                    </Tag>
                    <time>{when(task.started, language)}</time>
                  </Space>
                  <Typography.Paragraph
                    ellipsis={{ rows: 3, expandable: true }}
                  >
                    {privateText(task.summary)
                      ? copy("敏感内容已隐藏", "Sensitive content hidden")
                      : task.summary}
                  </Typography.Paragraph>
                  <Space wrap>
                    {openTasks && (
                      <Button
                        theme="borderless"
                        onClick={() => openTasks(task.id)}
                      >
                        {t("Task center")}
                      </Button>
                    )}
                    {task.actions.includes("stop") && (
                      <Button
                        disabled={busy}
                        type="danger"
                        onClick={() =>
                          Modal.confirm({
                            title: copy("停止本次运行？", "Stop this run?"),
                            content: copy(
                              "后续定时任务保持不变。",
                              "Future occurrences remain scheduled."
                            ),
                            okType: "danger",
                            okText: copy("停止", "Stop"),
                            cancelText: t("Cancel"),
                            onOk: async () => {
                              await action(
                                () => performAction(api, task, "stop"),
                                copy("已请求停止", "Stop requested")
                              );
                              refresh((n) => n + 1);
                            },
                          })
                        }
                      >
                        {copy("停止", "Stop")}
                      </Button>
                    )}
                  </Space>
                </>
              ) : (
                <small>
                  {copy("无法核对关联工单", "Matching ticket unavailable")} ·{" "}
                  {id}
                </small>
              )}
            </article>
          ))
        )}
      </div>
    </Modal>
  );
}
