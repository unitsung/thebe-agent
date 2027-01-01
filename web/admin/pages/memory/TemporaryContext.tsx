import { useEffect, useState } from "react";
import { Banner, Card, Spin, Tag, Typography } from "@douyinfe/semi-ui-19";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";

function context(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("thebeSessionId" in value) ||
    value.thebeSessionId !== "thebe-main"
  )
    throw new Error("Incompatible response");
  const selection = "selectedContext" in value && value.selectedContext;
  const selected: string[] = [];
  if (selection && typeof selection === "object") {
    const record = selection as Record<string, unknown>;
    for (const item of [
      record.host,
      record.environment,
      record.service,
      ...(Array.isArray(record.serviceIds) ? record.serviceIds : []),
    ]) {
      if (typeof item === "string" && item.trim() && !memoryThreat(item))
        selected.push(item);
    }
  }
  return {
    selected: [...new Set(selected)],
    running: "streaming" in value && value.streaming === true,
  };
}

export function TemporaryContext({ apiCall }: { apiCall: AdminApi }) {
  const zh = useAdminLocale().language === "zh-CN";
  const [state, show] = useState<ReturnType<typeof context> | null>();
  useEffect(() => {
    let mounted = true;
    void apiCall("/v1/main-session")
      .then((data) => {
        if (!mounted) return;
        if (data.id !== "thebe-main") throw new Error("Incompatible response");
        show(
          data.initialized === false
            ? { selected: [], running: false }
            : context(data.session)
        );
      })
      .catch(() => {
        if (mounted) show(null);
      });
    return () => {
      mounted = false;
    };
  }, [apiCall]);
  if (state === undefined) return <Spin />;
  if (!state)
    return (
      <Banner
        type="warning"
        closeIcon={null}
        description={
          zh
            ? "无法读取主会话上下文。"
            : "Could not read the main chat context."
        }
      />
    );
  return (
    <Card
      title={zh ? "主会话上下文" : "Main chat context"}
      headerExtraContent={
        state.running && <Tag>{zh ? "进行中" : "Running"}</Tag>
      }
    >
      <div className="memory-dialog">
        {state.selected.length ? (
          <div className="memory-labels">
            {state.selected.map((label) => (
              <Tag key={label}>{label}</Tag>
            ))}
          </div>
        ) : (
          <Typography.Text>
            {zh
              ? "主会话没有可显示的主机、环境或服务引用。"
              : "No host, environment or service references to show for this chat."}
          </Typography.Text>
        )}
        <Typography.Text type="tertiary">
          {zh
            ? "会话引用和附件用于当前对话，不占用长期记忆容量。清除长期记忆不会删除会话历史。"
            : "Chat references and attachments stay separate from the saved memory budget. Deleting a memory leaves chat history intact."}
        </Typography.Text>
      </div>
    </Card>
  );
}
