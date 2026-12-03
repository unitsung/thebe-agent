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
import { CopyButton } from "./CopyButton.tsx";
import styles from "./AssistantMessage.module.css";

export interface ToolStep {
  id: string;
  name: string;
  status: "running" | "done" | "error";
}

export interface AssistantNotice {
  tone: "info" | "error";
  text: string;
}

const ToolTimeline = ({
  tools,
  streaming,
}: {
  tools: ToolStep[];
  streaming: boolean;
}) => {
  const [open, setOpen] = useState(true);
  const runningTool = tools.find((tool) => tool.status === "running");
  const active = streaming && Boolean(runningTool);
  const title = runningTool
    ? `正在调用 ${runningTool.name}`
    : `已调用 ${tools.length} 个工具`;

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
          {tools.map((tool, index) => {
            const isLast = index === tools.length - 1;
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
                    <span className={styles.stepStatusIcon}>
                      <IconCheckedOutline14 />
                    </span>
                  )}
                </span>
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
                    ? "运行中…"
                    : tool.status === "error"
                      ? "调用失败"
                      : "已完成"}
                </span>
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
  streaming = false,
  stopping = false,
  isLast,
  tools,
  notice,
}: {
  id: string;
  text: string;
  streaming?: boolean;
  stopping?: boolean;
  isLast: boolean;
  tools?: ToolStep[];
  notice?: AssistantNotice | null;
}) {
  const hasTools = Boolean(tools && tools.length > 0);
  const waiting = streaming && !text && !hasTools;

  return (
    <div className={styles.message}>
      <span className="sr-only">Thebe：</span>
      {hasTools && tools ? (
        <ToolTimeline tools={tools} streaming={streaming} />
      ) : null}
      {text ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={text}
          loading={streaming}
          cacheKey={id}
          disableLink={false}
        />
      ) : null}
      {waiting ? (
        <div
          className={styles.waiting}
          role="status"
          aria-label={stopping ? "正在停止回复" : "Thebe 正在回复"}
        >
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
          {stopping ? (
            <span className={styles.stoppingLabel}>正在停止回复…</span>
          ) : null}
        </div>
      ) : stopping ? (
        <div className={styles.stoppingHint} role="status">
          正在停止回复…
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
      {!streaming && text ? (
        <div className={styles.bottom}>
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            <CopyButton text={text} />
          </div>
        </div>
      ) : null}
    </div>
  );
});
