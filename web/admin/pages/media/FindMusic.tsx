import { useState } from "react";
import {
  Banner,
  Button,
  Radio,
  RadioGroup,
  Select,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { AdminApi } from "../../shared/types.ts";
import {
  downloadMusic,
  musicPlatforms,
  searchMusic,
  type Music,
  type MusicKind,
  type Sources,
} from "./media-client.ts";
import {
  ConfirmWrite,
  NotConfigured,
  ResultRow,
  Results,
  SearchBox,
  useCopy,
  useLoad,
  useSearch,
} from "./shared.tsx";

/** One approval covers one album; Core refuses longer box sets. */
const MAX_ALBUM_SONGS = 60;

export function FindMusic({
  apiCall,
  paused,
  sources,
  onConfigure,
}: {
  apiCall: AdminApi;
  paused: boolean;
  sources: Sources;
  onConfigure: () => void;
}) {
  const copy = useCopy();
  const platforms = useLoad(
    async () => (sources.music ? musicPlatforms(apiCall) : []),
    apiCall
  );
  const [picked, setPlatform] = useState<string>();
  const [kind, setKind] = useState<MusicKind>("song");
  const [query, setQuery] = useState("");
  const [chosen, choose] = useState<Music>();
  const [quality, setQuality] = useState<string>();
  const search = useSearch<Music>();
  const platform = picked ?? platforms.data?.[0]?.value;
  if (!sources.music)
    return (
      <NotConfigured
        text={copy(
          "还没有配置找音乐服务 SQMusic。",
          "Configure SQMusic to search for music."
        )}
        onConfigure={onConfigure}
      />
    );
  if (platforms.failed)
    return (
      <Banner
        type="warning"
        closeIcon={null}
        description={copy(
          "无法连接 SQMusic，请检查服务。",
          "Cannot reach SQMusic."
        )}
      />
    );
  if (!platforms.data) return <Spin />;
  const chosenQuality = quality ?? chosen?.qualities[0];
  return (
    <div className="media-panel">
      <SearchBox
        value={query}
        busy={search.busy}
        placeholder={copy(
          "输入歌名、歌手或专辑，按回车搜索",
          "Type a song, artist or album and press Enter"
        )}
        onChange={setQuery}
        onSearch={() => {
          if (platform)
            search.run(() =>
              searchMusic(apiCall, platform, kind, query.trim())
            );
        }}
      />
      <div className="media-options">
        <RadioGroup
          type="button"
          aria-label={copy("类型", "Type")}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as MusicKind);
            search.reset();
          }}
        >
          <Radio value="song">{copy("单曲", "Songs")}</Radio>
          <Radio value="album">{copy("专辑", "Albums")}</Radio>
        </RadioGroup>
        <Select
          aria-label={copy("音乐平台", "Platform")}
          value={platform}
          onChange={(value) => {
            setPlatform(String(value));
            search.reset();
          }}
          optionList={platforms.data}
        />
      </div>
      <Results
        search={search}
        idle={copy(
          "搜到后可以下载到你自己的音乐库。",
          "Download results into your own music library."
        )}
        render={(music) => (
          <ResultRow
            key={music.platform + music.kind + music.id}
            title={music.name}
            meta={[
              music.artists,
              music.album,
              music.songCount
                ? music.songCount + copy(" 首", " tracks")
                : undefined,
            ]}
          >
            <Button
              disabled={
                paused ||
                (music.kind === "album" &&
                  !(music.songCount && music.songCount <= MAX_ALBUM_SONGS))
              }
              onClick={() => {
                setQuality(undefined);
                choose(music);
              }}
            >
              {copy("下载", "Download")}
            </Button>
          </ResultRow>
        )}
      />
      {chosen && (
        <ConfirmWrite
          title={copy("下载音乐", "Download music")}
          okText={copy("开始下载", "Start download")}
          paused={paused}
          ready
          onClose={() => choose(undefined)}
          run={async () =>
            (await downloadMusic(
              apiCall,
              chosen,
              chosen.kind === "song" ? chosenQuality : undefined
            ))
              ? copy(
                  "已加入下载队列，请到“下载任务”查看。",
                  "Queued. Follow it under Download tasks."
                )
              : copy(
                  "SQMusic 已受理，但任务列表里还没看到，请稍后核对。",
                  "Accepted, but the task is not listed yet. Check shortly."
                )
          }
        >
          <Typography.Text strong>
            {chosen.name}
            {chosen.artists ? " · " + chosen.artists : ""}
          </Typography.Text>
          {chosen.kind === "song" && chosen.qualities.length > 0 && (
            <label>
              {copy("音质", "Quality")}
              <Select
                aria-label={copy("音质", "Quality")}
                value={chosenQuality}
                onChange={(value) => setQuality(String(value))}
                optionList={chosen.qualities.map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </label>
          )}
        </ConfirmWrite>
      )}
    </div>
  );
}
