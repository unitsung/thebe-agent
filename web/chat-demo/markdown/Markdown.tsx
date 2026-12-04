import { memo, useMemo } from "react";
import { useScrollToBottom } from "../messages/scrollContext.ts";
import { MarkdownAstRenderer } from "./MarkdownAstRenderer.tsx";
import { toMdAst } from "./parse.ts";
import { useThrottleMarkdownRender } from "./useThrottleMarkdownRender.ts";
import "./markdown.css";
import "./highlight.css";

export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink = false,
}: {
  content: string;
  loading: boolean;
  cacheKey: string;
  className?: string;
  disableLink?: boolean;
}) {
  const scrollToBottom = useScrollToBottom();
  const throttledMarkdown = useThrottleMarkdownRender(content, loading);
  const ast = useMemo(
    () =>
      throttledMarkdown ? toMdAst(throttledMarkdown, { disableLink }) : null,
    [throttledMarkdown, disableLink]
  );
  return ast ? (
    <MarkdownAstRenderer
      key={cacheKey}
      className={className}
      ast={ast}
      onUpdate={scrollToBottom}
    />
  ) : null;
});
