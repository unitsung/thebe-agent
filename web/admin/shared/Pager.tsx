import { useSyncExternalStore } from "react";
import { Button, Pagination, Select, Typography } from "@douyinfe/semi-ui-19";
import { IconChevronLeft, IconChevronRight } from "@douyinfe/semi-icons";
import { useAdminLocale } from "./locale.tsx";

export const PAGE_SIZE = 10;
export const PAGE_SIZES = [10, 20, 50, 100];

// One size for every list, remembered in this browser.
const KEY = "thebe.pageSize";
const listeners = new Set<() => void>();
let chosen: number | undefined;

function storedPageSize() {
  if (chosen === undefined) {
    let saved = 0;
    try {
      saved = Number(localStorage.getItem(KEY));
    } catch {
      // Storage can be unavailable; the default applies.
    }
    chosen = PAGE_SIZES.includes(saved) ? saved : PAGE_SIZE;
  }
  return chosen;
}

export function setPageSize(size: number) {
  chosen = size;
  try {
    localStorage.setItem(KEY, String(size));
  } catch {
    // The choice still applies until the page is closed.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function usePageSize() {
  return useSyncExternalStore(subscribe, storedPageSize, () => PAGE_SIZE);
}

function usePagerText() {
  const { language } = useAdminLocale();
  const zh = language === "zh-CN";
  return {
    total: (count: number) => (zh ? `共 ${count} 条` : `${count} in total`),
    perPage: (size: number) => (zh ? `${size} 条/页` : `${size} / page`),
  };
}

/** Semi Table `pagination` props that match `Pager`. */
export function useTablePaging() {
  const pageSize = usePageSize();
  const text = usePagerText();
  return (count = Infinity) =>
    count > 0
      ? {
          pageSize,
          pageSizeOpts: PAGE_SIZES,
          showSizeChanger: true,
          onPageSizeChange: setPageSize,
          formatPageText: (page?: { total?: number }) =>
            text.total(page?.total ?? 0),
        }
      : false;
}

export function Pager({
  page,
  total,
  pageSize,
  sizes = PAGE_SIZES,
  onSizeChange = setPageSize,
  onChange,
}: {
  page: number;
  total: number;
  pageSize?: number;
  sizes?: number[];
  onSizeChange?: (size: number) => void;
  onChange: (page: number) => void;
}) {
  const stored = usePageSize();
  const text = usePagerText();
  if (!total) return null;
  return (
    <div className="pager">
      <Typography.Text type="tertiary" size="small">
        {text.total(total)}
      </Typography.Text>
      <Pagination
        currentPage={page}
        pageSize={pageSize ?? stored}
        pageSizeOpts={sizes}
        total={total}
        showSizeChanger
        popoverPosition="topRight"
        onPageChange={onChange}
        onPageSizeChange={(size) => {
          onSizeChange(size);
          onChange(1);
        }}
      />
    </div>
  );
}

/** For cursor and offset APIs that cannot report a total. */
export function CursorPager({
  label,
  pageSize,
  onSizeChange = setPageSize,
  onPrevious,
  onNext,
}: {
  label?: string;
  pageSize?: number;
  onSizeChange?: (size: number) => void;
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  const { t } = useAdminLocale();
  const text = usePagerText();
  if (!label && !onPrevious && !onNext) return null;
  return (
    <div className="pager">
      {label && (
        <Typography.Text type="tertiary" size="small">
          {label}
        </Typography.Text>
      )}
      <Button
        theme="borderless"
        type="tertiary"
        size="small"
        icon={<IconChevronLeft />}
        title={t("Previous")}
        aria-label={t("Previous")}
        disabled={!onPrevious}
        onClick={onPrevious}
      />
      <Button
        theme="borderless"
        type="tertiary"
        size="small"
        icon={<IconChevronRight />}
        title={t("Next")}
        aria-label={t("Next")}
        disabled={!onNext}
        onClick={onNext}
      />
      {pageSize && (
        <Select
          size="small"
          value={pageSize}
          optionList={PAGE_SIZES.map((value) => ({
            value,
            label: text.perPage(value),
          }))}
          onChange={(value) => onSizeChange(Number(value))}
        />
      )}
    </div>
  );
}
