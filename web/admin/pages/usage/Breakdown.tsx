import { useState } from "react";
import { Card, Table, Tabs, Typography } from "@douyinfe/semi-ui-19";
import { useTablePaging } from "../../shared/Pager.tsx";
import { useAdminLocale } from "../../shared/locale.tsx";
import type {
  TokenUsageReport,
  TokenTotals,
} from "../../../../src/agent/observability/usage/types.ts";
import { dimensions } from "./analytics.ts";
import { estimated, compactTokens } from "./costs.ts";
export function Breakdown({
  data,
}: {
  data: NonNullable<TokenUsageReport["attribution"]>;
}) {
  const { t, language } = useAdminLocale(),
    zh = language === "zh-CN";
  const paging = useTablePaging();
  const labels = zh
    ? ["会话", "任务", "专家", "规则"]
    : ["Session", "Task", "Expert", "Rule"];
  const [key, select] = useState("session");
  const dimension = dimensions.find((item) => item === key) ?? "session";
  const { rows, other, truncated } = data[dimension];
  return (
    <Card title={zh ? "费用归属" : "Cost attribution"}>
      <Tabs
        activeKey={dimension}
        onChange={select}
        tabList={dimensions.map((itemKey, i) => ({ itemKey, tab: labels[i] }))}
      />
      <Typography.Paragraph type="secondary">
        {zh
          ? "各维度分别统计，同一次调用可能出现在多个维度。无法关联的记录归入其他。"
          : "Each dimension counts runs separately. Unlinked runs appear in Other."}
        {truncated &&
          (zh
            ? " 仅列出前 50 项，其余计入其他。"
            : " Showing the top 50. Remaining runs are included in Other.")}
      </Typography.Paragraph>
      <Table
        key={dimension}
        scroll={{ x: "max(100%, 620px)" }}
        rowKey="id"
        size="small"
        pagination={paging(rows.length + (other.runs ? 1 : 0))}
        dataSource={[
          ...rows,
          ...(other.runs ? [{ ...other, id: zh ? "其他" : "Other" }] : []),
        ]}
        columns={[
          {
            title: labels[dimensions.indexOf(dimension)],
            dataIndex: "id",
            render: (id: string) => (
              <Typography.Text style={{ overflowWrap: "anywhere" }}>
                {id}
              </Typography.Text>
            ),
          },
          { title: t("Metered runs"), dataIndex: "runs", width: 110 },
          {
            title: t("Total tokens"),
            dataIndex: "total",
            width: 120,
            render: (n: number) => (
              <span title={n.toLocaleString(language)}>{compactTokens(n)}</span>
            ),
          },
          {
            title: t("Estimated cost"),
            width: 175,
            render: (_: unknown, row: TokenTotals & { id: string }) =>
              estimated(row, language, t),
          },
        ]}
      />
    </Card>
  );
}
