import { Button, Select } from "@douyinfe/semi-ui-19";
import { IconBolt, IconClose, IconFile } from "@douyinfe/semi-icons";
import type { ThinkingLevel } from "../../../../../src/agent/runtime/interface.ts";
import { useAdminLocale } from "../../../shared/locale.tsx";
import { inputIssues, thumbnail, type Draft } from "../chat-input.ts";

const chinese: Record<string, string> = {
  [inputIssues.count]: "一条消息最多附加 8 个文件。",
  [inputIssues.size]: "单个文件须小于 2 MB。",
  [inputIssues.encoding]:
    "请选择非空的 UTF-8 文本或 PNG、JPEG、GIF、WebP 图片。",
  [inputIssues.images]: "请选择支持图片的模型，或移除图片。",
  [inputIssues.thinking]: "此模型无法调整思考强度，请选择默认值或切换模型。",
  [inputIssues.preview]: "模型试聊只接受文本文件。",
  [inputIssues.total]: "编码后的请求超过 10 MiB，请移除部分附件或缩短消息。",
  [inputIssues.read]: "无法读取此文件。",
};

export function useInputMessage() {
  const { language, t } = useAdminLocale();
  return (issue: string) =>
    language === "zh-CN" ? (chinese[issue] ?? t(issue)) : issue;
}

const levels: [ThinkingLevel | "default", string, string][] = [
  ["default", "Default", "默认"],
  ["off", "Off", "关闭"],
  ["minimal", "Minimal", "极低"],
  ["low", "Low", "低"],
  ["medium", "Medium", "中"],
  ["high", "High", "高"],
  ["xhigh", "Extra high", "极高"],
  ["max", "Max", "最高"],
];

export function ThinkingSelect({
  draft,
  change,
  disabled,
  supportsThinking,
}: {
  draft: Draft;
  change: (draft: Draft) => void;
  disabled: boolean;
  supportsThinking: boolean;
}) {
  const zh = useAdminLocale().language === "zh-CN";
  const label = zh ? "思考强度" : "Thinking level";
  return (
    <Select
      className="chat-thinking"
      aria-label={label}
      prefix={<IconBolt />}
      disabled={disabled}
      value={draft.thinking ?? "default"}
      optionList={levels.map(([value, en, cn]) => ({
        value,
        label: zh ? cn : en,
        disabled: !supportsThinking && value !== "default",
      }))}
      onChange={(value) => {
        const level = levels.find(([id]) => id === value)?.[0];
        change({ ...draft, thinking: level === "default" ? undefined : level });
      }}
    />
  );
}

export function Attachments({
  files,
  remove,
}: {
  files: NonNullable<Draft["files"]>;
  remove: (index: number) => void;
}) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  return (
    <>
      <div
        className="compose-files"
        role="group"
        aria-label={zh ? "附件" : "Attachments"}
      >
        {files.map((file, i) => {
          const url = thumbnail(file);
          const label = t("Remove") + " " + file.name;
          return (
            <div key={i} className="compose-file">
              {url ? <img src={url} alt="" /> : <IconFile size="large" />}
              <div>
                <span title={file.name}>{file.name}</span>
                <small>
                  {file.size < 1024
                    ? file.size + " B"
                    : (file.size / 1024).toFixed(1) + " KiB"}
                </small>
              </div>
              <Button
                type="tertiary"
                theme="borderless"
                icon={<IconClose />}
                className="chat-icon"
                title={label}
                aria-label={label}
                onClick={() => remove(i)}
              />
            </div>
          );
        })}
      </div>
      <div className="compose-notice chat-muted">
        {zh
          ? "发送后，模型服务商会收到附件内容。请先移除密钥等敏感信息。"
          : "The model provider will receive these files. Remove secrets before sending."}
      </div>
    </>
  );
}
