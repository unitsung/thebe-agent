import { Tabs } from "@douyinfe/semi-ui-19";
import { IconChevronLeft, IconChevronRight } from "@douyinfe/semi-icons";
import type { ComponentProps } from "react";
import { PageAction } from "../shell/PageActions.tsx";
import { useAdminLocale } from "./locale.tsx";

export function LineTabs(props: ComponentProps<typeof Tabs>) {
  const { t } = useAdminLocale();
  return (
    <Tabs
      {...props}
      type="line"
      collapsible="auto"
      renderArrow={(items, side, scroll) => (
        <PageAction
          key={side}
          label={t(side === "start" ? "Previous" : "Next")}
          icon={side === "start" ? <IconChevronLeft /> : <IconChevronRight />}
          disabled={!items.length}
          onClick={scroll}
        />
      )}
    />
  );
}
