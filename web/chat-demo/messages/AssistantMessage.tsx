import clsx from "clsx";
import { memo, useState } from "react";
import {
  IconCheckedOutline14,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconCloseFill14,
  IconThinkOutline16,
  IconWarningOutline16,
} from "../base/icons.tsx";
import { Markdown } from "../markdown/Markdown.tsx";
import { useI18n } from "../../i18n/index.ts";
import { CopyButton } from "./CopyButton.tsx";
import { splitFollowUps } from "./followUps.ts";
import styles from "./AssistantMessage.module.css";
import "./thinking.markdown.css";

export interface ToolStep {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  output?: string;
}

export interface AssistantNotice {
  tone: "info" | "error";
  text: string;
}

const ProcessTimeline = ({
  id,
  thinking,
  tools,
  streaming,
  hasAnswer,
}: {
  id: string;
  thinking?: string;
  tools?: ToolStep[];
  streaming: boolean;
  hasAnswer: boolean;
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const toolList = tools ?? [];
  const hasTools = toolList.length > 0;
  const trimmedThinking = thinking?.trim() ?? "";
  const hasThinking = trimmedThinking.length > 0;
  const runningTool = toolList.find((tool) => tool.status === "running");
  const thinkingActive = streaming && hasThinking && !hasAnswer && !runningTool;
  const active = streaming && (Boolean(runningTool) || thinkingActive);

  let title = t("思考与工具过程");
  if (runningTool) {
    title = t("正在调用 {name}", { name: runningTool.name });
  } else if (thinkingActive) {
    title = t("正在思考…");
  } else if (hasThinking && hasTools) {
    title = t("思考与工具过程");
  } else if (hasThinking) {
    title = t("已思考");
  } else {
    title = t("已调用 {count} 个工具", { count: toolList.length });
  }

  return (
    <div className={styles.toolArea}>
      <button
        type="button"
        className={styles.toolTitle}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className={clsx(
            styles.toolTitleIcon,
            !active && styles.toolTitleIconIdle
          )}
        >
          <IconThinkOutline16 />
        </span>
        <span className={clsx(styles.toolTitleText, active && styles.shimmer)}>
          {title}
        </span>
        {open ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
      </button>
      {open ? (
        <div className={styles.toolSteps}>
          {hasThinking ? (
            <div
              className={clsx(
                styles.thinkRow,
                hasTools && styles.thinkWithLine
              )}
            >
              <span className={styles.dot}>
                <span
                  className={clsx(
                    styles.dotInner,
                    !thinkingActive && styles.dotInactive
                  )}
                />
              </span>
              <div className="ds-think-content">
                <Markdown
                  content={trimmedThinking}
                  loading={thinkingActive}
                  cacheKey={`${id}-thinking`}
                  disableLink={false}
                />
              </div>
            </div>
          ) : null}
          {toolList.map((tool, index) => {
            const isLast = index === toolList.length - 1;
            const output = tool.output?.trim() ?? "";
            return (
              <div
                key={tool.id}
                className={clsx(styles.toolRow, !isLast && styles.withLine)}
              >
                <span className={styles.dot}>
                  {tool.status === "running" ? (
                    <span className={styles.dotInner} />
                  ) : tool.status === "error" ? (
                    <span
                      className={clsx(styles.stepStatusIcon, styles.stepError)}
                    >
                      <IconCloseFill14 />
                    </span>
                  ) : (
                    <span
                      className={clsx(styles.stepStatusIcon, styles.stepDone)}
                    >
                      <IconCheckedOutline14 />
                    </span>
                  )}
                </span>
                <div className={styles.toolMain}>
                  <div className={styles.toolHeaderLine}>
                    <span
                      className={clsx(
                        styles.chip,
                        tool.status === "error" && styles.chipFailed
                      )}
                    >
                      <span className={styles.chipText}>{tool.name}</span>
                    </span>
                    <span className={styles.stepMeta}>
                      {tool.status === "running"
                        ? t("运行中…")
                        : tool.status === "error"
                          ? t("调用失败")
                          : t("已完成")}
                    </span>
                  </div>
                  {output ? (
                    <details className={styles.toolOutputDetails}>
                      <summary className={styles.toolOutputSummary}>
                        {t("查看输出")}
                      </summary>
                      <pre className={styles.toolOutputPre}>{output}</pre>
                    </details>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

export const AssistantMessage = memo(function AssistantMessage({
  id,
  text,
  thinking,
  streaming = false,
  stopping = false,
  isLast,
  tools,
  notice,
  onSelectSuggestion,
}: {
  id: string;
  text: string;
  thinking?: string;
  streaming?: boolean;
  stopping?: boolean;
  isLast: boolean;
  tools?: ToolStep[];
  notice?: AssistantNotice | null;
  onSelectSuggestion?: (item: string) => void;
}) {
  const { t } = useI18n();
  const { visible, items: suggestions } = splitFollowUps(text, { streaming });
  const hasTools = Boolean(tools && tools.length > 0);
  const hasThinking = Boolean(thinking && thinking.trim());
  const waiting = streaming && !visible && !hasTools && !hasThinking;

  return (
    <div className={styles.message}>
      <span className="sr-only">Thebe：</span>
      {hasThinking || hasTools ? (
        <ProcessTimeline
          id={id}
          thinking={thinking}
          tools={tools}
          streaming={streaming}
          hasAnswer={Boolean(visible)}
        />
      ) : null}
      {visible ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={visible}
          loading={streaming}
          cacheKey={id}
          disableLink={false}
        />
      ) : null}
      {waiting ? (
        <div
          className={styles.waiting}
          role="status"
          aria-label={stopping ? t("正在停止回复") : t("Thebe 正在回复")}
        >
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
          {stopping ? (
            <span className={styles.stoppingLabel}>{t("正在停止回复…")}</span>
          ) : null}
        </div>
      ) : stopping ? (
        <div className={styles.stoppingHint} role="status">
          {t("正在停止回复…")}
        </div>
      ) : null}
      {notice ? (
        <div
          className={clsx(
            styles.notice,
            notice.tone === "info" && styles.noticeInfo
          )}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.tone === "error" ? <IconWarningOutline16 /> : null}
          <span>{notice.text}</span>
        </div>
      ) : null}
      {!streaming && visible ? (
        <div className={styles.bottom}>
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            <CopyButton text={visible} />
          </div>
        </div>
      ) : null}
      {!streaming && isLast && suggestions.length > 0 && onSelectSuggestion ? (
        <div
          className={styles.suggestions}
          role="group"
          aria-label={t("推荐追问")}
        >
          {suggestions.map((item) => (
            <button
              key={item}
              type="button"
              className={styles.suggestionChip}
              onClick={() => onSelectSuggestion(item)}
            >
              <span>{item}</span>
              <span className={styles.suggestionArrow} aria-hidden="true">
                →
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
});
