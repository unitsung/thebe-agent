import { Progress, Tag } from "@douyinfe/semi-ui-19";
import {
  periodLabels,
  type BudgetPeriods as Periods,
} from "../../shared/budget.ts";
import { formatDateTime } from "../../shared/format.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { compactTokens } from "../usage/costs.ts";
import "./budget.css";

export function BudgetPeriods({ periods }: { periods: Periods }) {
  const { language } = useAdminLocale();
  const copy = (zh: string, en: string) => (language === "zh-CN" ? zh : en);
  return (
    <div className="budget-periods">
      {periods.map((row) => {
        const label = copy(...periodLabels[row.period]);
        return (
          <div key={row.period} className="budget-period">
            <div className="budget-period-head">
              <span>{label}</span>
              {row.paused && (
                <Tag color="orange" size="small">
                  {row.limit === 0
                    ? copy("已暂停", "Paused")
                    : copy("已用完", "Spent")}
                </Tag>
              )}
            </div>
            <strong>
              {row.limit === null
                ? `${compactTokens(row.used)} Token / ${copy("不限", "No limit")}`
                : `${compactTokens(row.used)} / ${compactTokens(row.limit)} Token`}
            </strong>
            <Progress
              percent={
                row.limit === null
                  ? 0
                  : row.paused
                    ? 100
                    : Math.floor((100 * row.used) / row.limit)
              }
              showInfo={false}
              stroke={row.paused ? "var(--semi-color-warning)" : undefined}
              aria-label={label + copy("用量", " usage")}
            />
            <small>
              {row.remaining === null
                ? copy("剩余不限", "Unlimited remaining")
                : copy("剩余 ", "Remaining ") +
                  compactTokens(row.remaining) +
                  " Token"}
            </small>
            <small>
              {copy("重置时间", "Resets")}
              <br />
              {formatDateTime(row.resetsAt)}
            </small>
          </div>
        );
      })}
    </div>
  );
}
