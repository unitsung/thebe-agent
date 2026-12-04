import type { Image, Link as LinkNode } from "mdast";
import { memo, type ReactNode } from "react";
import { sanitizeUrl } from "./parse.ts";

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
  if (!url) {
    return <span>{node.alt || node.url}</span>;
  }
  return (
    <a href={url} title={node.title ?? ""} target="_blank" rel="noreferrer">
      {url}
    </a>
  );
}
