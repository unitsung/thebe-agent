import { useState } from "react";
import {
  Button,
  Radio,
  RadioGroup,
  Select,
  Spin,
  Tag,
} from "@douyinfe/semi-ui-19";
import { IconDownload, IconPlus, IconSave } from "@douyinfe/semi-icons";
import type { AdminApi } from "../../shared/types.ts";
import { formatBytes } from "./DownloadsQueue.ts";
import { PosterWall, TitleDialog, type LoadImage } from "./Posters.tsx";
import {
  libraries,
  mediaryLibrary,
  searchDrive,
  searchMediary,
  searchLibrary,
  searchTorrents,
  type Library,
  type LibraryItem,
  type MediaryTitle,
  type Share,
  type Sources,
  type Torrent,
} from "./media-client.ts";
import {
  NotConfigured,
  ResultRow,
  Results,
  SearchBox,
  useCopy,
  useLoad,
  useSearch,
} from "./shared.tsx";
import { LibraryDialog, ShareDialog, TorrentDialog } from "./VideoDialogs.tsx";

type Found =
  | { type: "mediary"; row: MediaryTitle }
  | { type: "library"; service: Library; row: LibraryItem }
  | { type: "torrent"; row: Torrent }
  | { type: "drive"; row: Share };
type Mode = Found["type"];

export function FindVideo({
  apiCall,
  loadImage,
  paused,
  sources,
  onConfigure,
}: {
  apiCall: AdminApi;
  loadImage: LoadImage;
  paused: boolean;
  sources: Sources;
  onConfigure: () => void;
}) {
  const copy = useCopy();
  const modes: { value: Mode; label: string }[] = [];
  if (sources.mediary)
    modes.push({ value: "mediary", label: copy("巡影", "Mediary") });
  if (sources.drive)
    modes.push({ value: "drive", label: copy("网盘资源", "Cloud drive") });
  if (sources.libraries.length)
    modes.push({ value: "library", label: copy("影视订阅", "Library") });
  if (sources.torrent)
    modes.push({ value: "torrent", label: copy("种子资源", "Torrents") });
  const [mode, setMode] = useState(modes[0]?.value);
  const [service, setService] = useState(sources.libraries[0]);
  const [query, setQuery] = useState("");
  const [chosen, choose] = useState<Found>();
  const search = useSearch<Found>();
  if (!mode)
    return (
      <NotConfigured
        text={copy(
          "还没有配置找片服务。推荐添加巡影和 CloudSaver，可直接扫描本地服务一键添加。",
          "No movie source yet. Add Mediary and CloudSaver; a local scan can do it in one click."
        )}
        onConfigure={onConfigure}
      />
    );
  function run(source = mode, q = query.trim()) {
    search.run(async () => {
      if (source === "mediary")
        return (await searchMediary(apiCall, q)).map((row) => ({
          type: "mediary",
          row,
        }));
      if (source === "torrent")
        return (await searchTorrents(apiCall, q)).map((row) => ({
          type: "torrent",
          row,
        }));
      if (source === "drive")
        return (await searchDrive(apiCall, q)).map((row) => ({
          type: "drive",
          row,
        }));
      return (await searchLibrary(apiCall, service!, q)).map((row) => ({
        type: "library",
        service: service!,
        row,
      }));
    });
  }
  const close = { apiCall, paused, onClose: () => choose(undefined) };
  return (
    <div className="media-panel">
      <SearchBox
        value={query}
        busy={search.busy}
        placeholder={copy(
          "输入片名，按回车搜索",
          "Type a title and press Enter"
        )}
        onChange={setQuery}
        onSearch={() => run()}
      />
      <div className="media-options">
        <RadioGroup
          type="button"
          aria-label={copy("搜索来源", "Source")}
          value={mode}
          onChange={(event) => {
            setMode(event.target.value as Mode);
            search.reset();
          }}
        >
          {modes.map((item) => (
            <Radio key={item.value} value={item.value}>
              {item.label}
            </Radio>
          ))}
        </RadioGroup>
        {mode === "library" && sources.libraries.length > 1 && (
          <Select
            aria-label={copy("订阅服务", "Library service")}
            value={service}
            onChange={(value) => {
              setService(value as Library);
              search.reset();
            }}
            optionList={sources.libraries.map((value) => ({
              value,
              label: libraries[value],
            }))}
          />
        )}
      </div>
      {mode === "mediary" && !search.busy && !search.failed && (
        <MediaryWall
          apiCall={apiCall}
          load={loadImage}
          found={search.rows?.flatMap((item) =>
            item.type === "mediary" ? [item.row] : []
          )}
          onOpen={(row) => choose({ type: "mediary", row })}
        />
      )}
      {(mode !== "mediary" || search.busy || search.failed) && (
        <Results
          search={search}
          idle={copy(
            "搜到后可以直接订阅、下载或转存。",
            "Add, download or save straight from the results."
          )}
          render={(found, index) =>
            found.type === "mediary" ? null : found.type === "library" ? (
              <ResultRow
                key={index}
                title={found.row.title}
                meta={[
                  found.row.mediaType === "tv"
                    ? copy("剧集", "Series")
                    : copy("电影", "Movie"),
                  found.row.year ? String(found.row.year) : undefined,
                ]}
              >
                {found.row.inLibrary ? (
                  <Tag color="green">{copy("已在库", "In library")}</Tag>
                ) : (
                  <Button
                    icon={<IconPlus />}
                    disabled={paused}
                    onClick={() => choose(found)}
                  >
                    {copy("订阅", "Add")}
                  </Button>
                )}
              </ResultRow>
            ) : (
              <ResultRow
                key={index}
                title={found.row.title}
                meta={
                  found.type === "torrent"
                    ? [
                        found.row.quality,
                        found.row.size === undefined
                          ? undefined
                          : formatBytes(found.row.size),
                        found.row.seeders === undefined
                          ? undefined
                          : copy("做种 ", "Seeders ") + found.row.seeders,
                        found.row.indexer,
                      ]
                    : [
                        found.row.cloudType === "115"
                          ? "115"
                          : copy("夸克", "Quark"),
                        found.row.size,
                        found.row.channel,
                      ]
                }
              >
                <Button
                  icon={
                    found.type === "torrent" ? <IconDownload /> : <IconSave />
                  }
                  disabled={paused}
                  onClick={() => choose(found)}
                >
                  {found.type === "torrent"
                    ? copy("下载", "Download")
                    : copy("转存", "Save")}
                </Button>
              </ResultRow>
            )
          }
        />
      )}
      {chosen?.type === "mediary" && (
        <TitleDialog
          {...close}
          work={chosen.row}
          load={loadImage}
          onDrive={
            sources.drive
              ? () => {
                  const title = chosen.row.title;
                  choose(undefined);
                  setMode("drive");
                  setQuery(title);
                  run("drive", title);
                }
              : undefined
          }
        />
      )}
      {chosen?.type === "library" && (
        <LibraryDialog {...close} service={chosen.service} row={chosen.row} />
      )}
      {chosen?.type === "torrent" && (
        <TorrentDialog {...close} row={chosen.row} />
      )}
      {chosen?.type === "drive" && <ShareDialog {...close} row={chosen.row} />}
    </div>
  );
}

/** Search results as posters; the 巡影 library until something is searched. */
function MediaryWall({
  apiCall,
  load,
  found,
  onOpen,
}: {
  apiCall: AdminApi;
  load: LoadImage;
  found?: MediaryTitle[];
  onOpen: (work: MediaryTitle) => void;
}) {
  const copy = useCopy();
  const library = useLoad(() => mediaryLibrary(apiCall), apiCall);
  const titles = found ?? library.data;
  if (!titles)
    return library.failed ? (
      <p className="media-idle">
        {copy(
          "输入片名即可搜索。要显示巡影片库和订阅，请在服务连接里填写代理令牌。",
          "Search by title. Add the agent token under service connections to show the library and order titles."
        )}
      </p>
    ) : (
      <Spin />
    );
  if (!titles.length)
    return (
      <p className="media-idle">
        {found
          ? copy("没有找到结果。", "No results.")
          : copy(
              "片库还是空的，先搜一部。",
              "The library is empty. Search for a title."
            )}
      </p>
    );
  return (
    <>
      <h2 className="poster-heading">
        {found ? copy("搜索结果", "Results") : copy("片库", "Library")}
      </h2>
      <PosterWall titles={titles} load={load} onOpen={onOpen} />
    </>
  );
}
