import { PageAction } from "../../shell/PageActions.tsx";
import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Descriptions,
  Progress,
  SideSheet,
  Spin,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconHistogram, IconRefresh } from "@douyinfe/semi-icons";
import { AdminApiError } from "../../shared/api.ts";
import { compactTokens } from "../usage/costs.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { count, readSessionUsage, type SessionUsage } from "./session-usage.ts";

export function SessionStats({
  apiCall,
  sessionId,
  running,
  latencyMs,
}: {
  apiCall: AdminApi;
  sessionId: string;
  running: boolean;
  latencyMs?: number;
}) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const title = zh ? "会话用量与耗时" : "Chat usage and timing";
  const [open, setOpen] = useState(false);
  const [revision, refresh] = useState(0);
  const [usage, setUsage] = useState<SessionUsage>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!open) return;
    let active = true;
    setUsage(undefined);
    setError(undefined);
    void readSessionUsage(apiCall, sessionId)
      .then((result) => {
        if (active) setUsage(result);
      })
      .catch((reason) => {
        if (!active) return;
        const status =
          reason instanceof AdminApiError ? reason.status : undefined;
        setError(
          status === 401 || status === 403
            ? "Access denied"
            : status === 404
              ? "missing"
              : "Unavailable"
        );
      });
    return () => {
      active = false;
    };
  }, [open, apiCall, sessionId, revision, running]);

  const number = (n?: number) =>
    n === undefined ? t("Unavailable") : compactTokens(n);
  const tokens = (n?: number) =>
    n === undefined ? (
      number(n)
    ) : (
      <span title={number(n)}>{compactTokens(n)}</span>
    );
  const time = (ms?: number) =>
    ms === undefined ? t("Unavailable") : number(ms) + " ms";
  const cost = usage?.cost;
  return (
    <>
      <Tooltip content={title}>
        <Button
          id="chat-session-stats"
          theme="borderless"
          type="tertiary"
          size="small"
          icon={<IconHistogram />}
          aria-label={title}
          onClick={() => setOpen(true)}
        />
      </Tooltip>
      <SideSheet
        closeOnEsc
        title={
          <div className="row-actions">
            {title}
            <PageAction
              label={t("Refresh")}
              icon={<IconRefresh />}
              disabled={!usage && !error}
              onClick={() => refresh((n) => n + 1)}
            />
          </div>
        }
        visible={open}
        width="min(420px,100vw)"
        onCancel={() => setOpen(false)}
      >
        <div className="acp-settings">
          {running && (
            <Banner
              type="info"
              closeIcon={null}
              description={
                zh
                  ? "本轮仍在执行，结束后会刷新用量。"
                  : "This turn is running. Usage will refresh when it ends."
              }
            />
          )}
          {error && (
            <Banner
              type="warning"
              closeIcon={null}
              description={
                error === "missing"
                  ? zh
                    ? "此会话暂无用量记录。"
                    : "No usage recorded for this chat yet."
                  : t(error)
              }
            />
          )}
          {!usage && !error && <Spin />}
          {usage && (
            <>
              <Typography.Text strong>
                {zh ? "上下文估算" : "Estimated context"} · {tokens(usage.used)}{" "}
                / {tokens(usage.max)} Token
              </Typography.Text>
              <Progress percent={usage.percent} showInfo />
              {usage.nearThreshold && (
                <Typography.Text type="warning">
                  {zh
                    ? "接近自动压缩阈值"
                    : "Near the automatic compaction threshold"}
                </Typography.Text>
              )}
              <Descriptions
                align="left"
                data={[
                  { key: t("Total tokens"), value: tokens(usage.total) },
                  { key: zh ? "输入" : "Input", value: tokens(usage.input) },
                  { key: t("Output"), value: tokens(usage.output) },
                  { key: t("Cache read"), value: tokens(usage.cacheRead) },
                  { key: t("Cache write"), value: tokens(usage.cacheWrite) },
                  {
                    key: zh ? "消息" : "Messages",
                    value: number(usage.messages),
                  },
                  {
                    key: zh ? "工具调用" : "Tool calls",
                    value: number(usage.tools),
                  },
                  {
                    key: t("Estimated cost"),
                    value: cost
                      ? cost.amount.toLocaleString(language, {
                          maximumSignificantDigits: 5,
                        }) +
                        " " +
                        cost.currency
                      : t("Price unknown"),
                  },
                ]}
              />
              {cost && (
                <Typography.Text type="tertiary" size="small">
                  {zh
                    ? "估算仅含 Core 已计价的用量，可能不完整。"
                    : "Core estimates cover priced usage only and may be incomplete."}
                </Typography.Text>
              )}
            </>
          )}
          <Descriptions
            align="left"
            data={[
              {
                key: zh ? "本页最近请求耗时" : "Last Core request here",
                value: time(count(latencyMs)),
              },
              {
                key: zh ? "最近首字耗时" : "Time to first text",
                value: time(usage?.firstTextMs),
              },
            ]}
          />
        </div>
      </SideSheet>
    </>
  );
}
