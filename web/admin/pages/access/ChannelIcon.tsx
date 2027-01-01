import {
  IconBell,
  IconComment,
  IconConnectionPoint2,
  IconFeishuLogo,
  IconHash,
  IconMail,
  IconServer,
  IconVolume2,
} from "@douyinfe/semi-icons";
import { channelPaths as paths } from "../../../vendor/channel-icons.ts";

const marks = new Map<string, [string, string]>([
  ["wechat", ["#07b85b", paths.wechat]],
  ["wecom", ["#2478ed", paths.wechat]],
  ["telegram", ["#229ed9", paths.telegram]],
  ["discord", ["#5865f2", paths.discord]],
  ["teams", ["#5059c9", paths.microsoftteams]],
  ["googlechat", ["#149a55", paths.googlechat]],
  ["mattermost", ["#0058cc", paths.mattermost]],
  ["ntfy", ["#317f6f", paths.ntfy]],
  ["matrix", ["currentColor", paths.matrix]],
  ["nextcloud-talk", ["#0082c9", paths.nextcloud]],
  ["signal", ["#3b45fd", paths.signal]],
  ["whatsapp", ["#16ba53", paths.whatsapp]],
  ["line", ["#00b900", paths.line]],
  ["zalo", ["#0068ff", paths.zalo]],
  ["twilio", ["#ef233c", paths.twilio]],
  ["twitch", ["#9146ff", paths.twitch]],
  ["dingtalk", ["#0089ff", "M2 2l20 6-5 7h2L9 23l2-7H7l-2-4 8 1-9-4z"]],
  [
    "bark",
    [
      "#ef7041",
      "M4 3h16l1 8-4-2v8l-5 5-5-5V9l-4 2zM9 10v2h2v-2zm5 0v2h2v-2zm-4 5 2 3 2-3z",
    ],
  ],
  [
    "pushover",
    [
      "#249cf0",
      "M12 0a12 12 0 1 0 0 24 12 12 0 0 0 0-24M7 5h6a5 5 0 0 1 0 10h-3v4H7zm3 3v4h3a2 2 0 0 0 0-4z",
    ],
  ],
  [
    "gotify",
    [
      "#178bdf",
      "M12 1a11 11 0 1 0 11 11v-1H12v4h6a7 7 0 1 1-1-8l3-3a11 11 0 0 0-8-3",
    ],
  ],
  [
    "bluebubbles",
    ["#2089fa", "M12 2a11 9 0 1 1-4 17l-6 3 2-5A11 9 0 0 1 12 2"],
  ],
]);
const symbols = new Map([
  ["webhook", IconConnectionPoint2],
  ["im", IconComment],
  ["smtp", IconMail],
  ["feishu-webhook", IconFeishuLogo],
  ["irc", IconHash],
  ["apprise", IconVolume2],
  ["synology-chat", IconServer],
]);
export function ChannelIcon({ source }: { source: string }) {
  const mark = marks.get(source);
  const Symbol = symbols.get(source) ?? IconBell;
  return (
    <span className="catalog-icon" aria-hidden="true">
      {source === "slack" ? (
        <svg viewBox="0 0 24 24">
          {["#36c5f0", "#2eb67d", "#ecb22e", "#e01e5a"].map((fill, i) => (
            <g key={fill} fill={fill} transform={`rotate(${90 * i} 12 12)`}>
              <rect x="0" y="6.5" width="11" height="5" rx="2.5" />
              <path d="M11 5.5H8.5A2.5 2.5 0 1 1 11 3z" />
            </g>
          ))}
        </svg>
      ) : mark ? (
        <svg viewBox="0 0 24 24" fill={mark[0]}>
          <path fillRule="evenodd" d={mark[1]} />
        </svg>
      ) : (
        <Symbol size="large" />
      )}
    </span>
  );
}
