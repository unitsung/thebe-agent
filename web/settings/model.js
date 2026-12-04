// Pure form-to-payload logic for the Settings app. No React, no network.
import { formatDateTime, translate } from "../i18n/index.js";

export const REDACTED = "***REDACTED***";

export const CATEGORIES = [
  ["attention", "需要关注"],
  ["completed", "已完成"],
  ["failed", "失败"],
  ["budget", "预算"],
  ["watchdog", "看门狗"],
  ["source_health", "来源健康"],
  ["pipeline", "流水线"],
];

export const PRIORITIES = [
  ["low", "全部（低及以上）"],
  ["normal", "普通及以上"],
  ["critical", "仅紧急"],
];

const PLATFORM_LABELS = {
  telegram: "Telegram",
  wechat: "微信",
  qq: "QQ",
  imessage: "iMessage",
  webhook: "Webhook",
  smtp: "邮件（SMTP）",
  email: "邮件",
  slack: "Slack",
  discord: "Discord",
  bark: "Bark",
};

const DEVICE_PLATFORM_LABELS = {
  ios: "iOS",
  macos: "macOS",
  ipados: "iPadOS",
  android: "Android",
  web: "网页端",
};

const ROLE_LABELS = {
  owner: "主会话所有者",
  member: "成员",
  guest: "访客",
};

const PUSH_STATUS_LABELS = {
  configured: "已配置",
  available: "服务可用",
  enabled: "已启用",
  environment: "推送环境",
  registeredDevices: "已注册设备数",
  topic: "推送主题",
  pairingRequired: "需要配对",
  keyId: "密钥编号",
  teamId: "团队编号",
  relay: "中继服务",
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function platformLabel(platform) {
  const key = String(platform ?? "").toLowerCase();
  const label = PLATFORM_LABELS[key] ?? platform;
  return label ? translate(label) : translate("未知平台");
}

export function devicePlatformLabel(platform) {
  const key = String(platform ?? "").toLowerCase();
  const label = DEVICE_PLATFORM_LABELS[key] ?? platform;
  return label ? translate(label) : translate("设备");
}

export function roleLabel(role) {
  return ROLE_LABELS[role] ? translate(ROLE_LABELS[role]) : (role ?? "");
}

export function pushStatusKeyLabel(key) {
  return PUSH_STATUS_LABELS[key] ? translate(PUSH_STATUS_LABELS[key]) : key;
}

export function formatPushStatusValue(value) {
  if (typeof value === "boolean") return translate(value ? "是" : "否");
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function localizePausedNotice(notice) {
  if (typeof notice !== "string" || !notice.trim()) return "";
  if (
    notice.includes("Automatic work is paused") ||
    notice.includes("Your chat is not limited")
  ) {
    return translate("后台自动任务已暂停至明日，正常聊天不受限制。");
  }
  return notice;
}

export function isRedacted(value) {
  return value === REDACTED;
}

/** True when a value coming back from the server mask is unchanged by the user. */
export function redactedEqual(a, b) {
  return typeof a === "string" && a === b;
}

export function categoryLabel(id) {
  const label = CATEGORIES.find(([key]) => key === id)?.[1];
  return label ? translate(label) : id;
}

export function categoriesSummary(categories) {
  if (categories === "all" || !Array.isArray(categories))
    return translate("全部类别");
  const joined = categories.map(categoryLabel).join(translate("、"));
  return joined || translate("无");
}

export function priorityLabel(priority) {
  const label =
    PRIORITIES.find(([key]) => key === priority)?.[1] ?? PRIORITIES[0][1];
  return translate(label);
}

export function formatQuietHours(quietHours) {
  if (!quietHours?.start || !quietHours?.end) return translate("未设置");
  const zone = quietHours.timeZone
    ? translate("（{zone}）", { zone: quietHours.timeZone })
    : "";
  return `${quietHours.start}–${quietHours.end}${zone}`;
}

function validTimeZone(zone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns `{start, end, timeZone}` text inputs into a quiet-hours value.
 * Both times empty means off (`value: null`).
 */
export function parseQuietHoursInput(input) {
  const start = String(input?.start ?? "").trim();
  const end = String(input?.end ?? "").trim();
  const timeZone = String(input?.timeZone ?? "").trim();
  if (!start && !end) return { ok: true, value: null };
  if (!HHMM.test(start))
    return { ok: false, error: translate("开始时间需为 HH:mm") };
  if (!HHMM.test(end))
    return { ok: false, error: translate("结束时间需为 HH:mm") };
  if (start === end) {
    return {
      ok: false,
      error: translate("开始和结束时间不能相同，如需关闭请清空"),
    };
  }
  if (timeZone && !validTimeZone(timeZone)) {
    return {
      ok: false,
      error: translate("未知时区：{zone}", { zone: timeZone }),
    };
  }
  return {
    ok: true,
    value: { start, end, ...(timeZone ? { timeZone } : {}) },
  };
}

export function quietHoursToInput(quietHours) {
  return {
    start: quietHours?.start ?? "",
    end: quietHours?.end ?? "",
    timeZone: quietHours?.timeZone ?? "",
  };
}

export function emptyTargetForm(channelId = "") {
  return {
    id: "",
    label: "",
    channel: channelId,
    thread: "",
    address: {},
    allCategories: true,
    categories: [],
    minPriority: "low",
    quiet: { start: "", end: "", timeZone: "" },
    enabled: true,
  };
}

export function formFromTarget(target) {
  return {
    id: target.id,
    label: target.label ?? "",
    channel: target.channel?.source ?? "",
    thread: target.channel?.thread ?? "",
    address: { ...target.channel?.address },
    allCategories: target.categories === "all",
    categories: Array.isArray(target.categories) ? [...target.categories] : [],
    minPriority: target.minPriority ?? "low",
    quiet: quietHoursToInput(target.quietHours),
    enabled: target.enabled !== false,
  };
}

function newTargetId(source, takenIds) {
  const taken = new Set(takenIds ?? []);
  const base = String(source || "target").slice(0, 40);
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * Builds the target sent to PUT /v1/notifications/settings.
 * `existing` keeps fields this form does not edit (for example `digest`).
 */
export function buildTargetFromForm(
  form,
  channel,
  { existing, takenIds } = {}
) {
  const source = String(form.channel ?? "").trim();
  if (!source) return { ok: false, error: translate("请选择渠道") };
  const thread = String(form.thread ?? "").trim();
  if (!thread) return { ok: false, error: translate("请填写会话标识") };

  const address = { ...existing?.channel?.address };
  for (const field of channel?.addressFields ?? []) {
    const value = String(form.address?.[field.key] ?? "").trim();
    if (value) address[field.key] = value;
    else if (field.required) {
      return {
        ok: false,
        error: translate("请填写{field}", {
          field: translate(field.label ?? field.key),
        }),
      };
    } else delete address[field.key];
  }

  let categories = "all";
  if (!form.allCategories) {
    categories = (form.categories ?? []).filter((id) =>
      CATEGORIES.some(([key]) => key === id)
    );
    if (categories.length === 0) {
      return {
        ok: false,
        error: translate("请选择至少一个类别，或选择全部"),
      };
    }
  }

  const quiet = parseQuietHoursInput(form.quiet);
  if (!quiet.ok) return quiet;

  const target = { ...existing };
  delete target.label;
  delete target.minPriority;
  delete target.quietHours;
  target.id = existing?.id || form.id || newTargetId(source, takenIds ?? []);
  const label = String(form.label ?? "").trim();
  if (label) target.label = label;
  target.channel = {
    ...existing?.channel,
    source,
    thread,
  };
  if (Object.keys(address).length > 0) target.channel.address = address;
  else delete target.channel.address;
  target.categories = categories;
  if (form.minPriority && form.minPriority !== "low") {
    target.minPriority = form.minPriority;
  }
  if (quiet.value) target.quietHours = quiet.value;
  target.enabled = form.enabled !== false;
  return { ok: true, target };
}

/** Applies host-credential edits on top of the config the server returned. */
export function applyConfigEdits(config, edits) {
  const next = {};
  for (const [group, values] of Object.entries(config ?? {})) {
    next[group] = { ...values };
  }
  for (const [path, value] of Object.entries(edits ?? {})) {
    const [group, key] = path.split(".");
    if (!group || !key) continue;
    next[group] = { ...next[group], [key]: value };
  }
  return next;
}

export function describeTestResult(result) {
  const reason = result?.reason
    ? translate("：{reason}", { reason: result.reason })
    : "";
  switch (result?.status) {
    case "sent":
      return translate("服务方已接受请求。是否真正收到，请在目标端确认。");
    case "discard":
      return translate("已被丢弃{reason}", { reason });
    case "retry":
      return translate("暂未送出，稍后会自动重试{reason}", { reason });
    case "unknown":
      return translate("结果未知，请求可能已到达服务方{reason}", { reason });
    default:
      return translate("未收到明确结果。");
  }
}

export function describeImTestResult(result) {
  if (result?.status === "sent") {
    return translate("服务方已接受请求。是否真正收到，请在目标端确认。");
  }
  return result?.reason
    ? translate("测试未成功：{reason}", { reason: result.reason })
    : translate("测试未成功。");
}

/** Validates the daily background token budget input. */
export function parseDailyTokens(input) {
  const text = String(input ?? "").trim();
  if (!/^\d+$/.test(text))
    return { ok: false, error: translate("请输入非负整数") };
  const value = Number(text);
  if (!Number.isSafeInteger(value))
    return { ok: false, error: translate("数值过大") };
  return { ok: true, value, pauses: value === 0 };
}

export function isLoginTerminal(state) {
  return ["confirmed", "expired", "failed", "cancelled"].includes(state);
}

export function isLoginPolling(state) {
  return state === "pending" || state === "scanned";
}

export function safeHttpUrl(content) {
  if (typeof content !== "string") return null;
  try {
    const url = new URL(content.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function formatTimestamp(value) {
  if (typeof value !== "string" || !value) return "";
  return formatDateTime(value);
}
