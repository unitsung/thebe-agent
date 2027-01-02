import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Banner,
  Button,
  Empty,
  Input,
  Modal,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconSearch, IconSetting } from "@douyinfe/semi-icons";
import { LoadError } from "../../shared/LoadError.tsx";
import { useAdminLocale } from "../../shared/locale.tsx";
import { Pager, usePageSize } from "../../shared/Pager.tsx";
import { Unconfirmed } from "./media-client.ts";
import type { LanguageCopy } from "./MediaQuery.ts";

export function useCopy(): LanguageCopy {
  const { language } = useAdminLocale();
  return (zh, en) => (language === "zh-CN" ? zh : en);
}

export function useLoad<T>(load: () => Promise<T>, key: unknown) {
  const [state, set] = useState<{ data?: T; failed?: boolean; key?: unknown }>(
    {}
  );
  useEffect(() => {
    let active = true;
    set({});
    load().then(
      (data) => {
        if (active) set({ data, key });
      },
      () => {
        if (active) set({ failed: true, key });
      }
    );
    return () => {
      active = false;
    };
  }, [key]);
  return state.key === key ? state : {};
}

export function useSearch<T>() {
  const [state, set] = useState<{
    rows?: T[];
    busy: boolean;
    failed?: string;
    page: number;
  }>({ busy: false, page: 1 });
  const ticket = useRef(0);
  const last = useRef<() => Promise<T[]>>(undefined);
  return {
    ...state,
    setPage: (page: number) => set((prior) => ({ ...prior, page })),
    reset() {
      ticket.current++;
      set({ busy: false, page: 1 });
    },
    retry() {
      if (last.current) this.run(last.current);
    },
    run(search: () => Promise<T[]>) {
      last.current = search;
      const current = ++ticket.current;
      set({ busy: true, page: 1 });
      search().then(
        (rows) => {
          if (current === ticket.current) set({ rows, busy: false, page: 1 });
        },
        (error) => {
          if (current === ticket.current)
            set({
              busy: false,
              page: 1,
              failed: error instanceof Error ? error.message : String(error),
            });
        }
      );
    },
  };
}

export function Results<T>({
  search,
  idle,
  render,
}: {
  search: ReturnType<typeof useSearch<T>>;
  idle: string;
  render: (row: T, index: number) => ReactNode;
}) {
  const copy = useCopy();
  const { rows, busy, failed, page, setPage } = search;
  if (failed)
    return (
      <LoadError
        title={copy("搜索失败", "Search failed")}
        detail={failed}
        onRetry={() => search.retry()}
      />
    );
  if (busy) return <Spin />;
  if (!rows?.length)
    return (
      <Typography.Text type="tertiary" className="media-idle">
        {rows ? copy("没有找到结果。", "No results.") : idle}
      </Typography.Text>
    );
  const size = usePageSize();
  const start = (page - 1) * size;
  return (
    <>
      <ul className="media-list">
        {rows
          .slice(start, start + size)
          .map((row, index) => render(row, start + index))}
      </ul>
      <Pager page={page} total={rows.length} onChange={setPage} />
    </>
  );
}

export function NotConfigured({
  text,
  onConfigure,
}: {
  text: string;
  onConfigure: () => void;
}) {
  const copy = useCopy();
  return (
    <Empty description={text}>
      <Button theme="solid" icon={<IconSetting />} onClick={onConfigure}>
        {copy("去配置服务", "Configure services")}
      </Button>
    </Empty>
  );
}

export function SearchBox({
  value,
  placeholder,
  busy,
  onChange,
  onSearch,
}: {
  value: string;
  placeholder: string;
  busy: boolean;
  onChange: (value: string) => void;
  onSearch: () => void;
}) {
  return (
    <Input
      className="media-search"
      size="large"
      prefix={<IconSearch />}
      showClear
      maxLength={200}
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      suffix={busy ? <Spin size="small" /> : undefined}
      onChange={onChange}
      onEnterPress={() => {
        if (!busy && value.trim()) onSearch();
      }}
    />
  );
}

export function ResultRow({
  title,
  meta,
  children,
}: {
  title: string;
  meta: (string | undefined | false)[];
  children: ReactNode;
}) {
  return (
    <li className="media-row">
      <div>
        <Typography.Text strong>{title}</Typography.Text>
        <small>{meta.filter(Boolean).join(" · ")}</small>
      </div>
      {children}
    </li>
  );
}

/** Confirms one write, then reports the outcome in place. */
export function ConfirmWrite({
  title,
  okText,
  ready,
  paused,
  run,
  onClose,
  children,
}: {
  title: string;
  okText: string;
  ready: boolean;
  paused: boolean;
  run: () => Promise<string>;
  onClose: () => void;
  children: ReactNode;
}) {
  const copy = useCopy();
  const { t } = useAdminLocale();
  const [busy, setBusy] = useState(false);
  const [outcome, report] = useState<{ ok: boolean; text: string }>();
  async function submit() {
    if (busy || outcome || !ready || paused) return;
    setBusy(true);
    try {
      report({ ok: true, text: await run() });
    } catch (error) {
      report({
        ok: false,
        text:
          error instanceof Unconfirmed || !(error instanceof Error)
            ? copy(
                "结果未确认。请先到对应服务核对，避免重复提交。",
                "Unconfirmed. Check the service before submitting again."
              )
            : error.message +
              copy(
                "。请先核对，避免重复提交。",
                ". Check before submitting again."
              ),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      visible
      maskClosable={false}
      width="min(520px,94vw)"
      title={title}
      okText={okText}
      cancelText={t("Cancel")}
      hasCancel={!outcome}
      confirmLoading={busy}
      okButtonProps={{ disabled: !outcome && (!ready || paused) }}
      onOk={() => (outcome ? onClose() : void submit())}
      onCancel={() => {
        if (!busy) onClose();
      }}
      {...(outcome ? { okText: copy("关闭", "Close") } : {})}
    >
      <div className="media-dialog">
        {outcome ? (
          <Banner
            type={outcome.ok ? "success" : "warning"}
            closeIcon={null}
            description={outcome.text}
          />
        ) : (
          children
        )}
      </div>
    </Modal>
  );
}
