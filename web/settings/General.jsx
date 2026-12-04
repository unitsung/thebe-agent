import React, { useEffect, useState } from "react";
import {
  Button,
  Input,
  Radio,
  RadioGroup,
  TextArea,
  Typography,
} from "../semi/index.js";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  Switch,
  useAction,
  useLoader,
} from "./ui.jsx";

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

export function GeneralTab({ client }) {
  const settingsLoader = useLoader(() => client.getAgentSettings());
  const permLoader = useLoader(() => client.getPermissionSettings());
  const health = useLoader(() => client.health());
  const action = useAction();
  const [instructions, setInstructions] = useState("");
  const [dirtyInstructions, setDirtyInstructions] = useState(false);
  const [summaryDelay, setSummaryDelay] = useState(null);

  useEffect(() => {
    if (settingsLoader.status === "ready" && !dirtyInstructions) {
      setInstructions(settingsLoader.data?.instructions ?? "");
    }
  }, [settingsLoader.status, settingsLoader.data, dirtyInstructions]);

  async function patchAgent(patch, okMessage = "已保存") {
    const result = await action.run(
      () => client.patchAgentSettings(patch),
      okMessage
    );
    if (result.ok && result.result) {
      settingsLoader.setData(result.result);
    }
    return result;
  }

  async function changePermission(mode) {
    if (
      mode === "bypassPermissions" &&
      !window.confirm("允许此 Core 跳过工具审批和沙箱？")
    )
      return;
    const result = await action.run(
      () => client.patchPermissionSettings(mode),
      "权限策略已更新"
    );
    if (result.ok && result.result) {
      permLoader.setData(result.result);
    }
  }

  async function saveDelay(event) {
    event.preventDefault();
    const seconds = Number(summaryDelay);
    if (!Number.isInteger(seconds) || seconds < 60 || seconds > 900) {
      action.fail("摘要等待时间应为 60 到 900 秒之间的整数。");
      return;
    }
    const result = await patchAgent(
      { autoSummaryDelayMs: seconds * 1000 },
      "已更新摘要等待时间"
    );
    if (result.ok) setSummaryDelay(null);
  }

  async function saveInstructions(event) {
    event.preventDefault();
    const result = await patchAgent({ instructions }, "常驻指令已保存");
    if (result.ok) setDirtyInstructions(false);
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Section title="助手行为" hint="调整对话压缩、会话摘要与运行隔离选项。">
        <Loaded loader={settingsLoader} label="助手设置">
          {(data) => {
            const mutable = new Set(data.mutable ?? []);
            const dsh = health.data?.runtimeId === "deepseek-harness";
            return (
              <>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>自动压缩上下文</Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      {dsh
                        ? "DeepSeek Harness 管理自己的上下文。此设置由 Pi 使用。"
                        : "对话较长时自动整理早期内容，节省上下文窗口。"}
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.autoCompact)}
                    label="自动压缩上下文"
                    disabled={dsh || action.busy || !mutable.has("autoCompact")}
                    onChange={(next) =>
                      void patchAgent({ autoCompact: next }, "已更新上下文设置")
                    }
                  />
                </div>
                <form className="st-form" onSubmit={saveDelay}>
                  <Field
                    label="摘要等待时间（秒）"
                    hint="会话空闲后等待 60 到 900 秒再生成摘要。"
                  >
                    <Input
                      aria-label="摘要等待时间（秒）"
                      inputMode="numeric"
                      value={
                        summaryDelay ?? String(data.autoSummaryDelayMs / 1000)
                      }
                      disabled={
                        action.busy || !mutable.has("autoSummaryDelayMs")
                      }
                      onChange={setSummaryDelay}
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
                    保存等待时间
                  </Button>
                </form>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>自动生成会话摘要</Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      对话静置后自动提炼摘要，方便日后回顾。
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.autoSummary)}
                    label="自动生成会话摘要"
                    disabled={action.busy || !mutable.has("autoSummary")}
                    onChange={(next) =>
                      void patchAgent({ autoSummary: next }, "已更新摘要设置")
                    }
                  />
                </div>
                <div className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>系统沙箱隔离</Typography.Text>
                    <Typography.Text type="tertiary" size="small">
                      限制命令执行时的文件系统与网络访问边界。
                    </Typography.Text>
                  </div>
                  <Switch
                    checked={Boolean(data.sandboxEnabled)}
                    label="系统沙箱隔离"
                    disabled={action.busy || !mutable.has("sandboxEnabled")}
                    onChange={(next) =>
                      void patchAgent(
                        { sandboxEnabled: next },
                        "已更新沙箱设置"
                      )
                    }
                  />
                </div>
                <form className="st-form" onSubmit={saveInstructions}>
                  <Field
                    label="常驻指令"
                    hint="附加到每次对话中的偏好说明，如回复风格或工作习惯。"
                  >
                    <TextArea
                      autosize={{ minRows: 3, maxRows: 8 }}
                      value={instructions}
                      disabled={action.busy || !mutable.has("instructions")}
                      placeholder="例如：优先用简洁中文回复，涉及系统修改前先列出方案…"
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
                        !mutable.has("instructions")
                      }
                    >
                      保存指令
                    </Button>
                  </div>
                </form>
              </>
            );
          }}
        </Loaded>
      </Section>

      <Section
        title="工具审批策略"
        hint="控制助手在调用修改文件或运行命令等工具时的确认级别。"
      >
        <Loaded loader={permLoader} label="审批策略">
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
                  extra={option.extra}
                >
                  {option.label}
                </Radio>
              ))}
            </RadioGroup>
          )}
        </Loaded>
      </Section>
    </div>
  );
}
