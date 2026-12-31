import { createElement, memo, type ReactNode } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { Nodes } from "mdast";
import { CopyButton } from "./CopyButton.tsx";
import { libraryLabel } from "./library-card.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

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
      if (!/^https?:\/\//i.test(node.url)) return <span key={key}>{text}</span>;
      return (
        <a key={key} href={node.url} target="_blank" rel="noreferrer">
          {text}
        </a>
      );
    }
    case "inlineCode":
      return <code key={key}>{node.value}</code>;
    case "code":
      if (node.lang === "thebe:library") {
        const item = libraryLabel(node.value);
        if (item) return <LibraryCard key={key} item={item} />;
      }
      return (
        <div key={key} className="chat-code">
          <header>
            {node.lang || "text"}
            <CopyButton text={node.value} label="Copy snippet" />
          </header>
          <pre>
            <code>{node.value}</code>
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
    content = render(
      fromMarkdown(text, {
        extensions: [gfm()],
        mdastExtensions: [gfmFromMarkdown()],
      }),
      0
    );
  } catch {
    content = text;
  }
  return <div className="chat-markdown">{content}</div>;
});
