import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Radio,
  RadioGroup,
  Spin,
  Tag,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconArrowRight,
  IconList,
  IconCalendarClock,
  IconEdit,
  IconInbox,
  IconPause,
  IconPlay,
  IconPulse,
  IconRefresh,
} from "@douyinfe/semi-icons";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";
import { MAX_AGENT_INSTRUCTIONS_BYTES } from "../../../../src/agent/settings/instructions.ts";
import {
  DEFAULT_IDENTITY,
  type AgentIdentity,
} from "../../../../src/agent/settings/identity.ts";
import { AgentIcon, IdentityFields } from "./identity.tsx";
import { when, type AdminApi } from "../../shared/types.ts";
import { ModelSelect } from "../models/ModelSelect.tsx";
import { permissionLabels } from "../operations/operations-input.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import {
  Changed,
  instructionDraft,
  loadSupervisor,
  saveIdentity,
  saveSetting,
  validChange,
  validIdentity,
  valueFor,
  type Setting,
  type SupervisorState,
} from "./agent-state.ts";
import "./supervisor.css";

type Props = {
  apiCall: AdminApi;
  paused: boolean;
  openTasks: () => void;
  openPending: () => void;
};

export function Supervisor({ apiCall, paused, openTasks, openPending }: Props) {
  const { t, copy, stage, kind, language } = useTaskLabels();
  const [state, setState] = useState<SupervisorState>();
  const [revision, refresh] = useState(0);
  const [saved, report] = useState("");
  const [editing, setEditing] = useState<Setting | "identity">();
  const [identity, setIdentity] = useState<AgentIdentity>(DEFAULT_IDENTITY);
  const [value, change] = useState("");
  const [failure, fail] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    report("");
    void loadSupervisor(apiCall)
      .then((next) => {
        if (current) setState(next);
      })
      .catch(() => {
        if (current) setState(undefined);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      active.current?.abort();
    };
  }, [apiCall, revision]);
  const titles = {
    identity: copy("Agent 资料", "Agent profile"),
    instructions: copy("常驻指令", "Owner instructions"),
    model: copy("主会话模型", "Main chat model"),
    policy: t("Evaluation mode"),
    budget: t("Background budget"),
  };
  const labels = {
    off: t("Off"),
    observe: t("Observe only"),
    auto: t("Automatic"),
  };
  const pending = copy("待我处理", "Needs attention");
  const unavailable = copy(
    "数据暂不可用，请刷新。",
    "Data unavailable. Refresh to retry."
  );
  const hidden = copy("敏感内容已隐藏", "Sensitive content hidden");
  const safe = (text: string) => (memoryThreat(text) ? hidden : text);
  const limits = state?.budget;
  const policy = state?.policy;
  const profile = state?.instructions;
  const restricted = !!profile && !!memoryThreat(profile.instructions);
  const disabled = paused || busy || loading;
  const canSave =
    !!state &&
    !!editing &&
    (editing === "identity"
      ? validIdentity(state, identity)
      : validChange(state, editing, value));
  function edit(key: Setting, initial?: string) {
    if (!state || disabled) return;
    fail("");
    setEditing(key);
    change(
      initial ??
        (key === "instructions" && restricted ? "" : valueFor(state, key))
    );
  }
  async function save() {
    if (!state || !editing || disabled || active.current || failure || !canSave)
      return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      const next =
        editing === "identity"
          ? await saveIdentity(apiCall, state, identity, controller.signal)
          : await saveSetting(
              apiCall,
              state,
              editing,
              value,
              controller.signal
            );
      if (controller.signal.aborted) return;
      setState(next);
      report(titles[editing] + " · " + t("Saved"));
      setEditing(undefined);
    } catch (error) {
      if (!controller.signal.aborted)
        fail(
          error instanceof Changed
            ? copy(
                "设置或会话状态已变化，请关闭并刷新后重试。",
                "Settings or chat state changed. Close and refresh before retrying."
              )
            : copy(
                "未能确认保存结果，请关闭并刷新核对。",
                "Save unconfirmed. Close and refresh to check the result."
              )
        );
    } finally {
      active.current = null;
      setBusy(false);
    }
  }
  const modify = (key: Setting, allowed = true) => (
    <Button
      theme="borderless"
      icon={<IconEdit />}
      title={t("Edit") + " · " + titles[key]}
      aria-label={t("Edit") + " · " + titles[key]}
      disabled={disabled || !allowed || !state?.[key]}
      onClick={() => edit(key)}
    />
  );
  const model = state?.model?.selected;
  const draft =
    editing === "instructions" ? instructionDraft(value) : undefined;
  const budgetLabel = t("Daily tokens (0 pauses automatic work)");
  const workPanel = (
    title: string,
    icon: React.ReactNode,
    items: { title: string; meta: string }[],
    navigate: () => void
  ) => (
    <Card
      title={
        <div className="supervisor-label">
          {icon}
          {title}
          <Tag>{items.length}</Tag>
        </div>
      }
      headerExtraContent={
        <PageAction
          icon={<IconArrowRight />}
          label={
            title +
            " · " +
            (navigate === openPending ? pending : t("Task center"))
          }
          onClick={navigate}
        />
      }
    >
      {items.length ? (
        <ul>
          {items.slice(0, 4).map((item, index) => (
            <li key={index}>
              <span>{safe(item.title)}</span>
              <small>{item.meta}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {state?.partial
            ? copy("暂无可显示的记录", "No records available to display")
            : copy("暂无记录", "No records")}
        </p>
      )}
    </Card>
  );
  return (
    <section className="supervisor">
      <header>
        <div className="supervisor-label">
          <AgentIcon avatar={profile?.identity?.avatar ?? "thebe"} />
          <strong>
            {profile?.identity?.displayName ?? DEFAULT_IDENTITY.displayName}
          </strong>
          {profile?.identity && profile.identityMutable && (
            <Button
              theme="borderless"
              icon={<IconEdit />}
              title={t("Edit") + " · " + titles.identity}
              aria-label={t("Edit") + " · " + titles.identity}
              disabled={disabled}
              onClick={() => {
                fail("");
                setIdentity(profile.identity ?? DEFAULT_IDENTITY);
                setEditing("identity");
              }}
            />
          )}
          {profile && !profile.identity && (
            <small>
              {copy(
                "此版本不支持设置资料",
                "Agent profile unavailable on this version"
              )}
            </small>
          )}
          {limits && (
            <Tag color={limits.paused ? "orange" : "green"}>
              {limits.paused
                ? copy("后台预算已暂停", "Background work paused")
                : copy("后台预算可用", "Budget available")}
            </Tag>
          )}
        </div>
        <PageActions>
          <PageAction
            icon={<IconRefresh />}
            label={t("Refresh")}
            loading={loading}
            onClick={() => refresh((v) => v + 1)}
          />
          <PageAction
            icon={<IconList />}
            label={t("Task center")}
            onClick={openTasks}
          />
          <PageAction
            icon={<IconInbox />}
            label={pending}
            onClick={openPending}
          />
        </PageActions>
      </header>
      {saved && (
        <Banner type="success" description={saved} onClose={() => report("")} />
      )}
      {loading ? (
        <Spin />
      ) : !state ? (
        <Banner type="danger" closeIcon={null} description={unavailable} />
      ) : (
        <>
          {state.partial && (
            <Banner
              type="warning"
              closeIcon={null}
              description={copy(
                "部分任务或待办来源不可用，以下只统计已读取记录。",
                "Some task or inbox data is missing. Counts include loaded records only."
              )}
            />
          )}
          <div className="supervisor-grid">
            <Card
              title={titles.instructions}
              headerExtraContent={modify(
                "instructions",
                profile?.mutable === true
              )}
            >
              {profile ? (
                <>
                  <p className="supervisor-instructions">
                    {safe(profile.instructions) ||
                      copy("未设置常驻指令", "No standing instructions")}
                  </p>
                  <small>
                    {profile.persistent
                      ? copy("已启用持久化", "Settings persist")
                      : copy("仅当前进程有效", "Current process only")}
                  </small>
                  <div className="supervisor-row">
                    <strong>{titles.model}</strong>
                    {modify("model", !!state.model?.models.length)}
                  </div>
                  <p>
                    {model
                      ? safe(model.providerId + " / " + model.modelId)
                      : state.model
                        ? copy("使用默认模型", "Default model")
                        : unavailable}
                  </p>
                  <small>
                    {copy("默认权限", "Default permissions")} ·{" "}
                    {t(
                      permissionLabels[profile.permissionMode] ??
                        profile.permissionMode
                    )}
                    {" · "}
                    {profile.sandboxEnabled
                      ? copy("沙箱已启用", "Sandbox enabled")
                      : copy("沙箱未启用", "Sandbox disabled")}
                  </small>
                </>
              ) : (
                unavailable
              )}
            </Card>
            <Card title={titles.budget} headerExtraContent={modify("budget")}>
              {limits ? (
                <>
                  <div className="supervisor-row">
                    <strong>
                      {limits.counted.toLocaleString(language)} /{" "}
                      {limits.dailyTokens.toLocaleString(language)} tokens
                    </strong>
                    <Button
                      theme="light"
                      icon={limits.paused ? <IconPlay /> : <IconPause />}
                      disabled={disabled}
                      onClick={() => edit("budget", limits.paused ? "" : "0")}
                    >
                      {limits.paused
                        ? copy("恢复后台工作", "Resume background work")
                        : copy("暂停后台工作", "Pause background work")}
                    </Button>
                  </div>
                  <Progress
                    percent={Math.min(
                      100,
                      Math.round(
                        (100 * limits.counted) / Math.max(1, limits.dailyTokens)
                      )
                    )}
                    showInfo={false}
                  />
                  <small>
                    {t("Remaining tokens")} ·{" "}
                    {limits.remainingTokens.toLocaleString(language)}
                    <br />
                    {t("Resets")} · {when(limits.resetsAt, language)}
                  </small>
                </>
              ) : (
                unavailable
              )}
              <div className="supervisor-row">
                <strong>{titles.policy}</strong>
                {modify("policy", !!policy?.modes.length)}
              </div>
              {policy ? (
                <p>
                  {labels[policy.acceptMode]} · {policy.rules.length}{" "}
                  {copy("条规则", "rules")}
                </p>
              ) : (
                unavailable
              )}
            </Card>
          </div>
          <div className="supervisor-grid">
            {workPanel(
              pending,
              <IconInbox />,
              state.pending.map((row) => ({
                title: row.target,
                meta: t(row.risk),
              })),
              openPending
            )}
            {workPanel(
              copy("执行中", "In progress"),
              <IconPulse />,
              state.active.map((task) => ({
                title: task.title,
                meta: kind(task.kind) + " · " + stage(task.stage),
              })),
              openTasks
            )}
            {workPanel(
              copy("即将运行", "Upcoming"),
              <IconCalendarClock />,
              state.upcoming.map((task) => ({
                title: task.title,
                meta: when(task.next, language),
              })),
              openTasks
            )}
          </div>
          {editing && (
            <Modal
              visible
              width="min(490px, 94vw)"
              maskClosable={false}
              title={titles[editing]}
              onCancel={() => {
                if (!busy) setEditing(undefined);
              }}
              onOk={() => void save()}
              cancelText={t("Cancel")}
              confirmLoading={busy}
              cancelButtonProps={{ disabled: busy }}
              okText={
                editing === "policy" && value === "auto"
                  ? copy("启用自动执行", "Enable automatic work")
                  : t("Save")
              }
              okButtonProps={{
                disabled: disabled || !!failure || !canSave,
              }}
            >
              <div className="supervisor-dialog">
                {editing === "identity" && (
                  <IdentityFields
                    value={identity}
                    change={setIdentity}
                    disabled={busy}
                  />
                )}
                {draft && (
                  <>
                    <TextArea
                      rows={6}
                      aria-label={titles.instructions}
                      autoFocus
                      disabled={busy}
                      value={value}
                      onChange={change}
                    />
                    <small>
                      {draft.size} / {MAX_AGENT_INSTRUCTIONS_BYTES}{" "}
                      {copy("字节", "bytes")}
                    </small>
                    <Typography.Text type={draft.valid ? "tertiary" : "danger"}>
                      {draft.valid
                        ? copy(
                            "下轮对话生效，新工作会话启动时读取。内容会发送给模型，不能替代审批。留空可清除。",
                            "Applies to the next chat turn and new work sessions. The model receives this text. It cannot grant approvals. Leave blank to clear."
                          )
                        : copy(
                            "请缩短内容并移除密钥或不安全指令。",
                            "Shorten the text and remove credentials or unsafe instructions."
                          )}
                    </Typography.Text>
                    {restricted && (
                      <Banner
                        type="warning"
                        closeIcon={null}
                        description={copy(
                          "原内容已隐藏。保存会替换全部原文。",
                          "Previous text hidden. Saving will replace it in full."
                        )}
                      />
                    )}
                  </>
                )}
                {editing === "budget" && limits && (
                  <>
                    <label>{budgetLabel}</label>
                    <Input
                      inputMode="numeric"
                      value={value}
                      autoFocus
                      aria-label={budgetLabel}
                      onChange={change}
                      disabled={busy}
                    />
                    <p>
                      {copy(
                        "每日按 UTC 结算。普通对话不计入，修改不会终止已经运行的任务。",
                        "Resets daily at midnight UTC. This excludes personal chat and does not interrupt running tasks."
                      )}
                    </p>
                    {validChange(state, "budget", value) && (
                      <Banner
                        type="warning"
                        closeIcon={null}
                        description={
                          Number(value) === 0
                            ? copy(
                                "后台模型工作将暂停，直至重新设置上限。",
                                "Background model work stays paused until you set a new limit."
                              )
                            : Number(value) <= limits.counted
                              ? copy(
                                  "用量已达到新上限，今日后台工作将暂停。",
                                  "Usage has reached this limit. Background work will stay paused today."
                                )
                              : copy(
                                  "后台工作可继续，可能产生模型费用。",
                                  "Background work may continue and incur model charges."
                                )
                        }
                      />
                    )}
                  </>
                )}
                {editing === "model" && state.model && (
                  <>
                    <ModelSelect
                      models={state.model.models}
                      value={value}
                      onChange={change}
                      disabled={busy}
                    />
                    <p>
                      {copy(
                        "同步更改 App 与 Web 的主会话模型。独立会话不受影响。",
                        "Changes the shared main chat model for the App and Web. Independent chats keep their own models."
                      )}
                    </p>
                  </>
                )}
                {editing === "policy" && policy && (
                  <>
                    <RadioGroup
                      value={value}
                      aria-label={titles.policy}
                      disabled={busy}
                      onChange={({ target }) => change(String(target.value))}
                    >
                      {policy.modes.map((mode) => (
                        <Radio key={mode} value={mode}>
                          {labels[mode]}
                        </Radio>
                      ))}
                    </RadioGroup>
                    <Banner
                      type={value === "auto" ? "warning" : "info"}
                      closeIcon={null}
                      description={
                        value === "auto"
                          ? copy(
                              "匹配规则的事件可以创建并执行工单，可能产生费用。工具审批仍适用。",
                              "Matching events can start tickets and incur costs. Tool approvals still apply."
                            )
                          : value === "off"
                            ? copy(
                                "记录事件，不进行模型评估。",
                                "Record events without model evaluation."
                              )
                            : copy(
                                "评估事件并保留建议，不自动创建工单。",
                                "Evaluate events and retain suggestions without starting tickets."
                              )
                      }
                    />
                    {policy.rules.length ? (
                      <ul>
                        {policy.rules.map((text, i) => (
                          <li key={i}>{safe(text)}</li>
                        ))}
                      </ul>
                    ) : (
                      <small>
                        {copy("尚未配置规则", "No rules configured")}
                      </small>
                    )}
                  </>
                )}
                {failure && (
                  <Banner
                    type="danger"
                    closeIcon={null}
                    description={failure}
                  />
                )}
              </div>
            </Modal>
          )}
        </>
      )}
    </section>
  );
}
