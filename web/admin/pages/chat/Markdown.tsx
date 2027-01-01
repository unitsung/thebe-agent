import { createElement, lazy, memo, Suspense, type ReactNode } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-llm-math";
import { mathFromMarkdown } from "mdast-util-math";
import type { Nodes } from "mdast";
import { CopyButton } from "./CopyButton.tsx";
import { libraryLabel } from "./library-card.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import "./render/render.css";

const Highlight = lazy(() =>
  import("./render/Highlight.tsx").catch(() => ({
    default: memo(({ code }: { code: string; language: string }) => code),
  }))
);
const Formula = lazy(() =>
  import("./render/Formula.tsx").catch(() => ({
    default: memo(({ value }: { value: string; display: boolean }) => value),
  }))
);

function webLink(value: string) {
  if (!/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

function parse(text: string) {
  return fromMarkdown(text, {
    extensions: [gfm(), math({ singleDollarTextMath: true })],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
}

// Replace complete and partial library fences with only the same public labels
// shown in the conversation before copying or quoting an assistant reply.
export function replyText(text: string) {
  if (!text.includes("thebe:library")) return text;
  let result = "";
  let cursor = 0;
  function visit(node: Nodes) {
    if ("children" in node) node.children.forEach(visit);
    if (node.type !== "code" || node.lang !== "thebe:library") return;
    const item = libraryLabel(node.value);
    result += text.slice(cursor, node.position?.start.offset ?? cursor);
    if (item)
      result += [item.title, item.label, item.source]
        .filter(Boolean)
        .join(" · ");
    cursor = node.position?.end.offset ?? text.length;
  }
  try {
    visit(parse(text));
    return (result + text.slice(cursor)).trimEnd();
  } catch {
    return "";
  }
}

function LibraryCard({
  item,
}: {
  item: NonNullable<ReturnType<typeof libraryLabel>>;
}) {
  const { t } = useAdminLocale();
  return (
    <article className="chat-library">
      <header>
        <strong>{item.title}</strong>
        {item.label && <span>{item.label}</span>}
      </header>
      <div className="chat-muted">
        {item.source} · {t("Open this conversation in Thebe to play.")}
      </div>
    </article>
  );
}

// Adapted from ThebeWeb Next's Markdown renderer. Treat HTML as text and
// never fetch images or other external resources from a model response.
function render(node: Nodes, key: number): ReactNode {
  const children = "children" in node ? node.children.map(render) : null;
  switch (node.type) {
    case "root":
      return children;
    case "heading":
      return createElement("h" + Math.max(2, node.depth), { key }, children);
    case "paragraph":
      return <p key={key}>{children}</p>;
    case "text":
    case "html":
      return node.value;
    case "break":
      return <br key={key} />;
    case "thematicBreak":
      return <hr key={key} />;
    case "strong":
      return <strong key={key}>{children}</strong>;
    case "emphasis":
      return <em key={key}>{children}</em>;
    case "delete":
      return <del key={key}>{children}</del>;
    case "blockquote":
      return <blockquote key={key}>{children}</blockquote>;
    case "list":
      return node.ordered ? (
        <ol key={key} start={node.start ?? 1}>
          {children}
        </ol>
      ) : (
        <ul key={key}>{children}</ul>
      );
    case "listItem":
      return (
        <li key={key}>
          {typeof node.checked === "boolean" && (node.checked ? "☑ " : "☐ ")}
          {children}
        </li>
      );
    case "link":
    case "image": {
      const text = node.type === "image" ? node.alt || node.url : children;
      const href = webLink(node.url);
      if (!href) return <span key={key}>{text}</span>;
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer noopener">
          {text}
        </a>
      );
    }
    case "inlineCode":
      return <code key={key}>{node.value}</code>;
    case "inlineMath":
    case "math":
      return (
        <span
          key={key}
          className={node.type === "math" ? "chat-formula" : undefined}
        >
          <Suspense fallback={node.value}>
            <Formula value={node.value} display={node.type === "math"} />
          </Suspense>
        </span>
      );
    case "code":
      if (node.lang === "thebe:library") {
        const item = libraryLabel(node.value);
        return item ? <LibraryCard key={key} item={item} /> : null;
      }
      return (
        <div key={key} className="chat-code">
          <header>
            {node.lang || "text"}
            <CopyButton text={node.value} label="Copy snippet" />
          </header>
          <pre>
            <code>
              {node.lang && node.value.length <= 32768 ? (
                <Suspense fallback={node.value}>
                  <Highlight code={node.value} language={node.lang} />
                </Suspense>
              ) : (
                node.value
              )}
            </code>
          </pre>
        </div>
      );
    case "table":
      return (
        <div key={key} className="chat-table">
          <table>
            <thead>{children?.[0]}</thead>
            <tbody>{children?.slice(1)}</tbody>
          </table>
        </div>
      );
    case "tableRow": {
      const Cell = key === 0 ? "th" : "td";
      return (
        <tr key={key}>
          {children?.map((cell, i) => (
            <Cell key={i}>{cell}</Cell>
          ))}
        </tr>
      );
    }
    case "tableCell":
      return children;
    case "definition":
      return "[" + node.identifier + "]: " + node.url;
    case "imageReference":
      return node.alt;
    case "footnoteReference":
      return "[" + node.identifier + "]";
    default:
      return children;
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  let content: ReactNode;
  try {
    content = render(parse(text), 0);
  } catch {
    content = text;
  }
  return <div className="chat-markdown">{content}</div>;
});
