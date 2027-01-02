import { useEffect, useState } from "react";
import { SideSheet, Tag, Typography } from "@douyinfe/semi-ui-19";
import {
  IconApps,
  IconBox,
  IconCode,
  IconGithubLogo,
  IconGlobe,
  IconImage,
  IconMoon,
  IconMusic,
  IconPuzzle,
  IconSearch,
  IconServer,
  IconUserGroup,
  IconVideo,
  IconDownload,
  IconCloud,
  IconPulse,
  IconWifi,
  IconTickCircle,
  IconFlag,
  IconArticle,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { pathName } from "../../shared/types.ts";
import {
  brandImage,
  iconSource,
  useSourceIcon,
} from "../../shared/brand-icons.tsx";
import "../../shared/entity.css";

export type ExtensionInfo = {
  label: string;
  description?: string;
  state?: string;
  source?: string;
  skill?: string;
  note?: string;
  tags?: string[];
};

// A stable colour per name, so neighbouring cards are easy to tell apart.
const tone = (name: string) =>
  [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % 6;

// First match wins: what the name says it does picks the picture.
const ICONS: [RegExp, typeof IconPuzzle][] = [
  [/image|photo/, IconImage],
  [/navidrome|music|netease/, IconMusic],
  [/mediary|radarr|sonarr|seerr|media|library/, IconVideo],
  [/qbittorrent|aria2|download/, IconDownload],
  [/cloud|quark|webdav|openlist/, IconCloud],
  [/prowlarr|search/, IconSearch],
  [/diagnos|beszel|monitor/, IconPulse],
  [/network|unifi|adguard|pihole/, IconWifi],
  [/ticket/, IconTickCircle],
  [/goal/, IconFlag],
  [/(^|[-_ ])log|report/, IconArticle],
  [/subagent|expert/, IconUserGroup],
  [/web/, IconGlobe],
  [/mcp|container|portainer|proxmox/, IconServer],
  [/sleep/, IconMoon],
  [/code/, IconCode],
  [/box/, IconBox],
  [/^pi-/, IconApps],
];

/**
 * A bundled brand (`brand`), else the publisher's avatar (`source`), else a
 * symbol picked from the name.
 */
export function ExtensionIcon({
  name,
  brand,
  source,
}: {
  name: string;
  brand?: string;
  source?: string;
}) {
  const bundled = brandImage(brand ?? "") ?? undefined;
  const avatar = useSourceIcon(bundled ? undefined : iconSource(source));
  const image = bundled ?? avatar;
  if (image) {
    return (
      <span className="extension-icon brand" aria-hidden="true">
        <img src={image} alt="" />
      </span>
    );
  }
  const text = name.toLowerCase();
  const Icon = ICONS.find(([word]) => word.test(text))?.[1] ?? IconPuzzle;
  return (
    <span className="extension-icon" data-tone={tone(name)} aria-hidden="true">
      <Icon size="large" />
    </span>
  );
}

export function ExtensionDetails({
  item,
  api,
  close,
}: {
  item: ExtensionInfo;
  api: AdminApi;
  close: () => void;
}) {
  const { t } = useAdminLocale();
  const [text, setText] = useState("");
  const [source, setSource] = useState(item.source);
  const [version, setVersion] = useState("");
  const npm = item.source?.match(
    /^npm:((?:@[\w.-]+\/)?[\w.-]+)(?:@[^/]+)?$/
  )?.[1];
  const [pending, setPending] = useState(!!(npm || item.skill));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (!npm && !item.skill) return;
    const path = item.skill
      ? "/v1/skills/" + pathName(item.skill) + "/content"
      : "/v1/plugins/repo-meta?npm=" + pathName(npm!);
    void api(path)
      .then((data) => {
        if (!active) return;
        if (item.skill) {
          const content = String(data.content ?? "");
          setText(content);
          const raw =
            /^---\r?\nthebe-source: https:\/\/raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+)\/(\S+)/.exec(
              content
            );
          setSource(
            typeof data.sourceUrl === "string"
              ? data.sourceUrl
              : raw
                ? "https://github.com/" + raw[1] + "/blob/" + raw[2]
                : undefined
          );
        } else {
          if (
            typeof data.repo === "string" &&
            /^[\w.-]+\/[\w.-]+$/.test(data.repo)
          )
            setSource("https://github.com/" + data.repo);
          if (typeof data.version === "string") setVersion(data.version);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [api, npm, item.skill]);
  const github =
    typeof source === "string" &&
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/[^\s?#]*)?$/.test(source) &&
    !source.includes("..")
      ? source
      : undefined;
  return (
    <SideSheet
      title={t("Details")}
      width="min(620px,100vw)"
      visible
      onCancel={close}
    >
      <div className="extension-details">
        <div className="row-actions">
          <ExtensionIcon name={item.label} source={item.source} />
          <Typography.Title heading={5}>{item.label}</Typography.Title>
          {item.state && <Tag>{t(item.state)}</Tag>}
        </div>
        <p>{item.description}</p>
        {item.note && <p>{item.note}</p>}
        <div className="row-actions">
          {item.tags?.map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </div>
        {pending && <p role="status">{t("Loading…")}</p>}
        {failed && <p role="alert">{t("Could not load details.")}</p>}
        {github ? (
          <p>
            <Typography.Text
              link={{
                href: github,
                rel: "noopener noreferrer",
                target: "_blank",
              }}
            >
              <IconGithubLogo /> {github.slice(19)}
            </Typography.Text>
          </p>
        ) : (
          !pending && <p>{t("No GitHub source recorded.")}</p>
        )}
        {npm && (
          <Typography.Text
            link={{
              href: "https://www.npmjs.com/package/" + npm,
              rel: "noopener noreferrer",
              target: "_blank",
            }}
          >
            npm · {npm} {version}
          </Typography.Text>
        )}
        {text && <pre>{text}</pre>}
      </div>
    </SideSheet>
  );
}
