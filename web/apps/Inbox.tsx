import React, { useEffect, useMemo, useState } from "react";
import "../styles/inbox.css";
import {
  Button,
  Card,
  Collapse,
  Empty,
  IconInbox,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTickCircle,
  Input,
  Modal,
  Radio,
  RadioGroup,
  Select,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import {
  decisionTitle,
  matchedRuleTexts,
  parsePolicyModel,
  pendingDecisions,
  policyModelChoice,
  type AcceptMode,
  type DecisionView,
  type PolicyView,
} from "../lib/decision-inbox.ts";
import { ticketTitle } from "../lib/ticket-stage.ts";
import type { AgentClient, ModelInfo } from "../lib/agent-client.ts";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

const MODE_HINT: Record<AcceptMode, string> = {
  off: "关闭：只记录事件，不按规则评估。",
  observe: "仅观察：按规则评估并记录建议，但不会自动执行。",
  auto: "自动接管：规则判断值得做的事会直接生成工单并执行。",
};

const MODE_LABEL: Record<AcceptMode, string> = {
  off: "关闭",
  observe: "仅观察",
  auto: "自动接管",
};

function outcomeLabel(
  item: DecisionView,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  if (item.outcome === "accept") return t("已执行");
  if (item.outcome === "unavailable") return t("无法判断");
  if (item.wouldAccept) return t("本可执行");
  return t("未采纳");
}

function outcomeColor(item: DecisionView): TagColorValue {
  if (item.outcome === "accept") return "green";
  if (item.outcome === "unavailable") return "red";
  if (item.wouldAccept) return "amber";
  return "grey";
}

export function Inbox({
  client,
  bodyProps,
  onOpenTicket,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenTicket: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const policy = useLoader<PolicyView>(() => client.getPolicy());
  const decisions = useLoader<{ decisions?: DecisionView[] }>(() =>
    client.listDecisions(50)
  );
  const tickets = useLoader<{ tickets?: Record<string, any>[] }>(() =>
    client.listTickets()
  );
  const models = useLoader<ModelInfo[]>(() => client.listModels());
  const action = useAction();

  const [mode, setMode] = useState<AcceptMode>("observe");
  const [rules, setRules] = useState<string[]>([]);
  const [modelChoice, setModelChoice] = useState("default");
  const [attachTarget, setAttachTarget] = useState<DecisionView | null>(null);
  const [attachTicket, setAttachTicket] = useState("");
  const [attachNote, setAttachNote] = useState("");
  const [acceptedTicket, setAcceptedTicket] = useState("");

  useEffect(() => {
    const data = policy.data;
    if (!data) return;
    setMode(data.acceptMode);
    setRules((data.rules ?? []).map((rule) => rule.text));
    setModelChoice(policyModelChoice(data.model));
  }, [policy.data]);

  const all = decisions.data?.decisions ?? [];
  const pending = useMemo(() => pendingDecisions(all), [all]);
  const recent = all.slice(0, 20);

  const ticketOptions = (tickets.data?.tickets ?? []).map((item) => ({
    value: item.ticket?.id ?? item.id,
    label: ticketTitle(item),
  }));

  const modelOptions = [
    { value: "default", label: t("默认模型") },
    ...(models.data ?? []).map((model) => ({
      value: `${model.providerId}/${model.modelId}`,
      label: `${model.displayName || model.modelId} · ${model.providerId}`,
    })),
  ];

  function addRule() {
    setRules((current) => (current.length >= 20 ? current : [...current, ""]));
  }

  function updateRule(index: number, text: string) {
    setRules((current) =>
      current.map((rule, item) => (item === index ? text : rule))
    );
  }

  function removeRule(index: number) {
    setRules((current) => current.filter((_, item) => item !== index));
  }

  async function savePolicy() {
    const result = await action.run(
      () =>
        client.setPolicy({
          rules: rules.map((rule) => rule.trim()).filter(Boolean),
          acceptMode: mode,
          model: parsePolicyModel(modelChoice),
        }),
      t("已保存策略")
    );
    if (result.ok) policy.setData(result.result as PolicyView);
  }

  async function accept(decisionId: string) {
    const result = await action.run(
      () => client.acceptDecision(decisionId),
      t("已批准执行")
    );
    if (result.ok) {
      setAcceptedTicket(result.result?.ticket?.id ?? "");
      void decisions.reload();
    }
  }

  async function dismiss(decisionId: string) {
    const result = await action.run(
      () => client.dismissDecision(decisionId),
      t("已忽略")
    );
    if (result.ok) void decisions.reload();
  }

  async function submitAttach() {
    if (!attachTarget || !attachTicket) {
      action.fail(t("请选择工单"));
      return;
    }
    const note = attachNote.trim();
    const result = await action.run(
      () =>
        client.attachDecision(attachTarget.id, {
          ticketId: attachTicket,
          ...(note ? { note } : {}),
        }),
      t("已附加到工单")
    );
    if (result.ok) {
      setAttachTarget(null);
      setAttachTicket("");
      setAttachNote("");
      void decisions.reload();
    }
  }

  function refresh() {
    void policy.reload();
    void decisions.reload();
    void tickets.reload();
    void models.reload();
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll inbox-app">
      <header className="inbox-hero">
        <span className="inbox-hero-icon" aria-hidden="true">
          <IconInbox size="large" />
        </span>
        <div className="inbox-hero-copy">
          <Typography.Title heading={4} component="h2" className="inbox-title">
            {t("收件箱")}
          </Typography.Title>
          <Typography.Text type="tertiary" size="small">
            {t("Core 观察到的建议、待批准的动作与最近决策。")}
          </Typography.Text>
        </div>
        <div className="inbox-hero-stats">
          <span className="inbox-stat">
            <span className="inbox-stat-value">{pending.length}</span>
            <span className="inbox-stat-label">{t("待处理")}</span>
          </span>
          <span className="inbox-stat">
            <span className="inbox-stat-value">{recent.length}</span>
            <span className="inbox-stat-label">{t("最近决策")}</span>
          </span>
          <Tag color={mode === "off" ? "grey" : "blue"} type="light">
            {t(MODE_LABEL[mode])}
          </Tag>
        </div>
        <Button icon={<IconRefresh />} onClick={refresh}>
          {t("刷新")}
        </Button>
      </header>

      <Feedback message={action.message} error={action.error} />
      {acceptedTicket ? (
        <div className="inbox-accepted">
          <Button size="small" onClick={() => onOpenTicket(acceptedTicket)}>
            {t("打开工单")}
          </Button>
        </div>
      ) : null}

      <Section
        title={t("待处理")}
        hint={t("Core 认为值得做、但还没有执行的事。")}
      >
        <Loaded loader={decisions} label={t("决策")}>
          {() =>
            pending.length > 0 ? (
              <div className="st-stack">
                {pending.map((item) => {
                  const ruleTexts = matchedRuleTexts(item);
                  return (
                    <Card
                      key={item.id}
                      className="inbox-suggestion"
                      headerStyle={{ padding: "12px 16px" }}
                      bodyStyle={{ padding: "12px 16px" }}
                      title={
                        <Space align="center">
                          <span
                            className="inbox-suggestion-icon"
                            aria-hidden="true"
                          >
                            <IconSparkles size="small" />
                          </span>
                          <Typography.Text strong>
                            {decisionTitle(item)}
                          </Typography.Text>
                          <Tag color="amber" type="light" size="small">
                            {t("建议执行")}
                          </Tag>
                        </Space>
                      }
                      headerExtraContent={
                        <Typography.Text type="tertiary" size="small">
                          {formatTimestamp(item.at)}
                        </Typography.Text>
                      }
                    >
                      <div className="st-section-body">
                        <p className="worker-text">{item.reason}</p>
                        {ruleTexts.length ? (
                          <p className="worker-text">
                            {t("命中规则：{rules}", {
                              rules: ruleTexts.join(t("、")),
                            })}
                          </p>
                        ) : null}
                        <Space wrap>
                          <Button
                            size="small"
                            theme="solid"
                            type="primary"
                            disabled={action.busy}
                            onClick={() => void accept(item.id)}
                          >
                            {t("批准执行")}
                          </Button>
                          <Button
                            size="small"
                            disabled={action.busy}
                            onClick={() => {
                              setAttachTarget(item);
                              setAttachTicket("");
                              setAttachNote("");
                            }}
                          >
                            {t("附加到工单")}
                          </Button>
                          <Button
                            size="small"
                            disabled={action.busy}
                            onClick={() => void dismiss(item.id)}
                          >
                            {t("忽略")}
                          </Button>
                        </Space>
                      </div>
                    </Card>
                  );
                })}
              </div>
            ) : (
              <Empty description={t("没有待处理的建议。")} />
            )
          }
        </Loaded>
      </Section>

      <Section
        title={t("最近决策")}
        hint={t("Core 记录每次判断，包括没有执行的。")}
      >
        <Loaded loader={decisions} label={t("决策")}>
          {() =>
            recent.length > 0 ? (
              <ul className="st-list">
                {recent.map((item) => (
                  <li key={item.id} className="st-item">
                    <div className="st-item-main">
                      <div className="st-item-title">
                        <span
                          className={`inbox-decision-dot is-${outcomeColor(item)}`}
                          aria-hidden="true"
                        >
                          <IconTickCircle size="small" />
                        </span>
                        <strong>{decisionTitle(item)}</strong>
                        <Tag
                          color={outcomeColor(item)}
                          type="light"
                          size="small"
                        >
                          {outcomeLabel(item, t)}
                        </Tag>
                      </div>
                      <p className="worker-text">{item.reason}</p>
                      <div className="sa-meta">
                        <span>{formatTimestamp(item.at)}</span>
                        {item.notTakenOn ? (
                          <span>
                            {t("未执行：{reason}", {
                              reason: item.notTakenOn,
                            })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="st-item-actions">
                      {item.acceptedTicketId ? (
                        <Button
                          size="small"
                          onClick={() => onOpenTicket(item.acceptedTicketId!)}
                        >
                          {t("打开工单")}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty description={t("还没有决策记录。")} />
            )
          }
        </Loaded>
      </Section>

      <Collapse className="inbox-policy">
        <Collapse.Panel
          itemKey="policy"
          header={
            <span className="inbox-policy-head">
              <strong>{t("收件箱配置 · 观察策略")}</strong>
              <Typography.Text type="tertiary" size="small">
                {t("切换观察模式、评估模型与判断规则。")}
              </Typography.Text>
            </span>
          }
        >
          <Loaded loader={policy} label={t("观察策略")}>
            {() => (
              <div className="st-stack">
                <RadioGroup
                  type="button"
                  value={mode}
                  onChange={(event) =>
                    setMode(event.target.value as AcceptMode)
                  }
                >
                  <Radio value="off">{t("关闭")}</Radio>
                  <Radio value="observe">{t("仅观察")}</Radio>
                  <Radio value="auto">{t("自动接管")}</Radio>
                </RadioGroup>
                <p className="worker-text">{t(MODE_HINT[mode])}</p>
                <Field label={t("评估模型")}>
                  <Select
                    style={{ width: "100%" }}
                    value={modelChoice}
                    optionList={modelOptions}
                    onChange={(next) => setModelChoice(String(next))}
                  />
                </Field>
                <div className="st-stack">
                  <strong>{t("规则")}</strong>
                  {rules.map((rule, index) => (
                    <div key={index} className="inbox-rule-row">
                      <Input
                        value={rule}
                        maxLength={500}
                        placeholder={t(
                          "例如：媒体服务器停了就重启，但夜间不要操作"
                        )}
                        onChange={(next) => updateRule(index, next)}
                      />
                      <Button
                        theme="borderless"
                        onClick={() => removeRule(index)}
                      >
                        {t("删除")}
                      </Button>
                    </div>
                  ))}
                  <Space>
                    <Button
                      icon={<IconPlus />}
                      disabled={rules.length >= 20}
                      onClick={addRule}
                    >
                      {t("添加规则")}
                    </Button>
                    <Button
                      theme="solid"
                      type="primary"
                      loading={action.busy}
                      onClick={() => void savePolicy()}
                    >
                      {t("保存策略")}
                    </Button>
                  </Space>
                </div>
              </div>
            )}
          </Loaded>
        </Collapse.Panel>
      </Collapse>

      <Modal
        title={t("附加到工单")}
        visible={Boolean(attachTarget)}
        onOk={() => void submitAttach()}
        onCancel={() => setAttachTarget(null)}
        okText={t("附加")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        okButtonProps={{ disabled: !attachTicket }}
      >
        <div className="st-form">
          <Field label={t("目标工单")} required>
            <Select
              style={{ width: "100%" }}
              value={attachTicket || undefined}
              placeholder={t("选择一个工单")}
              optionList={ticketOptions}
              onChange={(next) => setAttachTicket(String(next))}
            />
          </Field>
          <Field label={t("备注（可选）")}>
            <TextArea
              autosize={{ minRows: 2, maxRows: 4 }}
              value={attachNote}
              onChange={(next) => setAttachNote(next)}
            />
          </Field>
        </div>
      </Modal>
    </SemiSurface>
  );
}
