import { memo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

export default memo(function Formula({
  value,
  display,
}: {
  value: string;
  display: boolean;
}) {
  try {
    const html = katex.renderToString(value, {
      displayMode: display,
      trust: false,
      maxSize: 20,
      maxExpand: 500,
      throwOnError: true,
      strict: "ignore",
    });
    return <span dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    // Incomplete streamed TeX and malformed expressions remain escaped text.
    return value;
  }
});
