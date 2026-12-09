import React from "react";
import {
  siAdguard,
  siNeteasecloudmusic,
  siPihole,
  siPortainer,
  siProxmox,
  siQbittorrent,
  siRadarr,
  siSearxng,
  siSonarr,
  siUbiquiti,
  type SimpleIcon,
} from "simple-icons";
import {
  IconActivity,
  IconBoxes,
  IconCalendarClock,
  IconClapperboard,
  IconCloud,
  IconDatabase,
  IconDownload,
  IconFilm,
  IconGlobe,
  IconMusic,
  IconPackage,
  IconSearch,
  IconServer,
  IconTerminal,
  IconWrench,
} from "../semi/index.ts";

type Glyph = typeof IconGlobe;

interface ServiceIconSpec {
  brand?: SimpleIcon;
  glyph?: Glyph;
  rgb?: string;
}

/**
 * Simple Icons brand marks where one exists; a themed Lucide glyph otherwise.
 * Both render on the same solid tile so the integrations grid stays one visual
 * family.
 */
const SERVICE_ICONS: Record<string, ServiceIconSpec> = {
  qbittorrent: { brand: siQbittorrent },
  aria2: { glyph: IconDownload, rgb: "37 99 235" },
  prowlarr: { glyph: IconSearch, rgb: "234 88 12" },
  cloudsaver: { glyph: IconCloud, rgb: "2 132 199" },
  webSearch: { brand: siSearxng },
  sqmusic: { glyph: IconMusic, rgb: "219 39 119" },
  netease: { brand: siNeteasecloudmusic },
  autobangumi: { glyph: IconCalendarClock, rgb: "124 58 237" },
  qmediasync: { glyph: IconClapperboard, rgb: "147 51 234" },
  quarkAutoSave: { glyph: IconCloud, rgb: "8 145 178" },
  radarr: { brand: siRadarr },
  sonarr: { brand: siSonarr },
  seerr: { glyph: IconFilm, rgb: "217 70 239" },
  proxmox: { brand: siProxmox },
  portainer: { brand: siPortainer },
  beszel: { glyph: IconActivity, rgb: "5 150 105" },
  unifi: { brand: siUbiquiti },
  pihole: { brand: siPihole },
  adguard: { brand: siAdguard },
};

const CUSTOM_PALETTE = [
  "37 99 235",
  "13 148 136",
  "124 58 237",
  "219 39 119",
  "234 88 12",
  "8 145 178",
  "5 150 105",
  "147 51 234",
  "217 119 6",
  "2 132 199",
] as const;

const CUSTOM_GLYPHS: Glyph[] = [
  IconBoxes,
  IconPackage,
  IconServer,
  IconDatabase,
  IconWrench,
  IconGlobe,
  IconCloud,
  IconTerminal,
];

function hashId(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

/** Custom OpenAPI services get a stable icon derived from their id. */
export function customServiceSpec(
  id: string
): Required<Pick<ServiceIconSpec, "glyph" | "rgb">> {
  const hash = hashId(id);
  return {
    glyph: CUSTOM_GLYPHS[hash % CUSTOM_GLYPHS.length]!,
    rgb: CUSTOM_PALETTE[hash % CUSTOM_PALETTE.length]!,
  };
}

function readableOn(hex: string): string {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.5 ? "#1b2233" : "#ffffff";
}

export function ServiceIcon({
  id,
  size = 42,
  className,
}: {
  id: string;
  size?: number;
  className?: string;
}): React.JSX.Element {
  const spec = SERVICE_ICONS[id];
  const custom = spec ? null : customServiceSpec(id);
  const brand = spec?.brand;
  const Glyph = spec?.glyph ?? custom?.glyph ?? IconGlobe;
  const rgb = spec?.rgb ?? custom?.rgb ?? "71 85 105";
  const brandHex = brand ? `#${brand.hex}` : null;
  const foreground = brandHex ? readableOn(brandHex) : "#ffffff";

  return (
    <span
      className={`st-service-icon${className ? ` ${className}` : ""}`}
      style={
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          fontSize: Math.round(size * 0.48),
          background: brandHex ?? `rgb(${rgb})`,
          color: foreground,
        } as React.CSSProperties
      }
      aria-hidden="true"
    >
      {brand ? (
        <svg viewBox="0 0 24 24" fill="currentColor" width="1em" height="1em">
          <path d={brand.path} />
        </svg>
      ) : (
        <Glyph size="inherit" strokeWidth={2} />
      )}
    </span>
  );
}
