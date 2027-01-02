import { PageActions, PageAction } from "../../shell/PageActions.tsx";
import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Modal,
  Space,
  Spin,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconBell,
  IconList,
  IconDelete,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSetting,
} from "@douyinfe/semi-icons";
import { parseEventRule } from "../../../../src/agent/events/eval/event-rules.ts";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";
import type { PolicyRule } from "../../../../src/agent/events/eval/types.ts";
import type { AdminApi } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { RuleEditor, templates } from "./RuleEditor.tsx";
import {
  decisionTitle,
  matchedRuleTexts,
  readEvents,
  saveRules,
  type Copy,
  type EventsData,
} from "./rules.ts";
import { formatDateTime } from "../../shared/format.ts";
import { compactTokens } from "../usage/costs.ts";
import { periodLabels } from "../../shared/budget.ts";

export function Events({
  apiCall,
  paused,
  openTasks,
  openPending,
  openSettings,
}: {
  apiCall: AdminApi;
  paused: boolean;
  openTasks: (id?: string) => void;
  openPending?: () => void;
  openSettings: () => void;
}) {
  const { language, t } = useAdminLocale();
  const copy: Copy = (zh, en) => (language === "zh-CN" ? zh : en);
  const [data, set] = useState<EventsData>();
  const [revision, reload] = useState(0);
  const [failed, fail] = useState(false);
  const [busy, pending] = useState(false);
  const [error, warn] = useState<string>();
  const [notice, report] = useState<string>();
  const [editor, edit] = useState<{ rule?: PolicyRule }>();
  const [removing, remove] = useState<PolicyRule>();
  const lock = useRef(false);
  const refresh = () => {
    set(undefined);
    fail(false);
    warn(undefined);
    report(undefined);
    reload((v) => v + 1);
  };
  useEffect(() => {
    let active = true;
    void readEvents(apiCall).then(
      (value) => {
        if (active) set(value);
      },
      () => {
        if (active) fail(true);
      }
    );
    return () => {
      active = false;
    };
  }, [apiCall, revision]);
  const close = () => {
    remove(undefined);
    edit(undefined);
    warn(undefined);
  };
  const policy = data?.policy;
  const editable = !!policy?.editable && !paused && !busy;
  async function save(text?: string) {
    if (!data || !editable || lock.current) return;
    lock.current = true;
    pending(true);
    warn(undefined);
    report(undefined);
    try {
      const next = await saveRules(apiCall, data.policy, {
        id: (removing ?? editor?.rule)?.id,
        text,
      });
      set({ ...data, policy: next });
      close();
      report(copy("已保存策略版本 ", "Saved policy revision ") + next.revision);
    } catch (reason) {
      warn(
        reason instanceof AdminApiError && reason.status === 409
          ? copy(
              "策略已在别处更新。请关闭此窗口并刷新。",
              "Policy changed elsewhere. Close this panel and refresh."
            )
          : copy(
              "未确认保存结果。请关闭并刷新核对，避免重复提交。",
              "Save unconfirmed. Close and refresh to check before trying again."
            )
      );
    } finally {
      lock.current = false;
      pending(false);
    }
  }
  const safe = (value: string) =>
    memoryThreat(value)
      ? copy("敏感内容已隐藏", "Sensitive content hidden")
      : value;
  const modes = {
    auto: copy("自动创建工单", "Automatic tickets"),
    off: copy("仅记录事件", "Record only"),
    observe: copy("观察评估", "Observe"),
  };
  const states = {
    healthy: copy("正常", "Healthy"),
    starting: copy("启动中", "Starting"),
    failing: copy("读取失败", "Read failed"),
  };
  const labels = templates(copy);
  return (
    <div className="acp-settings" style={{ overflowWrap: "anywhere" }}>
      <PageActions>
        <PageAction
          label={t("Refresh")}
          icon={<IconRefresh />}
          onClick={refresh}
          disabled={busy}
        />
        <PageAction
          label={copy("评估与预算", "Evaluation and budget")}
          icon={<IconSetting />}
          onClick={openSettings}
        />
        <PageAction
          id="event-add"
          label={t("Add rule")}
          icon={<IconPlus />}
          disabled={!editable || (policy?.rules.length ?? 0) >= 20}
          onClick={() => edit({})}
        />
      </PageActions>
      {failed && (
        <Banner
          type="danger"
          description={copy(
            "无法读取策略，请刷新重试。",
            "Policy unavailable. Refresh to try again."
          )}
          closeIcon={null}
        />
      )}
      {!failed && !data && <Spin />}
      {data && policy && (
        <>
          <Card>
            <div className="acp-settings">
              <Space wrap>
                <Tag color={policy.acceptMode === "auto" ? "orange" : "blue"}>
                  {modes[policy.acceptMode]}
                </Tag>
                <Typography.Text>
                  {copy("策略版本 ", "Revision ")}
                  {policy.revision}
                </Typography.Text>
                <Typography.Text>
                  {t("Background budget")} ·{" "}
                  {data.limits?.periods
                    ? data.limits.periods
                        .map(
                          (row) =>
                            copy(...periodLabels[row.period]) +
                            " " +
                            compactTokens(row.used) +
                            " / " +
                            (row.limit === null
                              ? copy("不限", "No limit")
                              : compactTokens(row.limit))
                        )
                        .join(" · ")
                    : data.limits
                      ? copy("剩余 ", "Remaining ") +
                        compactTokens(data.limits.remainingTokens) +
                        " Token"
                      : t("Unavailable")}
                </Typography.Text>
              </Space>
              <Space wrap>
                {(["container-health", "download-completed"] as const).map(
                  (id) => {
                    const status = data.health?.get(id);
                    return (
                      <Tag
                        key={id}
                        color={
                          status === "healthy"
                            ? "green"
                            : status === "failing"
                              ? "orange"
                              : "grey"
                        }
                      >
                        {id === "container-health"
                          ? copy("容器健康", "Container health")
                          : copy("下载完成", "Download completed")}{" "}
                        ·{" "}
                        {status
                          ? states[status]
                          : data.health
                            ? copy("未启用", "Disabled")
                            : t("Unavailable")}
                      </Tag>
                    );
                  }
                )}
              </Space>
              <Typography.Text type="tertiary">
                {copy(
                  "规则根据已启用来源的变化进行评估。定时任务按时间触发。工单执行仍受权限与审批限制，已启动的任务可到任务中心查看或停止。",
                  "Rules evaluate changes from enabled sources. Schedules run by time. Permissions and approvals still apply. Review or stop existing work in the task center."
                )}
              </Typography.Text>
              {data.health && data.health.size === 0 && (
                <Typography.Text type="tertiary">
                  {copy(
                    "在主机配置 THEBE_SOURCES 后重启 Core 以启用事件源。",
                    "Set THEBE_SOURCES on the host and restart Core to enable event sources."
                  )}
                </Typography.Text>
              )}
            </div>
          </Card>
          {!policy.editable && (
            <Banner
              type="warning"
              description={copy(
                "此策略含敏感内容或 Core 不支持条件规则，当前仅供查看。",
                "Read only. This policy contains sensitive text or Core lacks event condition support."
              )}
              closeIcon={null}
            />
          )}
          {(paused || data.limits?.paused) && (
            <Banner
              type="warning"
              description={
                paused
                  ? copy(
                      "维护期间暂停编辑。",
                      "Editing paused for maintenance."
                    )
                  : copy(
                      "后台预算已耗尽，暂停自动评估。",
                      "Budget exhausted. Automatic assessment is paused."
                    )
              }
              closeIcon={null}
            />
          )}
          {notice && <Banner type="success" description={notice} />}
          <Tabs type="line">
            <TabPane
              itemKey="rules"
              tab={copy("规则", "Rules") + " · " + policy.rules.length}
            >
              <div className="acp-settings">
                {!policy.rules.length && (
                  <Typography.Text>
                    {copy(
                      "从模板创建第一条规则。",
                      "Add your first rule from a template."
                    )}
                  </Typography.Text>
                )}
                {policy.rules.map((rule) => {
                  const parsed = parseEventRule(rule.text);
                  return (
                    <Card
                      key={rule.id}
                      title={
                        parsed
                          ? labels[parsed.kind] +
                            (parsed.target ? " · " + safe(parsed.target) : "")
                          : copy("通用规则", "General rule")
                      }
                      headerExtraContent={
                        <Space spacing="tight">
                          <Tooltip content={t("Edit")}>
                            <Button
                              aria-label={t("Edit")}
                              icon={<IconEdit />}
                              disabled={!editable}
                              theme="borderless"
                              onClick={() => edit({ rule })}
                            />
                          </Tooltip>
                          <Tooltip content={t("Remove")}>
                            <Button
                              aria-label={t("Remove")}
                              icon={<IconDelete />}
                              disabled={!editable}
                              type="danger"
                              theme="borderless"
                              onClick={() => remove(rule)}
                            />
                          </Tooltip>
                        </Space>
                      }
                    >
                      {safe(parsed?.instruction ?? rule.text)}
                    </Card>
                  );
                })}
              </div>
            </TabPane>
            <TabPane
              itemKey="history"
              tab={copy("评估历史", "Decision history")}
            >
              <div className="acp-settings">
                <Space wrap>
                  <PageAction
                    icon={<IconList />}
                    label={t("Task center")}
                    onClick={() => openTasks()}
                  />
                  <Typography.Text type="tertiary">
                    {copy("最近 100 条决策", "Latest 100 decisions")}
                  </Typography.Text>
                </Space>
                {!data.decisions ? (
                  <Typography.Text>{t("Unavailable")}</Typography.Text>
                ) : !data.decisions.length ? (
                  <Typography.Text>
                    {copy("暂无评估历史。", "No decisions yet.")}
                  </Typography.Text>
                ) : (
                  data.decisions.map((item) => {
                    const ticket =
                      item.acceptedTicketId ||
                      item.attachedTicketId ||
                      item.ticketId;
                    const status = ticket
                      ? copy("已关联工单", "Ticket linked")
                      : item.dismissed
                        ? copy("已忽略", "Dismissed")
                        : item.outcome === "unavailable"
                          ? t("Unavailable")
                          : item.candidate
                            ? copy("待复核", "Needs review")
                            : item.wouldAccept
                              ? copy("建议处理", "Would accept")
                              : copy("跳过", "Skipped");
                    return (
                      <Card key={item.id}>
                        <div className="acp-settings">
                          <Space wrap>
                            <Tag>{status}</Tag>
                            <Typography.Text type="tertiary">
                              {formatDateTime(item.at)}
                            </Typography.Text>
                            {!ticket &&
                              item.candidate &&
                              !item.dismissed &&
                              openPending && (
                                <PageAction
                                  icon={<IconBell />}
                                  label={t("Needs attention")}
                                  onClick={openPending}
                                />
                              )}
                            {ticket && (
                              <PageAction
                                icon={<IconList />}
                                label={copy(
                                  "查看工单与执行操作",
                                  "Review ticket and controls"
                                )}
                                onClick={() => openTasks(ticket)}
                              />
                            )}
                          </Space>
                          <Typography.Text strong>
                            {safe(decisionTitle(item))}
                          </Typography.Text>
                          {item.intent && item.reason && (
                            <span>{safe(item.reason)}</span>
                          )}
                          {matchedRuleTexts(item).map((text, i) => (
                            <Typography.Text type="tertiary" key={i}>
                              {copy("命中规则", "Matched rule")} · {safe(text)}
                            </Typography.Text>
                          ))}
                        </div>
                      </Card>
                    );
                  })
                )}
              </div>
            </TabPane>
          </Tabs>
          {editor && (
            <RuleEditor
              data={data}
              rule={editor.rule}
              paused={paused}
              busy={busy}
              copy={copy}
              error={error}
              onClose={close}
              onSave={save}
            />
          )}
          {removing && (
            <Modal
              visible
              title={copy("移除此规则？", "Remove this rule?")}
              okText={t("Remove")}
              cancelText={t("Cancel")}
              okButtonProps={{ type: "danger", disabled: !editable || !!error }}
              confirmLoading={busy}
              onCancel={() => {
                if (!busy) close();
              }}
              onOk={() => void save()}
            >
              <p>{safe(removing.text)}</p>
              <p>
                {copy("不会取消现有工单。", "Existing tickets will continue.")}
              </p>
              {error && (
                <Banner type="danger" description={error} closeIcon={null} />
              )}
            </Modal>
          )}
        </>
      )}
    </div>
  );
}
