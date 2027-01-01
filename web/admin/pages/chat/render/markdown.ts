import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-llm-math";
import { mathFromMarkdown } from "mdast-util-math";
import type { Nodes } from "mdast";
import { libraryLabel } from "../library-card.ts";

export function parse(text: string) {
  return fromMarkdown(text, {
    extensions: [gfm(), math({ singleDollarTextMath: true })],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
}

// Copy and quote only the public library labels. Exports also omit the
// destinations of links and images, including reference definitions.
export function replyText(text: string, mode: "copy" | "export" = "copy") {
  if (mode === "copy" && !text.includes("thebe:library")) return text;
  let result = "";
  let cursor = 0;
  function replace(node: Nodes, value: string) {
    result += text.slice(cursor, node.position?.start.offset ?? cursor) + value;
    cursor = node.position?.end.offset ?? text.length;
  }
  function visit(node: Nodes) {
    if (node.type === "code" && node.lang === "thebe:library") {
      const item = libraryLabel(node.value);
      replace(
        node,
        item
          ? [item.title, item.label, item.source].filter(Boolean).join(" · ")
          : ""
      );
      return;
    }
    if (mode === "export") {
      if (node.type === "link" || node.type === "linkReference") {
        const label = node.children
          .flatMap((child) =>
            "value" in child && child.type !== "html" ? [child.value] : []
          )
          .join("");
        replace(node, label === ("url" in node && node.url) ? "[link]" : label);
        return;
      }
      if (node.type === "image" || node.type === "imageReference") {
        replace(node, node.alt ?? "");
        return;
      }
      if (node.type === "definition" || node.type === "html") {
        replace(node, "");
        return;
      }
    }
    if ("children" in node) node.children.forEach(visit);
  }
  try {
    visit(parse(text));
    return (result + text.slice(cursor)).trimEnd();
  } catch {
    if (mode === "export") throw new Error("Unavailable");
    return "";
  }
}
