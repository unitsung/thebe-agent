import React, { useEffect, useState } from "react";
import {
  Button,
  Input,
  Radio,
  RadioGroup,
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
  [key: string]: unknown;
}

interface PermissionSettings {
  mode: string;
  [key: string]: unknown;
}

interface HealthInfo {
  runtimeId?: string;
  [key: string]: unknown;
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
  const action = useAction();
  const [instructions, setInstructions] = useState("");
  const [dirtyInstructions, setDirtyInstructions] = useState(false);
  const [summaryDelay, setSummaryDelay] = useState<string | null>(null);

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

  async function saveInstructions(event: React.FormEvent) {
    event.preventDefault();
    const result = await patchAgent({ instructions }, t("常驻指令已保存"));
    if (result.ok) setDirtyInstructions(false);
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
                    onChange={(next) =>
                      void patchAgent(
                        { sandboxEnabled: next },
                        t("已更新沙箱设置")
                      )
                    }
                  />
                </div>
                <form className="st-form" onSubmit={saveInstructions}>
                  <Field
                    label={t("常驻指令")}
                    hint={t(
                      "附加到每次对话中的偏好说明，如回复风格或工作习惯。"
                    )}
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
    </div>
  );
}
