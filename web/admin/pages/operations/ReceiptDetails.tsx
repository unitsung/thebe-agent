import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Descriptions,
  SideSheet,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { AgentArtifact } from "../../../../src/agent/activity/artifacts/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { type AdminApi, when } from "../../shared/types.ts";
import { receiptFields } from "./audit-export.ts";

export function ReceiptDetails({
  entry,
  apiCall,
}: {
  entry: AgentArtifact;
  apiCall: AdminApi;
}) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ReturnType<typeof receiptFields> | null>();
  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiCall(
      "/v1/artifacts/" + encodeURIComponent(entry.artifactId) + "/content"
    )
      .then((result) => receiptFields(result, entry))
      .then(
        (value) => {
          if (active) setData(value);
        },
        () => {
          if (active) setData(null);
        }
      );
    return () => {
      active = false;
    };
  }, [open, apiCall, entry]);
  const labels = new Map(
    Object.entries({
      unknown: "结果未知",
      verified: "已核验",
      unverified: "未核验",
      succeeded: "成功",
      rejected: "已拒绝",
      failed: "失败",
      provider_unavailable: "服务不可用",
      passed: "通过",
      skipped: "跳过",
      unavailable: "不可用",
    })
  );
  const label = (status: string) =>
    zh ? (labels.get(status) ?? status) : status.replaceAll("_", " ");
  const bool = (value: boolean) => t(value ? "Yes" : "No");
  return (
    <>
      <Button
        className="audit-method"
        theme="borderless"
        size="small"
        title={entry.title}
        aria-label={t("Details") + " · " + entry.title}
        onClick={() => {
          setData(undefined);
          setOpen(true);
        }}
      >
        {entry.title}
      </Button>
      {open && (
        <SideSheet
          visible
          title={zh ? "操作回执" : "Operation receipt"}
          width="min(490px,100vw)"
          closeOnEsc
          onCancel={() => setOpen(false)}
        >
          {data === undefined ? (
            <Spin />
          ) : data === null ? (
            <Banner
              type="warning"
              closeIcon={null}
              description={
                zh
                  ? "回执已过期、格式不受支持或无权读取。请刷新记录。"
                  : "Receipt expired, unsupported or unavailable. Refresh the list."
              }
            />
          ) : null}
          <Descriptions
            align="left"
            style={{ overflowWrap: "anywhere" }}
            data={[
              { key: t("Time"), value: when(entry.createdAt, language) },
              { key: zh ? "操作" : "Operation", value: entry.title },
              ...(data
                ? [{ key: t("Result"), value: label(data.status) }]
                : []),
              ...(data?.approved !== undefined
                ? [
                    {
                      key: zh ? "已批准" : "Approved",
                      value: bool(data.approved),
                    },
                  ]
                : []),
              ...(data?.verification
                ? [
                    {
                      key: zh ? "核验" : "Verification",
                      value: label(data.verification),
                    },
                  ]
                : []),
              ...(data?.verified !== undefined
                ? [
                    {
                      key: zh ? "已核验" : "Verified",
                      value: bool(data.verified),
                    },
                  ]
                : []),
              ...(data?.queueVerified !== undefined
                ? [
                    {
                      key: zh ? "队列已核验" : "Queue verified",
                      value: bool(data.queueVerified),
                    },
                  ]
                : []),
              ...(data?.filesVerified !== undefined
                ? [
                    {
                      key: zh ? "文件已核验" : "Files verified",
                      value: bool(data.filesVerified),
                    },
                  ]
                : []),
              ...(data?.finishedAt
                ? [
                    {
                      key: zh ? "完成时间" : "Finished",
                      value: when(data.finishedAt, language),
                    },
                  ]
                : []),
              {
                key: zh ? "资源" : "Resource",
                value: entry.resource?.id ?? "—",
              },
              { key: t("Session ID"), value: entry.sessionId ?? "—" },
              { key: zh ? "运行 ID" : "Run ID", value: entry.runId ?? "—" },
              {
                key: zh ? "回执产物 ID" : "Receipt artifact ID",
                value: (
                  <Typography.Text copyable>{entry.artifactId}</Typography.Text>
                ),
              },
            ]}
          />
        </SideSheet>
      )}
    </>
  );
}
