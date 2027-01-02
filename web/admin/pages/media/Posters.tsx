/**
 * The poster wall, following 巡影 (Mediary Scout, 0BSD): 2:3 artwork, lift on
 * hover, title and year underneath.
 */
import { useEffect, useState } from "react";
import { Button, Select } from "@douyinfe/semi-ui-19";
import { IconImage, IconPlus, IconSearch } from "@douyinfe/semi-icons";
import { Pager } from "../../shared/Pager.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { orderTitle, posterPath, type MediaryTitle } from "./media-client.ts";
import { ConfirmWrite, useCopy } from "./shared.tsx";

export type LoadImage = (path: string) => Promise<Blob>;
const WALL_SIZES = [24, 48, 96];

function Art({ load, file }: { load: LoadImage; file?: string }) {
  const [url, set] = useState<string>();
  useEffect(() => {
    if (!file) return;
    let live = true;
    let made: string | undefined;
    load(posterPath(file)).then(
      (blob) => {
        if (live) set((made = URL.createObjectURL(blob)));
      },
      () => {}
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      set(undefined);
    };
  }, [load, file]);
  return (
    <span className="poster-art">
      {url ? <img src={url} alt="" /> : <IconImage size="extra-large" />}
    </span>
  );
}

function useMeta() {
  const copy = useCopy();
  return (work: MediaryTitle) =>
    [
      work.year ? String(work.year) : undefined,
      work.type === "tv" ? copy("剧集", "Series") : copy("电影", "Movie"),
    ]
      .filter(Boolean)
      .join(" · ");
}

export function PosterWall({
  titles,
  load,
  onOpen,
}: {
  titles: MediaryTitle[];
  load: LoadImage;
  onOpen: (work: MediaryTitle) => void;
}) {
  const meta = useMeta();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(WALL_SIZES[0]!);
  const current = Math.min(page, Math.ceil(titles.length / size) || 1);
  const start = (current - 1) * size;
  return (
    <>
      <div className="poster-grid">
        {titles.slice(start, start + size).map((work) => (
          <button
            type="button"
            key={work.type + work.tmdbId}
            className="poster-card"
            onClick={() => onOpen(work)}
          >
            <Art load={load} file={work.poster} />
            {work.orderable && (
              <span className="poster-play" aria-hidden="true">
                <IconPlus />
              </span>
            )}
            <strong>{work.title}</strong>
            <span className="poster-meta">
              {meta(work)}
              {work.status && (
                <em data-missing={work.status.startsWith("缺") || undefined}>
                  {" · " + work.status}
                </em>
              )}
            </span>
          </button>
        ))}
      </div>
      <Pager
        page={current}
        total={titles.length}
        pageSize={size}
        sizes={WALL_SIZES}
        onSizeChange={setSize}
        onChange={setPage}
      />
    </>
  );
}

export function TitleDialog({
  apiCall,
  work,
  load,
  paused,
  onClose,
  onDrive,
}: {
  apiCall: AdminApi;
  work: MediaryTitle;
  load: LoadImage;
  paused: boolean;
  onClose: () => void;
  onDrive?: () => void;
}) {
  const copy = useCopy();
  const meta = useMeta();
  const [season, setSeason] = useState(
    work.seasons.length ? Math.max(...work.seasons) : undefined
  );
  return (
    <ConfirmWrite
      title={work.title}
      okText={copy("订阅", "Order")}
      ready={work.orderable}
      paused={paused}
      onClose={onClose}
      run={async () =>
        (await orderTitle(apiCall, work, season)) ||
        copy("已提交给巡影。", "Sent to Mediary.")
      }
    >
      <div className="poster-detail">
        <Art load={load} file={work.poster} />
        <div>
          <span className="poster-meta">
            {meta(work)}
            {work.status && " · " + work.status}
          </span>
          {work.overview && <p>{work.overview}</p>}
          {work.type === "tv" && work.orderable && work.seasons.length > 1 && (
            <Select
              aria-label={copy("季", "Season")}
              value={season}
              onChange={(value) => setSeason(Number(value))}
              optionList={work.seasons.map((value) => ({
                value,
                label: copy(`第 ${value} 季`, `Season ${value}`),
              }))}
            />
          )}
          {onDrive && (
            <Button icon={<IconSearch />} onClick={onDrive}>
              {copy("在网盘里找", "Search cloud drives")}
            </Button>
          )}
        </div>
      </div>
    </ConfirmWrite>
  );
}
