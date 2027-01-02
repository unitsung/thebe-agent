import { useState } from "react";
import {
  Button,
  Checkbox,
  CheckboxGroup,
  Select,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconArrowLeft, IconFolder } from "@douyinfe/semi-icons";
import type { AdminApi } from "../../shared/types.ts";
import { formatBytes } from "./DownloadsQueue.ts";
import {
  addToLibrary,
  download,
  downloadEngines,
  driveFolders,
  libraries,
  libraryOptions,
  saveShare,
  shareFiles,
  type Library,
  type LibraryItem,
  type Share,
  type Torrent,
} from "./media-client.ts";
import { ConfirmWrite, useCopy, useLoad } from "./shared.tsx";

type Common = { apiCall: AdminApi; paused: boolean; onClose: () => void };

export function LibraryDialog({
  apiCall,
  paused,
  onClose,
  service,
  row,
}: Common & { service: Library; row: LibraryItem }) {
  const copy = useCopy();
  const needsTarget = service !== "seerr";
  const options = useLoad(
    async () => (needsTarget ? libraryOptions(apiCall, service) : undefined),
    service
  );
  const [folder, setFolder] = useState<string>();
  const [profile, setProfile] = useState<number>();
  const chosenFolder = folder ?? options.data?.folders[0];
  const chosenProfile = profile ?? options.data?.profiles[0]?.id;
  return (
    <ConfirmWrite
      title={copy("添加到 ", "Add to ") + libraries[service]}
      okText={copy("添加", "Add")}
      paused={paused}
      onClose={onClose}
      ready={!needsTarget || !!(chosenFolder && chosenProfile)}
      run={async () => {
        await addToLibrary(apiCall, service, row, {
          folder: chosenFolder,
          profile: chosenProfile,
        });
        return copy(
          "已提交。服务会自动寻找资源。",
          "Submitted. The service will look for a release."
        );
      }}
    >
      <Typography.Text strong>
        {row.title}
        {row.year ? " (" + row.year + ")" : ""}
      </Typography.Text>
      {needsTarget &&
        (options.failed ? (
          <Typography.Text type="danger">
            {copy("无法读取保存选项。", "Cannot read save options.")}
          </Typography.Text>
        ) : !options.data ? (
          <Spin />
        ) : (
          <>
            <label>
              {copy("保存目录", "Root folder")}
              <Select
                aria-label={copy("保存目录", "Root folder")}
                value={chosenFolder}
                onChange={(value) => setFolder(String(value))}
                optionList={options.data.folders.map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </label>
            <label>
              {copy("画质配置", "Quality profile")}
              <Select
                aria-label={copy("画质配置", "Quality profile")}
                value={chosenProfile}
                onChange={(value) => setProfile(Number(value))}
                optionList={options.data.profiles.map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
              />
            </label>
          </>
        ))}
    </ConfirmWrite>
  );
}

export function TorrentDialog({
  apiCall,
  paused,
  onClose,
  row,
}: Common & { row: Torrent }) {
  const copy = useCopy();
  const engines = useLoad(() => downloadEngines(apiCall), apiCall);
  const [engine, setEngine] = useState<string>();
  const chosen = engine ?? engines.data?.[0];
  return (
    <ConfirmWrite
      title={copy("下载", "Download")}
      okText={copy("开始下载", "Start download")}
      paused={paused}
      onClose={onClose}
      ready={!!chosen}
      run={async () => {
        await download(apiCall, chosen!, row.url);
        return copy(
          "下载器已受理，请到“下载任务”查看进度。",
          "Accepted. Follow progress under Download tasks."
        );
      }}
    >
      <Typography.Text strong>{row.title}</Typography.Text>
      {engines.failed ? (
        <Typography.Text type="danger">
          {copy("无法读取下载器。", "Cannot read downloaders.")}
        </Typography.Text>
      ) : !engines.data ? (
        <Spin />
      ) : !engines.data.length ? (
        <Typography.Text type="danger">
          {copy(
            "还没有配置 qBittorrent 或 aria2。",
            "Configure qBittorrent or aria2 first."
          )}
        </Typography.Text>
      ) : (
        <label>
          {copy("下载器", "Downloader")}
          <Select
            aria-label={copy("下载器", "Downloader")}
            value={chosen}
            onChange={(value) => setEngine(String(value))}
            optionList={engines.data.map((value) => ({ value, label: value }))}
          />
        </label>
      )}
    </ConfirmWrite>
  );
}

export function ShareDialog({
  apiCall,
  paused,
  onClose,
  row,
}: Common & { row: Share }) {
  const copy = useCopy();
  const root = { id: "0", name: copy("根目录", "Root") };
  const content = useLoad(() => shareFiles(apiCall, row), row.shareCode);
  const [trail, setTrail] = useState([root]);
  const target = trail[trail.length - 1]!;
  const folders = useLoad(
    () => driveFolders(apiCall, row.cloudType, target.id),
    target.id
  );
  const [picked, setPicked] = useState<string[]>();
  const chosen = picked ?? content.data?.files.map((file) => file.fileId) ?? [];
  // Quark refuses saves into its root folder.
  const rootRefused = row.cloudType === "quark" && target.id === "0";
  return (
    <ConfirmWrite
      title={copy("转存到网盘", "Save to cloud drive")}
      okText={copy("转存到此目录", "Save here")}
      paused={paused}
      onClose={onClose}
      ready={!!content.data && chosen.length > 0 && !rootRefused}
      run={async () => {
        await saveShare(apiCall, row, content.data!, chosen, target.id);
        return copy("已转存到 ", "Saved to ") + target.name;
      }}
    >
      <Typography.Text strong>{row.title}</Typography.Text>
      {content.failed ? (
        <Typography.Text type="danger">
          {copy(
            "无法读取分享内容，链接可能已失效。",
            "Cannot read this share. The link may have expired."
          )}
        </Typography.Text>
      ) : !content.data ? (
        <Spin />
      ) : (
        <CheckboxGroup
          className="media-files"
          aria-label={copy("要转存的文件", "Files to save")}
          value={chosen}
          onChange={(value) => setPicked(value.map(String))}
        >
          {content.data.files.map((file) => (
            <Checkbox key={file.fileId} value={file.fileId}>
              {file.name}
              {"fileSize" in file && typeof file.fileSize === "number"
                ? " · " + formatBytes(file.fileSize)
                : ""}
            </Checkbox>
          ))}
        </CheckboxGroup>
      )}
      <div className="media-folder-path">
        {trail.length > 1 && (
          <Button
            theme="borderless"
            icon={<IconArrowLeft />}
            aria-label={copy("上一级", "Up")}
            onClick={() => setTrail(trail.slice(0, -1))}
          />
        )}
        <Typography.Text>
          {copy("保存到：", "Save to: ")}
          {trail.map((folder) => folder.name).join(" / ")}
        </Typography.Text>
      </div>
      {folders.failed ? (
        <Typography.Text type="danger">
          {copy("无法读取网盘目录。", "Cannot list folders.")}
        </Typography.Text>
      ) : !folders.data ? (
        <Spin />
      ) : (
        <div className="media-files">
          {folders.data.map((folder) => (
            <Button
              key={folder.id}
              theme="borderless"
              type="tertiary"
              icon={<IconFolder />}
              onClick={() => setTrail([...trail, folder])}
            >
              {folder.name}
            </Button>
          ))}
        </div>
      )}
      {rootRefused && (
        <Typography.Text type="warning">
          {copy(
            "夸克网盘不能存到根目录，请进入一个子目录。",
            "Quark cannot save to the root. Open a folder."
          )}
        </Typography.Text>
      )}
    </ConfirmWrite>
  );
}
