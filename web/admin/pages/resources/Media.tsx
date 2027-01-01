import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Input,
  Pagination,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconRefresh,
  IconSearch,
  IconSmartphoneStroked,
} from "@douyinfe/semi-icons";
import type { AdminApi } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { CopyButton } from "../chat/CopyButton.tsx";
import { MediaHandoff } from "./MediaHandoff.tsx";
import {
  cleanText,
  mediaProviders,
  searchMedia,
  services,
  type Provider,
  type ResourceProps,
  type MediaItem,
} from "./MediaQuery.ts";

type Search = {
  provider?: Provider;
  query: string;
  page: number;
  result?: Awaited<ReturnType<typeof searchMedia>>;
};
const searches = new WeakMap<AdminApi, Search>();

export function Media({ apiCall, paused, onPair }: ResourceProps) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const [options, setOptions] = useState<Provider[]>();
  const [request, reload] = useState(0);
  const [form, set] = useState<Search>(
    () => searches.get(apiCall) ?? { query: "", page: 1 }
  );
  const [item, show] = useState<MediaItem>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const generation = useRef(0);
  const edit = (next: Search) => {
    searches.set(apiCall, next);
    set(next);
  };
  useEffect(() => {
    const id = ++generation.current;
    setOptions(undefined);
    fail(false);
    void services(apiCall).then(
      (list) => {
        if (id !== generation.current) return;
        setOptions(list);
      },
      () => {
        if (id === generation.current) fail(true);
      }
    );
    return () => {
      generation.current++;
    };
  }, [apiCall, request]);
  const provider =
    form.provider && options?.includes(form.provider)
      ? form.provider
      : options?.[0];
  const result = provider === form.provider ? form.result : undefined;
  const valid = !!(provider && cleanText(form.query)) && !paused && !busy;
  async function search() {
    if (!provider || !valid) return;
    const id = ++generation.current;
    wait(true);
    fail(false);
    edit({ ...form, provider, page: 1, result: undefined });
    try {
      const current = await searchMedia(apiCall, provider, form.query);
      if (id === generation.current)
        edit({ ...form, provider, page: 1, result: current });
    } catch {
      if (id === generation.current) fail(true);
    } finally {
      if (id === generation.current) wait(false);
    }
  }
  const size = 10;
  const handoff = zh ? "在 App 中继续" : "Continue in app";
  return (
    <div className="acp-settings" style={{ overflowWrap: "anywhere" }}>
      <PageActions>
        <PageAction
          id="media-refresh"
          label={t("Refresh")}
          icon={<IconRefresh />}
          disabled={busy}
          onClick={() => {
            edit({ ...form, result: undefined });
            reload((n) => n + 1);
          }}
        />
      </PageActions>
      {failed && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            zh
              ? "查询不可用，请核对服务连接。"
              : "Search unavailable. Check service connections."
          }
        />
      )}
      {!failed && !options && <Spin />}
      {options?.length === 0 && (
        <Banner
          type="info"
          closeIcon={null}
          description={
            zh
              ? "请先在服务连接中配置 Radarr、Sonarr、Seerr、AutoBangumi 或 CloudSaver。"
              : "Configure Radarr, Sonarr, Seerr, AutoBangumi or CloudSaver in service connections."
          }
        />
      )}
      {provider && (
        <>
          <Select
            style={{ width: "100%" }}
            aria-label={zh ? "查询服务" : "Search service"}
            value={provider}
            disabled={busy}
            onChange={(key) => {
              fail(false);
              edit({
                ...form,
                provider: key as Provider,
                page: 1,
                result: undefined,
              });
            }}
          >
            {options?.map((key) => (
              <Select.Option key={key} value={key}>
                {mediaProviders[key]}
              </Select.Option>
            ))}
          </Select>
          <div style={{ display: "flex", gap: 8 }}>
            <Input
              id="media-search"
              placeholder={zh ? "搜索标题" : "Search by title"}
              aria-label={zh ? "标题" : "Title"}
              maxLength={180}
              value={form.query}
              showClear
              disabled={busy}
              onEnterPress={() => void search()}
              onChange={(query) => {
                fail(false);
                edit({ query, page: 1, provider });
              }}
            />
            <Tooltip content={t("Search")}>
              <Button
                id="media-submit"
                aria-label={t("Search")}
                icon={<IconSearch />}
                theme="solid"
                loading={busy}
                disabled={!valid}
                onClick={() => void search()}
              />
            </Tooltip>
          </div>
          <Typography.Text type="tertiary">
            {zh
              ? "仅将标题发送给所选服务。请勿输入网址或密钥。"
              : "Search sends the title to the selected service. Exclude URLs and credentials."}
          </Typography.Text>
          {result && (
            <>
              <Space wrap>
                <Tag>{mediaProviders[provider]}</Tag>
                <Typography.Text>
                  {result.items.length
                    ? (zh ? "显示条目 " : "Showing ") + result.items.length
                    : zh
                      ? "暂无可显示的结果"
                      : "No results to display"}
                </Typography.Text>
                {!!result.hidden && (
                  <Tag>
                    {zh
                      ? "已隐藏不安全或无效条目"
                      : "Unsafe or invalid entries hidden"}
                  </Tag>
                )}
                {result.more && (
                  <Tag>{zh ? "仅显示首批结果" : "First batch only"}</Tag>
                )}
              </Space>
              {result.items
                .slice((form.page - 1) * size, form.page * size)
                .map((row, index) => (
                  <Card key={index + form.page * size}>
                    <div
                      style={{ display: "flex", gap: 10, alignItems: "center" }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Typography.Text strong>{row.title}</Typography.Text>
                        <div>
                          <Space wrap>
                            <Typography.Text type="tertiary">
                              {row.category === "tv"
                                ? zh
                                  ? "剧集"
                                  : "TV"
                                : row.category === "movies"
                                  ? zh
                                    ? "电影"
                                    : "Movie"
                                  : zh
                                    ? "文件"
                                    : "Files"}
                              {row.year && " · " + row.year}
                            </Typography.Text>
                            {row.inLibrary && (
                              <Tag color="green">
                                {zh ? "服务已收录" : "In service library"}
                              </Tag>
                            )}
                          </Space>
                        </div>
                      </div>
                      <CopyButton
                        text={row.title}
                        label={zh ? "复制标题" : "Copy title"}
                      />
                      <Tooltip content={handoff}>
                        <Button
                          theme="borderless"
                          icon={<IconSmartphoneStroked />}
                          aria-label={handoff}
                          onClick={() => show(row)}
                        />
                      </Tooltip>
                    </div>
                  </Card>
                ))}
              {result.items.length > size && (
                <Pagination
                  total={result.items.length}
                  pageSize={size}
                  currentPage={form.page}
                  onPageChange={(page) => edit({ ...form, page })}
                />
              )}
            </>
          )}
        </>
      )}
      {item && (
        <MediaHandoff
          apiCall={apiCall}
          onPair={onPair}
          item={item}
          onClose={() => show(undefined)}
        />
      )}
    </div>
  );
}
