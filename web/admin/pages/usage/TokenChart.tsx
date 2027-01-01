import { useEffect, useRef } from "react";
import { init, use } from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { TokenUsageReport } from "../../../../src/agent/observability/usage/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { categories, compactTokens, dollars, estimated } from "./costs.ts";

use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer,
]);

export default function TokenChart({
  report,
  mix = false,
  trend,
  select,
}: {
  report: TokenUsageReport;
  mix?: boolean;
  trend?: "runs" | "cost";
  select?: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { t, language } = useAdminLocale();
  useEffect(() => {
    const el = ref.current!;
    const chart = init(el, undefined, { renderer: "svg" });
    const draw = () => {
      const css = getComputedStyle(el);
      const color = css.getPropertyValue("--semi-color-text-1").trim();
      const border = css.getPropertyValue("--semi-color-border").trim();
      const base = {
        animation: false,
        color: ["#7264df", "#ed91ab", "#43b6a5", "#edb05f"],
        legend: {
          bottom: 0,
          itemWidth: 8,
          itemHeight: 8,
          icon: "circle",
          textStyle: { color },
          selectedMode: false,
        },
        tooltip: {
          confine: true,
          renderMode: "richText",
          trigger: mix ? "item" : "axis",
          valueFormatter: (n: number) => n.toLocaleString(language),
        },
      };
      chart.setOption(
        mix
          ? {
              ...base,
              series: [
                {
                  type: "pie",
                  radius: ["45%", "66%"],
                  center: ["50%", "41%"],
                  label: { show: false },
                  padAngle: 2,
                  itemStyle: { borderRadius: 4 },
                  stillShowZeroSum: false,
                  data: categories.map(([key, name]) => ({
                    name: t(name),
                    value: report.totals[key],
                  })),
                },
              ],
            }
          : {
              ...base,
              legend: trend ? { show: false } : base.legend,
              grid: {
                top: 16,
                left: trend === "cost" ? 76 : 49,
                bottom: trend ? 30 : 60,
                right: 12,
              },
              xAxis: {
                type: "category",
                axisLabel: { color },
                axisTick: { show: false },
                axisLine: { show: false },
                data: report.history.map((h) => h.day.slice(5)),
              },
              yAxis: {
                type: "value",
                minInterval: trend === "runs" ? 1 : undefined,
                axisLabel: {
                  color,
                  formatter:
                    trend === "cost"
                      ? (n: number) => dollars(n, language)
                      : compactTokens,
                },
                splitNumber: 4,
                splitLine: {
                  lineStyle: { color: border, type: "dashed", opacity: 0.65 },
                },
              },
              series: trend
                ? [
                    {
                      type: "line",
                      name: t(
                        trend === "cost" ? "Estimated cost" : "Metered runs"
                      ),
                      showSymbol: true,
                      symbolSize: 7,
                      lineStyle: { width: 3 },
                      areaStyle: { opacity: 0.09 },
                      tooltip: {
                        valueFormatter: (value: number, index: number) =>
                          trend === "cost"
                            ? estimated(report.history[index]!, language, t)
                            : value.toLocaleString(language),
                      },
                      data: report.history.map((day) =>
                        trend === "cost" &&
                        day.unpricedRuns &&
                        day.unpricedRuns === day.runs &&
                        !day.cost
                          ? null
                          : day[trend]
                      ),
                    },
                  ]
                : categories.map(([key, name], index) => ({
                    type: "bar",
                    name: t(name),
                    stack: "tokens",
                    barMaxWidth: 36,
                    data: report.history.map((day) => {
                      // Only the last nonempty segment forms the top of the stack.
                      if (
                        !day[key] ||
                        categories
                          .slice(index + 1)
                          .some(([next]) => day[next] > 0)
                      )
                        return day[key];
                      return {
                        value: day[key],
                        itemStyle: { borderRadius: [9, 9, 0, 0] },
                      };
                    }),
                  })),
            }
      );
    };
    draw();
    if (select) {
      chart.on("click", (p) => select(p.dataIndex));
      chart.on("mouseover", (p) => select(p.dataIndex));
    }
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(el);
    const observer = new MutationObserver(draw);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["theme-mode"],
    });
    return () => {
      resize.disconnect();
      observer.disconnect();
      chart.dispose();
    };
  }, [language, t, report, mix, trend, select]);
  return (
    <div
      ref={ref}
      role="img"
      aria-label={
        trend
          ? report.history
              .map(
                (day) =>
                  day.day +
                  " · " +
                  (trend === "runs"
                    ? t("Metered runs") + " " + day.runs
                    : estimated(day, language, t))
              )
              .join(", ")
          : t(mix ? "Token mix" : "Daily usage") +
            " · " +
            categories
              .map(([key, label]) => t(label) + " " + report.totals[key])
              .join(", ")
      }
      style={{ height: trend ? 192 : 248, width: "100%" }}
    />
  );
}
