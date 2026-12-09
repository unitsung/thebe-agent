import type { Nodes, Parent, Root, RootContent, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-llm-math";

const text = (value: string): Text => ({ type: "text", value });

export function sanitizeUrl(raw: string): string | undefined {
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!trimmed) {
    return undefined;
  }
  let candidate = trimmed;
  if (trimmed.startsWith("//")) {
    candidate = `https:${trimmed}`;
  } else if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function toMdAst(
  input: string,
  { disableLink = false }: { disableLink?: boolean } = {}
): Root {
  const ast = fromMarkdown(input, {
    extensions: [
      { ...gfm(), disable: { null: ["codeIndented"] } },
      math({ singleDollarTextMath: true }),
    ],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
  const raw = (node: Nodes) =>
    input.slice(node.position?.start.offset, node.position?.end.offset);
  const simplify = (node: Nodes): Nodes[] => {
    if ("children" in node) {
      (node as Parent).children = node.children.flatMap(
        simplify
      ) as RootContent[];
    }
    switch (node.type) {
      case "link":
        return disableLink ? node.children : [node];
      case "delete": {
        const delimiter = raw(node).match(/^~+/)?.[0] ?? "";
        return [text(delimiter), ...node.children, text(delimiter)];
      }
      case "footnoteReference":
      case "imageReference":
      case "linkReference":
        return [text(raw(node))];
      case "footnoteDefinition":
      case "definition":
        return [{ type: "paragraph", children: [text(raw(node))] }];
      default:
        return [node];
    }
  };
  simplify(ast);
  return ast;
}
