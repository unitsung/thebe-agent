import { PageAction } from "../../shell/PageActions.tsx";
import { useState } from "react";
import {
  Banner,
  Button,
  Empty,
  Form,
  Modal,
  SideSheet,
  Space,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconList,
  IconPlay,
  IconRefresh,
  IconSave,
} from "@douyinfe/semi-icons";
import {
  expertName,
  expertReadTools,
  expertWriteTools,
} from "../../../../src/agent/orchestration/subagents/expert-settings.ts";
import {
  pathName,
  when,
  type AdminApi,
  type Json,
} from "../../shared/types.ts";
import { modelChoices, modelKey } from "../models/model-settings.ts";
import {
  activeRun,
  availableModels,
  catalog,
  profileInput,
  profilesPath,
  root,
  sessions,
  worker,
  type ExpertDraft,
  type Profile,
  type Worker,
} from "./contracts.ts";
import { useExpertCopy, useMutation, useRead } from "./request.ts";

export type Panel =
  | { kind: "run"; profile: Profile }
  | { kind: "receipt"; id: string }
  | { kind: "editor"; name?: string; source?: string };
type Props = {
  apiCall: AdminApi;
  paused: boolean;
  panel: Panel;
  close: () => void;
  changed: (id?: string) => void;
  openTasks: () => void;
};

export function LoadFailure({
  error,
  reload,
}: {
  error: unknown;
  reload: () => void;
}) {
  const { failure, t } = useExpertCopy();
  return (
    <div className="row-actions">
      <Typography.Text type="danger">{failure(error)}</Typography.Text>
      <Button icon={<IconRefresh />} onClick={reload}>
        {t("Retry")}
      </Button>
    </div>
  );
}

export function ExpertPanel(props: Props) {
  const { panel, apiCall, close, paused } = props;
  const { copy, t, failure } = useExpertCopy();
  const action = useMutation();
  const [changed, setChanged] = useState(false);
  const locked = paused || action.busy;
  const title =
    panel.kind === "run"
      ? panel.profile.name
      : panel.kind === "receipt"
        ? copy("Run receipt", "执行回执")
        : panel.name || copy("New expert", "新建子代理");
  function dismiss() {
    if (action.busy) return;
    if (!changed) return close();
    Modal.confirm({
      title: copy("Discard unsaved changes?", "放弃未保存的更改？"),
      okText: copy("Discard", "放弃"),
      cancelText: t("Cancel"),
      onOk: close,
    });
  }
  return (
    <SideSheet
      visible
      maskClosable={false}
      width="min(520px,100vw)"
      title={
        panel.kind === "receipt" ? (
          <div className="row-actions">
            {title}
            <PageAction
              icon={<IconList />}
              label={copy("Open task center", "前往任务中心")}
              onClick={props.openTasks}
            />
          </div>
        ) : (
          title
        )
      }
      onCancel={dismiss}
    >
      <div className="expert-sheet">
        {Boolean(action.error) && (
          <Banner
            closeIcon={null}
            type="danger"
            description={failure(action.error)}
          />
        )}
        {panel.kind === "editor" ? (
          <Editor
            apiCall={apiCall}
            panel={panel}
            locked={locked}
            dirty={() => setChanged(true)}
            save={(body) =>
              action.run(async () => {
                const saved = await apiCall(profilesPath, "POST", body);
                if (saved.ok !== true || saved.name !== body.name)
                  throw new Error("Incompatible response");
                props.changed();
              })
            }
            remove={() =>
              Modal.confirm({
                title: copy("Delete this expert?", "删除这个子代理？"),
                content: panel.name,
                okType: "danger",
                okText: t("Remove"),
                cancelText: t("Cancel"),
                onOk: () =>
                  action.run(async () => {
                    if (locked || !panel.name) return;
                    const result = await apiCall(
                      profilesPath + "/" + pathName(panel.name),
                      "DELETE"
                    );
                    if (result.removed !== panel.name)
                      throw new Error("Incompatible response");
                    props.changed();
                  }),
              })
            }
          />
        ) : panel.kind === "run" ? (
          <Launch
            apiCall={apiCall}
            profile={panel.profile}
            locked={locked}
            dirty={() => setChanged(true)}
            launch={(parentSessionId, task) =>
              action.run(async () => {
                if (locked) return;
                const run = worker(
                  await apiCall(root, "POST", {
                    parentSessionId,
                    task,
                    profileName: panel.profile.name,
                  })
                );
                if (
                  run.parentSessionId !== parentSessionId ||
                  run.profileName !== panel.profile.name
                )
                  throw new Error("Incompatible response");
                props.changed(run.runId);
              })
            }
          />
        ) : (
          <Receipt
            apiCall={apiCall}
            id={panel.id}
            locked={locked}
            cancel={() =>
              Modal.confirm({
                title: copy("Cancel this run?", "取消这次运行？"),
                content: panel.id,
                okType: "danger",
                okText: copy("Cancel run", "取消运行"),
                cancelText: copy("Keep running", "继续运行"),
                onOk: () =>
                  action.run(async () => {
                    if (locked) return;
                    const cancelled = worker(
                      await apiCall(
                        root + "/" + pathName(panel.id) + "/cancel",
                        "POST",
                        {}
                      ),
                      panel.id
                    );
                    props.changed(cancelled.runId);
                  }),
              })
            }
          />
        )}
      </div>
    </SideSheet>
  );
}

function editorData(data: Json): ExpertDraft {
  if (typeof data.systemPrompt === "string") {
    const profile = catalog({ profiles: [data], expertSettings: 1 })
      .profiles[0]!;
    if (profile.scope !== "global") throw new Error("Incompatible response");
    return { ...profile, systemPrompt: data.systemPrompt };
  }
  const row = data.expert as Json | undefined;
  if (
    !row ||
    typeof row.systemPrompt !== "string" ||
    typeof row.slug !== "string" ||
    typeof row.description !== "string"
  )
    throw new Error("Incompatible response");
  return {
    name: row.slug,
    description: row.description,
    systemPrompt: row.systemPrompt,
    readOnly: true,
  };
}

function Editor({
  apiCall,
  panel,
  locked,
  dirty,
  save,
  remove,
}: {
  apiCall: AdminApi;
  panel: Extract<Panel, { kind: "editor" }>;
  locked: boolean;
  dirty: () => void;
  save: (body: Json) => Promise<void>;
  remove: () => void;
}) {
  const { copy, t } = useExpertCopy();
  const models = useRead(apiCall, "/v1/model", availableModels);
  const path = panel.name
    ? profilesPath + "/" + pathName(panel.name)
    : (panel.source ?? "");
  const settings = useRead(apiCall, path, editorData);
  const [invalid, setInvalid] = useState(false);
  if (models.error)
    return <LoadFailure error={models.error} reload={models.reload} />;
  if (settings.error)
    return <LoadFailure error={settings.error} reload={settings.reload} />;
  if (!models.data || (path && !settings.data)) return <Spin />;
  const draft = settings.data;
  if (panel.name && draft?.name !== panel.name)
    return <Banner type="danger" description={t("Incompatible response")} />;
  const options = modelChoices(models.data).map(({ label, model }) => ({
    label,
    value: modelKey(model),
  }));
  return (
    <>
      {panel.source && (
        <Banner
          closeIcon={null}
          type="warning"
          description={copy(
            "Review these external instructions before saving a local copy.",
            "保存到本地之前，请核对外部来源提供的指令。"
          )}
        />
      )}
      <Form
        disabled={locked}
        onValueChange={dirty}
        onSubmit={async (values) => {
          if (locked) return;
          const body = profileInput(values, models.data!, panel.name);
          setInvalid(!body);
          if (body) await save(body);
        }}
      >
        <Form.Input
          field="name"
          initValue={draft?.name}
          label={copy("Expert ID", "子代理标识")}
          disabled={!!panel.name}
          maxLength={64}
          validate={(value) =>
            expertName.test(value || "")
              ? ""
              : copy(
                  "Use lowercase letters, digits, underscores and hyphens. Start with a letter or digit.",
                  "用小写字母或数字开头，可包含下划线和连字符。"
                )
          }
        />
        <Form.Input
          field="description"
          label={t("Description")}
          initValue={draft?.description}
        />
        <Form.TextArea
          field="systemPrompt"
          label={copy("Instructions", "指令")}
          rows={6}
          initValue={draft?.systemPrompt}
          validate={(v) => (v?.trim() ? "" : t("Required field"))}
        />
        <Form.Select
          field="model"
          label={t("Model")}
          initValue={draft?.model ? modelKey(draft.model) : ""}
          optionList={[
            { label: copy("Use parent model", "沿用父会话模型"), value: "" },
            ...options,
          ]}
        />
        <Form.Select
          field="tools"
          multiple
          filter
          maxTagCount={4}
          label={copy("Allowed tools", "允许使用的工具")}
          initValue={draft?.tools ?? []}
          optionList={[...expertReadTools, ...expertWriteTools].map(
            (value) => ({ value, label: value })
          )}
        />
        <Form.Checkbox
          field="allowWrites"
          noLabel
          initValue={draft?.readOnly === false}
        >
          {copy(
            "Allow edit and write requests under the parent’s approval policy",
            "允许按父会话审批策略请求 edit 和 write"
          )}
        </Form.Checkbox>
        <p className="row-secondary">
          {copy(
            "Read-only by default. Only selected tools available to the parent can run. No parent transcript or full access is inherited.",
            "默认只读。仅可使用父会话可用且已选中的工具，不继承父会话记录或完全访问权限。"
          )}
        </p>
        <div className="expert-limits">
          <Form.InputNumber
            field="maxTurns"
            label={copy("Turn limit", "轮次上限")}
            min={1}
            precision={0}
            initValue={draft?.maxTurns ?? 5}
          />
          <Form.InputNumber
            field="maxTokens"
            label={copy("Token budget", "Token 预算")}
            min={1}
            precision={0}
            placeholder={copy("Optional", "可选")}
            initValue={draft?.maxTokens}
          />
        </div>
        <p className="row-secondary">
          {copy(
            "Checks input, output and cache writes after each turn. One turn can exceed the budget. Missing usage stops the run.",
            "每轮结束后检查输入、输出和缓存写入。单轮可能超出预算，无法获取用量时停止。"
          )}
        </p>
        {invalid && (
          <Banner
            type="danger"
            closeIcon={null}
            description={copy(
              "Check the limits, available model and write-tool permission.",
              "请核对轮次和预算、模型可用性及写入工具权限。"
            )}
          />
        )}
        <div className="row-actions expert-save-actions">
          <Button
            id="experts-save"
            htmlType="submit"
            theme="solid"
            disabled={locked}
            icon={<IconSave />}
          >
            {t("Save")}
          </Button>
          {panel.name && (
            <Button
              icon={<IconDelete />}
              type="danger"
              disabled={locked}
              onClick={remove}
            >
              {t("Remove")}
            </Button>
          )}
        </div>
      </Form>
    </>
  );
}

function Launch({
  apiCall,
  profile,
  locked,
  dirty,
  launch,
}: {
  apiCall: AdminApi;
  profile: Profile;
  locked: boolean;
  dirty: () => void;
  launch: (parent: string, task: string) => Promise<void>;
}) {
  const { copy, t } = useExpertCopy();
  const parents = useRead(apiCall, "/v1/session/status", sessions);
  if (parents.error)
    return <LoadFailure error={parents.error} reload={parents.reload} />;
  if (!parents.data) return <Spin />;
  if (!parents.data.length)
    return (
      <Empty
        description={copy(
          "Start a conversation in Chat first.",
          "请先在聊天中新建会话。"
        )}
      />
    );
  return (
    <>
      <Typography.Text>{profile.description}</Typography.Text>
      <Banner
        closeIcon={null}
        type={profile.readOnly ? "info" : "warning"}
        description={
          profile.readOnly
            ? copy(
                "Read-only. The expert receives your task without parent history.",
                "只读。子代理只接收本次任务，不读取父会话记录。"
              )
            : copy(
                "This profile can request changes. Review the tools and choose the parent for approvals.",
                "此子代理可以请求更改。请检查工具并选择用于审批的父会话。"
              )
        }
      />
      <p>{profile.tools?.join(" · ") || copy("No tools", "无工具")}</p>
      <Form
        disabled={locked}
        onValueChange={dirty}
        onSubmit={(values) => {
          if (
            !locked &&
            typeof values.task === "string" &&
            values.task.trim() &&
            parents.data?.some((item) => item.value === values.parent)
          )
            return launch(String(values.parent), values.task.trim());
        }}
      >
        <Form.Select
          field="parent"
          filter
          label={copy("Parent conversation", "父会话")}
          optionList={parents.data}
          rules={[{ required: true, message: t("Required field") }]}
        />
        <Form.TextArea
          field="task"
          rows={6}
          label={copy("Task", "任务")}
          validate={(v) => (v?.trim() ? "" : t("Required field"))}
        />
        <Button
          id="experts-run"
          htmlType="submit"
          icon={<IconPlay />}
          theme="solid"
          disabled={locked}
        >
          {copy("Run expert", "运行子代理")}
        </Button>
      </Form>
    </>
  );
}

export function Status({ run }: { run: Worker }) {
  const { copy } = useExpertCopy();
  const labels = {
    queued: copy("Queued", "排队中"),
    running: copy("Running", "运行中"),
    completed: copy("Completed", "已完成"),
    failed: copy("Failed", "失败"),
    cancelled: copy("Cancelled", "已取消"),
    interrupted: copy("Interrupted", "已中断"),
  };
  return (
    <Tag
      color={
        activeRun(run)
          ? "blue"
          : run.status === "completed"
            ? "green"
            : run.status === "failed"
              ? "red"
              : "grey"
      }
    >
      {labels[run.status]}
    </Tag>
  );
}

function Receipt({
  apiCall,
  id,
  locked,
  cancel,
}: {
  apiCall: AdminApi;
  id: string;
  locked: boolean;
  cancel: () => void;
}) {
  const { copy, t, language } = useExpertCopy();
  const snapshot = useRead(
    apiCall,
    root + "/" + pathName(id),
    worker,
    activeRun
  );
  if (snapshot.error)
    return <LoadFailure error={snapshot.error} reload={snapshot.reload} />;
  const run = snapshot.data;
  if (!run) return <Spin />;
  if (run.runId !== id)
    return <Banner type="danger" description={t("Incompatible response")} />;
  return (
    <>
      <Space wrap>
        <Typography.Text strong>{run.profileName}</Typography.Text>
        <Status run={run} />
        <span>
          {run.turns} / {run.maxTurns} {copy("turns", "轮")}
        </span>
      </Space>
      <div className="row-secondary">
        {id}
        <br />
        {copy("Parent", "父会话")} · {run.parentSessionId}
        <br />
        {when(run.createdAt, language)}{" "}
        {run.finishedAt && " → " + when(run.finishedAt, language)}
      </div>
      <Typography.Text strong>{copy("Task", "任务")}</Typography.Text>
      <div className="expert-text">{run.task}</div>
      {run.error && (
        <Banner closeIcon={null} type="danger" description={run.error} />
      )}
      {(run.result || run.responseText) && (
        <>
          <Typography.Text strong>
            {activeRun(run)
              ? copy("Current output", "当前输出")
              : copy("Result", "结果")}
          </Typography.Text>
          <div className="expert-text">{run.result || run.responseText}</div>
        </>
      )}
      {run.artifactId && (
        <Typography.Text copyable>
          {copy("Report ID", "报告 ID")} · {run.artifactId}
        </Typography.Text>
      )}
      {activeRun(run) && (
        <Button
          disabled={locked}
          id="experts-cancel"
          type="danger"
          onClick={cancel}
        >
          {copy("Cancel run", "取消运行")}
        </Button>
      )}
      <Typography.Text strong>{copy("Run log", "运行日志")}</Typography.Text>
      {run.activity?.map((item) => (
        <div key={item.id} className="expert-event">
          <time>{when(item.at, language)}</time>
          <span>
            {item.title === "token_budget"
              ? copy("Token use", "Token 用量")
              : item.title}
            {item.detail && " · " + item.detail}
          </span>
        </div>
      ))}
    </>
  );
}
