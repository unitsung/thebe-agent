import { useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  Form,
  Input,
  Select,
  SideSheet,
  Space,
  Steps,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconSave, IconPlay } from "@douyinfe/semi-icons";
import {
  eventKinds,
  eventRuleText,
  parseEventRule,
  type EventKind,
} from "../../../../src/agent/events/eval/event-rules.ts";
import type { PolicyRule } from "../../../../src/agent/events/eval/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { dryRun, validateRule, type Copy, type EventsData } from "./rules.ts";

export function templates(copy: Copy) {
  return {
    "container.went_down": copy("容器停止运行", "Container stopped"),
    "container.unhealthy": copy("容器健康检查失败", "Health check failed"),
    "container.recovered": copy("容器恢复", "Container recovered"),
    "container.removed": copy("容器被移除", "Container removed"),
    "container.appeared": copy("出现新容器", "New container detected"),
    "download.completed": copy("下载完成", "Download completed"),
  };
}
function suggestion(copy: Copy, kind: EventKind) {
  if (kind === "download.completed")
    return copy(
      "核对下载结果，报告文件和大小，保留原件。",
      "Check the completed download and report files and sizes. Keep originals."
    );
  if (kind === "container.recovered" || kind === "container.appeared")
    return copy(
      "只读核对当前运行状态并总结变化。",
      "Check current status and summarize changes using read-only tools."
    );
  return copy(
    "只读排查原因并报告证据与建议。不要重启或修改配置。",
    "Investigate with read-only tools. Report evidence and recommendations. Do not restart or change configuration."
  );
}

export function RuleEditor({
  data,
  rule,
  paused,
  busy,
  copy,
  onClose,
  onSave,
  error,
}: {
  data: EventsData;
  rule?: PolicyRule;
  paused: boolean;
  busy: boolean;
  copy: Copy;
  onClose: () => void;
  onSave: (text: string) => void;
  error?: string;
}) {
  const { t } = useAdminLocale();
  const existing = rule && parseEventRule(rule.text);
  const plain = !!rule && !existing;
  const [step, go] = useState(plain ? 1 : 0);
  const [kind, setKind] = useState<EventKind>(
    existing?.kind ?? "container.went_down"
  );
  const [target, name] = useState(existing?.target ?? "");
  const [instruction, edit] = useState(
    existing?.instruction ?? rule?.text ?? suggestion(copy, kind)
  );
  const [sample, setSample] = useState<EventKind>(kind);
  const [resource, simulate] = useState("");
  const [result, preview] = useState<ReturnType<typeof dryRun>>();
  const [confirm, setConfirm] = useState(false);
  const auto = data.policy.acceptMode === "auto";
  const choices = templates(copy);
  const text = plain
    ? instruction.trim()
    : eventRuleText({ kind, target, instruction });
  const invalid = validateRule(data.policy, text ?? "", rule?.id);
  const message = {
    invalid: copy(
      "请检查目标名称和指令，含条件最多 500 个字符，不可含密钥。",
      "Check the target and instructions. Use up to 500 characters including conditions, without secrets."
    ),
    limit: copy("最多 20 条规则。", "Up to 20 rules."),
    duplicate: copy("同一规则已存在。", "This rule already exists."),
    unchanged: copy("未修改规则。", "No changes yet."),
  };
  const outcomes = {
    miss: copy(
      "条件不匹配，此规则不会参与评估。",
      "Condition missed. Core excludes this rule."
    ),
    paused: copy(
      "条件匹配。维护期间暂停处理。",
      "Condition matched. Processing is paused for maintenance."
    ),
    off: copy(
      "条件匹配。评估已关闭，只记录事件。",
      "Condition matched. Evaluation is off. Events are recorded only."
    ),
    unknown: copy(
      "条件匹配。无法核实来源或预算。",
      "Condition matched. Source or budget could not be verified."
    ),
    source: copy(
      "条件匹配。事件源未启用或尚未就绪。",
      "Condition matched. The source is disabled or not ready."
    ),
    budget: copy(
      "条件匹配。后台预算已用尽，暂不评估。",
      "Condition matched. Evaluation is blocked by the background budget."
    ),
    observe: copy(
      "条件匹配。可提交模型评估，只记录结论。",
      "Condition matched. Eligible for model evaluation in observe mode."
    ),
    auto: copy(
      "条件匹配。模型评估通过后可能自动创建工单。",
      "Condition matched. A positive assessment may start a ticket automatically."
    ),
  };
  const kinds = (
    value: EventKind,
    choose: (kind: EventKind) => void,
    label: string
  ) => (
    <Select
      aria-label={label}
      value={value}
      style={{ width: "100%" }}
      onChange={(v) => choose(v as EventKind)}
    >
      {eventKinds.map((k) => (
        <Select.Option key={k} value={k}>
          {choices[k]}
        </Select.Option>
      ))}
    </Select>
  );
  const changeStep = (n: number) => {
    go(n);
    preview(undefined);
    setConfirm(false);
    if (n === 2) {
      setSample(kind);
      simulate(
        target.trim() || (kind === "download.completed" ? "aria2" : "media")
      );
    }
  };
  const [template, work, test] = [
    copy("模板", "Template"),
    copy("任务", "Task"),
    copy("试运行", "Dry run"),
  ];
  return (
    <SideSheet
      visible
      title={rule ? t("Edit") : t("Add rule")}
      width="min(540px,100vw)"
      onCancel={() => {
        if (!busy) onClose();
      }}
      maskClosable={false}
    >
      <Form onSubmit={() => {}}>
        <div className="acp-settings">
          <Steps current={step - (plain ? 1 : 0)} type="basic" size="small">
            {(plain ? [work, test] : [template, work, test]).map((label) => (
              <Steps.Step key={label} title={label} />
            ))}
          </Steps>
          {step === 0 && (
            <>
              <Typography.Text strong>
                {copy("触发事件", "Trigger event")}
              </Typography.Text>
              {kinds(
                kind,
                (value) => {
                  if (instruction === suggestion(copy, kind))
                    edit(suggestion(copy, value));
                  if (
                    (value === "download.completed") !==
                    (kind === "download.completed")
                  )
                    name("");
                  setKind(value);
                },
                copy("事件类型", "Event type")
              )}
              <label htmlFor="event-target">
                {kind === "download.completed"
                  ? copy("下载引擎", "Download engine")
                  : copy("容器名", "Container name")}
              </label>
              <Input
                id="event-target"
                maxLength={128}
                value={target}
                onChange={name}
                placeholder={copy(
                  "留空匹配全部，填写时区分大小写",
                  "Blank for all, otherwise exact case-sensitive match"
                )}
              />
              <Typography.Text type="tertiary">
                {copy(
                  "仅匹配事件源检测到的变化。初次连接只记录基线。",
                  "Only changes detected after the source establishes its initial baseline are eligible."
                )}
              </Typography.Text>
            </>
          )}
          {step === 1 && (
            <>
              {!plain && (
                <strong>
                  {choices[kind]} · {target || copy("全部", "All")}
                </strong>
              )}
              <label htmlFor="event-instructions">
                {copy(
                  "评估条件与拟执行任务",
                  "Evaluation criteria and proposed task"
                )}
              </label>
              <TextArea
                id="event-instructions"
                rows={5}
                maxCount={500}
                value={instruction}
                onChange={edit}
              />
              <Typography.Text type="tertiary">
                {copy(
                  "规则会发送给评估模型。运行时仍按工单授权和审批范围执行。",
                  "Rules go to the assessment model. Runtime permissions and approvals still apply."
                )}
              </Typography.Text>
              {invalid && (
                <Banner
                  type="warning"
                  description={message[invalid]}
                  closeIcon={null}
                />
              )}
            </>
          )}
          {step === 2 && (
            <>
              <Typography.Text strong>{text}</Typography.Text>
              <Typography.Text type="tertiary">
                {copy(
                  "使用模拟事件核对条件与当前模式，不请求模型、不创建工单、不写入。",
                  "Test conditions and mode with a simulated event. No model calls, tickets or writes."
                )}
              </Typography.Text>
              {kinds(
                sample,
                (k) => {
                  setSample(k);
                  preview(undefined);
                },
                copy("模拟事件", "Sample event")
              )}
              <label htmlFor="event-sample">
                {sample === "download.completed"
                  ? copy("模拟引擎", "Sample engine")
                  : copy("模拟容器", "Sample container")}
              </label>
              <Input
                id="event-sample"
                maxLength={128}
                value={resource}
                onChange={(v) => {
                  simulate(v);
                  preview(undefined);
                }}
              />
              <Button
                id="event-dry-run"
                htmlType="button"
                icon={<IconPlay />}
                disabled={!resource.trim() || busy || !text}
                onClick={() =>
                  preview(dryRun(data, paused, text!, sample, resource.trim()))
                }
              >
                {test}
              </Button>
              {result && (
                <Banner
                  type={result === "auto" ? "warning" : "info"}
                  description={outcomes[result]}
                  closeIcon={null}
                />
              )}
              {auto && (
                <Checkbox
                  checked={confirm}
                  onChange={(e) => setConfirm(!!e.target.checked)}
                >
                  {copy(
                    "保存后将自动评估新事件，可能启动实际任务。",
                    "Saving enables automatic assessment and may start real work."
                  )}
                </Checkbox>
              )}
            </>
          )}
          {error && (
            <Banner type="danger" description={error} closeIcon={null} />
          )}
          <Space wrap>
            <Button htmlType="button" disabled={busy} onClick={onClose}>
              {t("Cancel")}
            </Button>
            {step > (plain ? 1 : 0) && (
              <Button
                htmlType="button"
                disabled={busy}
                onClick={() => changeStep(step - 1)}
              >
                {copy("上一步", "Back")}
              </Button>
            )}
            {step < 2 ? (
              <Button
                id="event-next"
                htmlType="button"
                theme="solid"
                disabled={step === 1 && !!invalid}
                onClick={() => changeStep(step + 1)}
              >
                {copy("下一步", "Next")}
              </Button>
            ) : (
              <Button
                id="event-save"
                htmlType="button"
                icon={<IconSave />}
                theme="solid"
                loading={busy}
                disabled={
                  paused ||
                  !result ||
                  !!invalid ||
                  (auto && !confirm) ||
                  !!error
                }
                onClick={() => text && onSave(text)}
              >
                {t("Save")}
              </Button>
            )}
          </Space>
        </div>
      </Form>
    </SideSheet>
  );
}
