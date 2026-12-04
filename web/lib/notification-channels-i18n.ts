/**
 * Client-side display text for the notification channel catalog.
 *
 * The server catalog (`core/src/agent/notifications/channels.ts`) is English.
 * This module supplies Chinese names/descriptions and bilingual address-field
 * labels keyed by channel id and field key. Unknown channels or fields fall
 * back to the server-provided label so a new server channel still renders.
 */

interface ChannelText {
  label: string;
  description?: string;
  fields?: Record<string, string>;
}

type ChannelLocale = "zh" | "en";

export interface ChannelCatalogEntry {
  id: string;
  label?: string;
  description?: string;
  [key: string]: unknown;
}

export interface ChannelField {
  key: string;
  label?: string;
}

const CHANNELS: Record<string, Record<ChannelLocale, ChannelText>> = {
  webhook: {
    zh: {
      label: "Webhook",
      description: "向任意 HTTP 端点 POST 一条 JSON 通知。",
      fields: { url: "URL", secret: "签名密钥" },
    },
    en: { label: "Webhook", fields: { url: "URL", secret: "Signing secret" } },
  },
  im: {
    zh: {
      label: "双向即时通讯",
      description:
        "已绑定的 Telegram、微信、QQ 或 iMessage 会话。主动渠道可直接发送；仅回复渠道只能在最近一次入站消息的回复窗口内送达通知。",
      fields: {
        accountId: "IM 渠道 ID",
        chatKind: "会话类型",
        chatId: "会话 ID",
        threadId: "话题 ID",
      },
    },
    en: {
      label: "Two-way IM",
      fields: {
        accountId: "IM channel id",
        chatKind: "Chat kind",
        chatId: "Chat id",
        threadId: "Thread id",
      },
    },
  },
  slack: {
    zh: {
      label: "Slack",
      description: "Slack 入站 Webhook。",
      fields: { url: "Webhook URL" },
    },
    en: { label: "Slack", fields: { url: "Webhook URL" } },
  },
  discord: {
    zh: {
      label: "Discord",
      description: "Discord 频道 Webhook。",
      fields: { url: "Webhook URL" },
    },
    en: { label: "Discord", fields: { url: "Webhook URL" } },
  },
  telegram: {
    zh: {
      label: "Telegram",
      description: "通过 Telegram Bot API 发送的会话。",
      fields: { chatId: "会话 ID 或 @用户名", threadId: "话题 ID" },
    },
    en: {
      label: "Telegram",
      fields: { chatId: "Chat id or @username", threadId: "Topic id" },
    },
  },
  teams: {
    zh: {
      label: "Microsoft Teams",
      description: "Teams 入站 Webhook。",
      fields: { url: "Webhook URL" },
    },
    en: { label: "Microsoft Teams", fields: { url: "Webhook URL" } },
  },
  googlechat: {
    zh: {
      label: "Google Chat",
      description: "Google Chat 空间 Webhook。",
      fields: { url: "Webhook URL" },
    },
    en: { label: "Google Chat", fields: { url: "Webhook URL" } },
  },
  mattermost: {
    zh: {
      label: "Mattermost",
      description: "Mattermost 入站 Webhook。",
      fields: { url: "Webhook URL", channel: "覆盖频道" },
    },
    en: {
      label: "Mattermost",
      fields: { url: "Webhook URL", channel: "Channel override" },
    },
  },
  ntfy: {
    zh: {
      label: "ntfy",
      description: "公共 ntfy.sh 或自建的 ntfy 服务器。",
      fields: { url: "服务器或主题 URL", topic: "主题", token: "访问令牌" },
    },
    en: {
      label: "ntfy",
      fields: {
        url: "Server or topic URL",
        topic: "Topic",
        token: "Access token",
      },
    },
  },
  bark: {
    zh: {
      label: "Bark",
      description: "iPhone 上的 Bark 推送。",
      fields: { deviceKey: "设备密钥", server: "服务器" },
    },
    en: {
      label: "Bark",
      fields: { deviceKey: "Device key", server: "Server" },
    },
  },
  "feishu-webhook": {
    zh: {
      label: "飞书机器人",
      description: "飞书自定义机器人 Webhook。",
      fields: { url: "Webhook URL", secret: "签名密钥" },
    },
    en: {
      label: "Feishu bot",
      fields: { url: "Webhook URL", secret: "Signing secret" },
    },
  },
  dingtalk: {
    zh: {
      label: "钉钉",
      description: "钉钉自定义机器人。",
      fields: {
        url: "Webhook URL",
        accessToken: "访问令牌",
        secret: "签名密钥",
      },
    },
    en: {
      label: "DingTalk",
      fields: {
        url: "Webhook URL",
        accessToken: "Access token",
        secret: "Signing secret",
      },
    },
  },
  wecom: {
    zh: {
      label: "企业微信",
      description: "企业微信群机器人或应用消息。",
      fields: { url: "机器人 Webhook URL", toUser: "应用接收人" },
    },
    en: {
      label: "WeCom",
      fields: { url: "Robot webhook URL", toUser: "Application recipient" },
    },
  },
  smtp: {
    zh: {
      label: "邮件",
      description: "通过 Core 主机发送 SMTP 邮件。",
      fields: { to: "收件人" },
    },
    en: { label: "Email", fields: { to: "Recipients" } },
  },
  pushover: {
    zh: {
      label: "Pushover",
      description: "Pushover 手机与桌面推送。",
      fields: { user: "用户或组密钥" },
    },
    en: { label: "Pushover", fields: { user: "User or group key" } },
  },
  gotify: {
    zh: {
      label: "Gotify",
      description: "自建的 Gotify 服务器。",
      fields: { token: "应用令牌", url: "服务器 URL" },
    },
    en: {
      label: "Gotify",
      fields: { token: "Application token", url: "Server URL" },
    },
  },
  matrix: {
    zh: {
      label: "Matrix",
      description: "Matrix 房间。",
      fields: { roomId: "房间 ID 或别名" },
    },
    en: { label: "Matrix", fields: { roomId: "Room id or alias" } },
  },
  "nextcloud-talk": {
    zh: {
      label: "Nextcloud Talk",
      description: "通过响应机器人发送到 Nextcloud Talk 房间。",
      fields: { roomToken: "房间令牌" },
    },
    en: { label: "Nextcloud Talk", fields: { roomToken: "Room token" } },
  },
  signal: {
    zh: {
      label: "Signal",
      description: "通过 signal-cli-rest-api 发送 Signal 消息。",
      fields: { recipients: "接收人" },
    },
    en: { label: "Signal", fields: { recipients: "Recipients" } },
  },
  whatsapp: {
    zh: {
      label: "WhatsApp",
      description: "WhatsApp Cloud API 文本消息。",
      fields: { to: "接收人" },
    },
    en: { label: "WhatsApp", fields: { to: "Recipient" } },
  },
  line: {
    zh: {
      label: "LINE",
      description: "通过 Messaging API 发送到 LINE 用户、群组或房间。",
      fields: { to: "接收人 ID" },
    },
    en: { label: "LINE", fields: { to: "Recipient id" } },
  },
  zalo: {
    zh: {
      label: "Zalo Bot",
      description: "通过官方 Bot API 发送的 Zalo Bot 会话。",
      fields: { chatId: "会话 ID" },
    },
    en: { label: "Zalo Bot", fields: { chatId: "Chat id" } },
  },
  twilio: {
    zh: {
      label: "短信（Twilio）",
      description: "通过 Twilio 发送短信。",
      fields: { to: "接收人" },
    },
    en: { label: "SMS (Twilio)", fields: { to: "Recipient" } },
  },
  bluebubbles: {
    zh: {
      label: "iMessage（BlueBubbles）",
      description: "通过 BlueBubbles 服务器发送 iMessage。",
      fields: { chatGuid: "会话 GUID" },
    },
    en: {
      label: "iMessage (BlueBubbles)",
      fields: { chatGuid: "Chat GUID" },
    },
  },
  "synology-chat": {
    zh: {
      label: "Synology Chat",
      description: "Synology Chat 入站 Webhook。",
      fields: { url: "Webhook URL" },
    },
    en: { label: "Synology Chat", fields: { url: "Webhook URL" } },
  },
  twitch: {
    zh: {
      label: "Twitch",
      description: "通过 Helix API 发送到 Twitch 频道聊天。",
      fields: { broadcasterId: "主播 ID" },
    },
    en: { label: "Twitch", fields: { broadcasterId: "Broadcaster id" } },
  },
  irc: {
    zh: {
      label: "IRC",
      description: "IRC 服务器上的频道。",
      fields: { channel: "频道" },
    },
    en: { label: "IRC", fields: { channel: "Channel" } },
  },
  apprise: {
    zh: {
      label: "Apprise",
      description: "Apprise API 服务器上保存的配置。",
      fields: { token: "配置键" },
    },
    en: { label: "Apprise", fields: { token: "Configuration key" } },
  },
};

/** Localized label/description for a server catalog entry. */
export function channelText(
  channel: ChannelCatalogEntry | undefined,
  locale: string
): { label: string; description: string } {
  const entry = channel
    ? CHANNELS[channel.id]?.[locale === "en" ? "en" : "zh"]
    : undefined;
  return {
    label: entry?.label ?? channel?.label ?? channel?.id ?? "",
    description: entry?.description ?? channel?.description ?? "",
  };
}

/** Localized label for one address field, falling back to the server label. */
export function channelFieldLabel(
  channelId: string,
  field: ChannelField | undefined,
  locale: string
): string {
  return (
    CHANNELS[channelId]?.[locale === "en" ? "en" : "zh"]?.fields?.[
      field?.key ?? ""
    ] ??
    field?.label ??
    field?.key ??
    ""
  );
}

/** Localized channel label when only an id is available. */
export function channelLabel(
  channelId: string,
  locale: string,
  fallback = ""
): string {
  return (
    CHANNELS[channelId]?.[locale === "en" ? "en" : "zh"]?.label ??
    fallback ??
    channelId
  );
}
