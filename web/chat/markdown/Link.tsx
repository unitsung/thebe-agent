import type { Image, Link as LinkNode } from "mdast";
import { memo, useState, type ReactNode } from "react";
import { MediaLightbox } from "../components/MediaLightbox.tsx";
import { sanitizeUrl } from "./parse.ts";

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)(\?.*)?$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov)(\?.*)?$/i;

export const Link = memo(function Link({
  node,
  children,
}: {
  node: LinkNode;
  children: ReactNode;
}) {
  if (node.url.startsWith("#") || node.url.startsWith("mailto:")) {
    return children;
  }

  const href = sanitizeUrl(node.url);
  if (!href) {
    return <span>{children}</span>;
  }

  if (AUDIO_EXT_RE.test(href)) {
    return (
      <span className="ds-md-media-wrap">
        <audio controls preload="metadata" src={href} />
        <a
          href={href}
          title={node.title || undefined}
          target="_blank"
          rel="noreferrer"
        >
          {children}
        </a>
      </span>
    );
  }

  if (VIDEO_EXT_RE.test(href)) {
    return (
      <span className="ds-md-media-wrap">
        <video controls preload="metadata" src={href} />
        <a
          href={href}
          title={node.title || undefined}
          target="_blank"
          rel="noreferrer"
        >
          {children}
        </a>
      </span>
    );
  }

  return (
    <a
      href={href}
      title={node.title || undefined}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  );
});

export function ImageAsLink({ node }: { node: Image }) {
  const url = sanitizeUrl(node.url);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!url) {
    return <span>{node.alt || node.url}</span>;
  }

  if (failed) {
    return (
      <a href={url} title={node.title ?? ""} target="_blank" rel="noreferrer">
        {node.alt || url}
      </a>
    );
  }

  return (
    <>
      <span className="ds-md-image-card">
        <button
          type="button"
          className="ds-md-image-btn"
          onClick={() => setLightboxOpen(true)}
        >
          <img
            src={url}
            alt={node.alt || ""}
            title={node.title || undefined}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        </button>
        {node.alt ? (
          <span className="ds-md-image-caption">{node.alt}</span>
        ) : null}
      </span>
      <MediaLightbox
        src={lightboxOpen ? url : null}
        alt={node.alt || undefined}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
}
