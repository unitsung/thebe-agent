/**
 * Real artwork for the things listed in the console. Well-known services use
 * bundled icons (homarr-labs/dashboard-icons, Apache-2.0, plus each project's
 * own favicon); packages and skills use their publisher's avatar, which Core
 * fetches because the page only loads same-origin images.
 */
import { createContext, useContext, useEffect, useState } from "react";
import adguard from "./brands/adguard.svg";
import aria2 from "./brands/aria2.png";
import autobangumi from "./brands/autobangumi.svg";
import beszel from "./brands/beszel.svg";
import cloudsaver from "./brands/cloudsaver.png";
import github from "./brands/github.svg";
import mcp from "./brands/mcp.png";
import mediary from "./brands/mediary.svg";
import netease from "./brands/netease.ico";
import openlist from "./brands/openlist.svg";
import pihole from "./brands/pihole.svg";
import portainer from "./brands/portainer.svg";
import prowlarr from "./brands/prowlarr.svg";
import proxmox from "./brands/proxmox.svg";
import qbittorrent from "./brands/qbittorrent.svg";
import qmediasync from "./brands/qmediasync.ico";
import quarkAutoSave from "./brands/quarkAutoSave.ico";
import radarr from "./brands/radarr.svg";
import seerr from "./brands/seerr.svg";
import sonarr from "./brands/sonarr.svg";
import unifi from "./brands/unifi.svg";
import webdav from "./brands/webdav.png";

const BRANDS: Record<string, string> = {
  adguard,
  aria2,
  autobangumi,
  beszel,
  cloudsaver,
  github,
  mcp,
  mediary,
  netease,
  openlist,
  pihole,
  portainer,
  prowlarr,
  proxmox,
  qbittorrent,
  qmediasync,
  quarkAutoSave,
  radarr,
  seerr,
  sonarr,
  unifi,
  webdav,
};

export const brandImage = (id: string): string | undefined =>
  Object.hasOwn(BRANDS, id) ? BRANDS[id] : undefined;

/** The brand a free-form name mentions, such as an MCP server called "radarr-tools". */
export const brandInName = (name: string): string | undefined =>
  Object.keys(BRANDS).find(
    (id) =>
      id !== "mcp" && new RegExp(`(^|[^a-z])${id}([^a-z]|$)`, "i").test(name)
  );

/** `npm:<package>` or `github:<owner>` from the ways a source is written down. */
export function iconSource(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const npm = /^npm:((?:@[\w.-]+\/)?[\w.-]+)/.exec(value)?.[1];
  if (npm) return "npm:" + npm;
  const owner =
    /^github:([A-Za-z0-9-]+)$/.exec(value)?.[1] ??
    /^https:\/\/(?:github\.com|raw\.githubusercontent\.com)\/([A-Za-z0-9-]+)\//.exec(
      value
    )?.[1] ??
    /^([A-Za-z0-9-]+)\/[\w.-]+$/.exec(value)?.[1];
  return owner ? "github:" + owner : undefined;
}

export const IconLoader = createContext<
  ((path: string) => Promise<Blob>) | undefined
>(undefined);

const loaded = new Map<string, Promise<string | undefined>>();

export function useSourceIcon(source: string | undefined) {
  const load = useContext(IconLoader);
  const [url, set] = useState<string>();
  useEffect(() => {
    set(undefined);
    if (!source || !load) return;
    let live = true;
    let pending = loaded.get(source);
    if (!pending) {
      pending = load("/v1/icons?source=" + encodeURIComponent(source)).then(
        (blob) => URL.createObjectURL(blob),
        () => undefined
      );
      loaded.set(source, pending);
    }
    void pending.then((value) => {
      if (live) set(value);
    });
    return () => {
      live = false;
    };
  }, [load, source]);
  return url;
}
