import { useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Select,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  NOTICE_CATEGORIES,
  NOTICE_PRIORITIES,
  type NoticeCategory,
  type NoticePriority,
  type NotificationSettings,
  type NotificationTarget,
  type QuietHours,
} from "../../../../src/agent/communication/notifications/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { when, type AdminApi } from "../../shared/types.ts";
import {
  previewRoutes,
  validMinutes,
  validQuiet,
  type Route,
} from "./notification-actions.ts";

export function useCopy() {
  const { language } = useAdminLocale();
  return (zh: string, en: string) => (language === "zh-CN" ? zh : en);
}
function useOptions() {
  const copy = useCopy();
  const labels = {
    attention: copy("需处理", "Needs attention"),
    completed: copy("已完成", "Completed"),
    failed: copy("失败", "Failed"),
    budget: copy("预算", "Budget"),
    watchdog: copy("运行监控", "Watchdog"),
    source_health: copy("事件源健康", "Source health"),
    pipeline: copy("资源处理", "Pipeline"),
    low: copy("低", "Low"),
    normal: copy("普通", "Normal"),
    critical: copy("紧急", "Critical"),
  };
  const option = (value: keyof typeof labels) => ({
    value,
    label: labels[value],
  });
  return {
    categories: NOTICE_CATEGORIES.map(option),
    priorities: NOTICE_PRIORITIES.map(option),
  };
}
const full = { width: "100%" };
function Quiet({
  value,
  change,
  label,
}: {
  value?: QuietHours;
  change: (value?: QuietHours) => void;
  label: string;
}) {
  const copy = useCopy();
  return (
    <div className="field-wide quick-links">
      <Checkbox
        checked={!!value}
        onChange={(e) =>
          change(
            e.target.checked ? { start: "23:00", end: "07:00" } : undefined
          )
        }
      >
        {label}
      </Checkbox>
      {value && (
        <>
          <div className="row-actions">
            {(["start", "end"] as const).map((key) => (
              <label key={key}>
                {key === "start" ? copy("开始", "Start") : copy("结束", "End")}
                <Input
                  placeholder="HH:mm"
                  maxLength={5}
                  value={value[key]}
                  onChange={(text) => change({ ...value, [key]: text })}
                />
              </label>
            ))}
          </div>
          <label>
            {copy(
              "时区，留空使用 Core 时区",
              "Time zone, blank uses Core time"
            )}
            <Input
              placeholder="Asia/Shanghai"
              value={value.timeZone ?? ""}
              onChange={(timeZone) =>
                change({ ...value, timeZone: timeZone || undefined })
              }
            />
          </label>
          {!validQuiet(value) && (
            <small role="alert">
              {copy(
                "请填写不相同的 24 小时时刻和有效时区。",
                "Use two different 24-hour times and a valid time zone."
              )}
            </small>
          )}
        </>
      )}
    </div>
  );
}
export type TargetPolicy = Pick<
  NotificationTarget,
  "categories" | "minPriority" | "quietHours" | "digest"
>;
export function TargetRouting({
  value,
  change,
}: {
  value: TargetPolicy;
  change: (v: TargetPolicy) => void;
}) {
  const copy = useCopy();
  const { categories, priorities } = useOptions();
  const digest = value.digest;
  return (
    <>
      <label className="field-wide">
        {copy("通知类别", "Categories")}
        <Select
          aria-label={copy("通知类别", "Categories")}
          style={full}
          multiple
          value={
            value.categories === "all"
              ? [...NOTICE_CATEGORIES]
              : value.categories
          }
          optionList={categories}
          onChange={(selection) => {
            const selected = selection as NoticeCategory[];
            change({
              ...value,
              categories:
                selected.length === categories.length ? "all" : selected,
            });
          }}
        />
      </label>
      <label className="field-wide">
        {copy("最低优先级", "Minimum priority")}
        <Select
          aria-label={copy("最低优先级", "Minimum priority")}
          style={full}
          value={value.minPriority ?? "low"}
          optionList={priorities}
          onChange={(minPriority) =>
            change({ ...value, minPriority: minPriority as NoticePriority })
          }
        />
      </label>
      <Quiet
        value={value.quietHours}
        change={(quietHours) => change({ ...value, quietHours })}
        label={copy(
          "自定义免打扰时间，关闭后沿用全局设置",
          "Override quiet hours, otherwise use global settings"
        )}
      />
      <Checkbox
        className="field-wide"
        checked={!!digest}
        onChange={(e) =>
          change({
            ...value,
            digest: e.target.checked
              ? { windowMinutes: 30, categories: [...NOTICE_CATEGORIES] }
              : undefined,
          })
        }
      >
        {copy("合并非紧急通知", "Group noncritical notices")}
      </Checkbox>
      {digest && (
        <>
          <label>
            {copy("汇总间隔（分钟）", "Digest interval (minutes)")}
            <InputNumber
              style={full}
              min={1}
              max={1440}
              value={digest.windowMinutes}
              onChange={(v) =>
                change({
                  ...value,
                  digest: { ...digest, windowMinutes: Number(v) },
                })
              }
            />
          </label>
          <label>
            {copy("汇总类别", "Digest categories")}
            <Select
              aria-label={copy("汇总类别", "Digest categories")}
              style={full}
              multiple
              value={digest.categories}
              optionList={categories}
              onChange={(selection) =>
                change({
                  ...value,
                  digest: {
                    ...digest,
                    categories: selection as NoticeCategory[],
                  },
                })
              }
            />
          </label>
          {!validMinutes(digest.windowMinutes) && (
            <small>
              {copy(
                "请输入 1–1440 之间的整数",
                "Use whole minutes from 1 to 1440"
              )}
            </small>
          )}
        </>
      )}
    </>
  );
}

export function GlobalRouting({
  settings,
  save,
  busy,
  close,
}: {
  settings: NotificationSettings;
  save: (settings: NotificationSettings) => Promise<boolean>;
  busy: boolean;
  close: () => void;
}) {
  const { t } = useAdminLocale();
  const copy = useCopy();
  const [rateLimitPerHour, setRate] = useState(settings.rateLimitPerHour);
  const [criticalBypassesQuietHours, bypass] = useState(
    settings.criticalBypassesQuietHours
  );
  const [defaultQuietHours, quiet] = useState(settings.defaultQuietHours);
  const valid =
    Number.isInteger(rateLimitPerHour) &&
    rateLimitPerHour >= 0 &&
    rateLimitPerHour <= 10000 &&
    validQuiet(defaultQuietHours);
  return (
    <Modal
      visible
      title={copy("全局投递规则", "Delivery defaults")}
      okText={t("Save")}
      cancelText={t("Cancel")}
      confirmLoading={busy}
      okButtonProps={{ disabled: !valid || busy }}
      onCancel={() => {
        if (!busy) close();
      }}
      onOk={() =>
        save({
          ...settings,
          rateLimitPerHour,
          criticalBypassesQuietHours,
          defaultQuietHours,
        })
      }
    >
      <div className="form-grid">
        <label className="field-wide">
          {copy(
            "每个目标每小时上限，0 为不限。紧急通知不受限制。",
            "Per target per hour. Zero is unlimited. Critical notices bypass the limit."
          )}
          <InputNumber
            style={full}
            min={0}
            max={10000}
            value={rateLimitPerHour}
            onChange={(value) => setRate(value === "" ? NaN : Number(value))}
          />
        </label>
        <Quiet
          value={defaultQuietHours}
          change={quiet}
          label={copy("默认免打扰时间", "Default quiet hours")}
        />
        <Checkbox
          className="field-wide"
          checked={criticalBypassesQuietHours}
          onChange={(e) => bypass(!!e.target.checked)}
        >
          {copy("紧急通知跳过免打扰", "Critical notices bypass quiet hours")}
        </Checkbox>
      </div>
    </Modal>
  );
}

export function RoutePreview({
  api,
  settings,
  close,
}: {
  api: AdminApi;
  settings: NotificationSettings;
  close: () => void;
}) {
  const { language, t } = useAdminLocale();
  const copy = useCopy();
  const { categories, priorities } = useOptions();
  const [category, setCategory] = useState<NoticeCategory>("pipeline");
  const [priority, setPriority] = useState<NoticePriority>("normal");
  const [result, setResult] = useState<Route[]>();
  const [failed, fail] = useState(false);
  const [pending, start] = useState(false);
  async function run() {
    if (pending) return;
    start(true);
    fail(false);
    setResult(undefined);
    try {
      setResult(
        (await previewRoutes(api, settings, category, priority)).targets
      );
    } catch {
      fail(true);
    } finally {
      start(false);
    }
  }
  const decision = {
    queue: copy("将入队", "Would queue"),
    quiet: copy("免打扰", "Quiet hours"),
    digest: copy("加入汇总", "Would group"),
    duplicate: copy("重复目标", "Duplicate"),
    disabled: copy("已停用", "Disabled"),
    unavailable: copy("缺少渠道", "Missing channel"),
    filtered: copy("规则已过滤", "Filtered"),
    rate_limited: copy("已达上限", "Rate limited"),
  };
  return (
    <Modal
      visible
      title={copy("投递试运行", "Preview routing")}
      footer={null}
      onCancel={close}
    >
      <div className="form-grid">
        <Typography.Text className="field-wide">
          {copy(
            "仅检查已保存的路由规则，不发送、不消耗配额，也不验证凭据或收件地址。",
            "Check saved rules without sending, spending quota or validating credentials and destinations."
          )}
        </Typography.Text>
        <label>
          {copy("通知类别", "Category")}
          <Select
            aria-label={copy("通知类别", "Category")}
            style={full}
            value={category}
            optionList={categories}
            disabled={pending}
            onChange={(value) => {
              setCategory(value as NoticeCategory);
              setResult(undefined);
            }}
          />
        </label>
        <label>
          {copy("优先级", "Priority")}
          <Select
            aria-label={copy("优先级", "Priority")}
            style={full}
            value={priority}
            optionList={priorities}
            disabled={pending}
            onChange={(value) => {
              setPriority(value as NoticePriority);
              setResult(undefined);
            }}
          />
        </label>
        <div className="field-wide row-actions">
          <Button theme="solid" loading={pending} onClick={() => void run()}>
            {copy("检查路由", "Check routing")}
          </Button>
          <Button onClick={close}>{t("Close")}</Button>
        </div>
        {failed && (
          <Banner
            className="field-wide"
            type="warning"
            closeIcon={null}
            description={copy(
              "无法试运行。请刷新并检查 Core 版本。",
              "Preview unavailable. Refresh and check the Core version."
            )}
          />
        )}
        {result?.map((row, index) => (
          <div className="field-wide row-actions" key={row.targetId}>
            <strong>{settings.targets[index]?.label || row.targetId}</strong>
            <Tag color={row.decision === "queue" ? "green" : "grey"}>
              {decision[row.decision]}
            </Tag>
            {row.notBefore && <span>{when(row.notBefore, language)}</span>}
          </div>
        ))}
      </div>
    </Modal>
  );
}
