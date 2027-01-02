import { useState } from "react";
import { Button, Card, Spin, Tag } from "@douyinfe/semi-ui-19";
import { IconRefresh } from "@douyinfe/semi-icons";
import { LineTabs } from "../../shared/LineTabs.tsx";
import { LoadError } from "../../shared/LoadError.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { Downloads } from "./Downloads.tsx";
import { FindMusic } from "./FindMusic.tsx";
import { FindVideo } from "./FindVideo.tsx";
import { availableSources, musicTasks } from "./media-client.ts";
import type { LoadImage } from "./Posters.tsx";
import { ResultRow, useCopy, useLoad } from "./shared.tsx";
import "./media.css";

type Tab = "video" | "music" | "tasks";
const lastTab = new WeakMap<AdminApi, Tab>();

export function MediaCenter({
  apiCall,
  loadImage,
  paused,
  onPair,
  onConfigure,
}: {
  apiCall: AdminApi;
  loadImage: LoadImage;
  paused: boolean;
  onPair: () => void;
  onConfigure: () => void;
}) {
  const copy = useCopy();
  const [tab, setTab] = useState<Tab>(() => lastTab.get(apiCall) ?? "video");
  // Search panels stay mounted once opened, so results survive tab switches.
  const [opened, setOpened] = useState(() => new Set<Tab>([tab]));
  const sources = useLoad(() => availableSources(apiCall), apiCall);
  const props = { apiCall, loadImage, paused, onConfigure };
  const panel = (key: "video" | "music", Panel: typeof FindVideo) =>
    opened.has(key) && (
      <div hidden={tab !== key}>
        {sources.failed ? (
          <LoadError
            title={copy("无法读取服务状态", "Cannot read service status")}
            onRetry={() => location.reload()}
          />
        ) : !sources.data ? (
          <Spin />
        ) : (
          <Panel {...props} sources={sources.data} />
        )}
      </div>
    );
  return (
    <section className="media-center">
      <LineTabs
        activeKey={tab}
        aria-label={copy("影音中心", "Media center")}
        tabList={[
          { itemKey: "video", tab: copy("找片", "Movies & TV") },
          { itemKey: "music", tab: copy("找音乐", "Music") },
          { itemKey: "tasks", tab: copy("下载任务", "Download tasks") },
        ]}
        onChange={(key) => {
          const next = key as Tab;
          lastTab.set(apiCall, next);
          setOpened(new Set(opened).add(next));
          setTab(next);
        }}
      />
      {panel("video", FindVideo)}
      {panel("music", FindMusic)}
      {tab === "tasks" && (
        <>
          <Downloads apiCall={apiCall} paused={paused} onPair={onPair} />
          <MusicTasks apiCall={apiCall} />
        </>
      )}
    </section>
  );
}

function MusicTasks({ apiCall }: { apiCall: AdminApi }) {
  const copy = useCopy();
  const [version, refresh] = useState(0);
  const tasks = useLoad(() => musicTasks(apiCall), version);
  const states: Record<string, string> = {
    waiting: copy("排队中", "Queued"),
    loading: copy("下载中", "Downloading"),
    success: copy("已完成", "Completed"),
    error: copy("出错", "Error"),
  };
  // Nothing to show when SQMusic is not configured.
  if (!tasks.failed && tasks.data === undefined) return null;
  return (
    <Card
      title={copy("音乐下载", "Music downloads")}
      headerExtraContent={
        <Button
          theme="borderless"
          icon={<IconRefresh />}
          aria-label={copy("刷新音乐任务", "Refresh music tasks")}
          onClick={() => refresh((n) => n + 1)}
        />
      }
    >
      {tasks.failed ? (
        copy("无法读取 SQMusic 任务。", "Cannot read SQMusic tasks.")
      ) : !tasks.data?.length ? (
        copy("暂无音乐下载任务。", "No music downloads.")
      ) : (
        <ul className="media-list">
          {tasks.data.map((task) => (
            <ResultRow
              key={task.id}
              title={task.song}
              meta={[
                task.artist,
                task.status === "error" ? task.message : undefined,
              ]}
            >
              <Tag
                color={
                  task.status === "success"
                    ? "green"
                    : task.status === "error"
                      ? "red"
                      : "grey"
                }
              >
                {states[task.status] ?? task.status}
              </Tag>
            </ResultRow>
          ))}
        </ul>
      )}
    </Card>
  );
}
