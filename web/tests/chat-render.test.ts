import { createElement, type ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AdminLocaleProvider } from "../admin/shared/locale.tsx";
import { Markdown, replyText } from "../admin/pages/chat/Markdown.tsx";
import { Thread, quoteMessage } from "../admin/pages/chat/Thread.tsx";
import Formula from "../admin/pages/chat/render/Formula.tsx";
import Highlight from "../admin/pages/chat/render/Highlight.tsx";
import { loadHighlight } from "../admin/pages/chat/render/highlight.ts";

vi.mock("@douyinfe/semi-ui-19", () => ({
  LocaleProvider: ({ children }: { children: ReactNode }) => children,
  Button: "button",
}));
vi.mock("@douyinfe/semi-icons", () => ({
  IconEyeClosed: "span",
  IconRestore: "span",
  IconDownload: "span",
  IconRefresh: "span",
  IconPulse: "span",
  IconInbox: "span",
  IconHistory: "span",
  IconTerminal: "span",
  IconEdit: "span",
  IconQuote: "span",
  IconArrowDown: "span",
  IconCopy: "span",
  IconTick: "span",
}));

function render(children: ReactNode) {
  return renderToStaticMarkup(createElement(AdminLocaleProvider, { children }));
}

it("keeps markdown links explicit and images inert while preserving tables and library cards", () => {
  const html = render(
    createElement(Markdown, {
      text: [
        "![Image](https://example.test/image) [bad](javascript:alert) [private](https://u:p@example.test/)",
        "",
        "<img src=x onerror=alert(1)>",
        "",
        "| Name | Value |",
        "| --- | --- |",
        "| count | 7 |",
        "",
        "```thebe:library",
        JSON.stringify({
          provider: "emby",
          kind: "episode",
          item_id: "12",
          episode: { series: "Show", season: 1, number: 7 },
          token: "SECRET",
        }),
        "```",
        "```thebe:library",
        '{"token":"SECRET"',
      ].join("\n"),
    })
  );
  expect(html).toContain('href="https://example.test/image"');
  expect(html).not.toMatch(/<img|javascript:|u:p|SECRET/);
  expect(html).toContain("<td>count</td>");
  expect(html).toContain("S01E07");
  const card = JSON.stringify({
    provider: "emby",
    kind: "episode",
    item_id: "1",
    episode: { series: "Show", season: 1, number: 7 },
    token: "SECRET",
  });
  expect(replyText("Look\n```thebe:library\n" + card + "\n```\nHere")).toBe(
    "Look\nShow · S01E07 · Emby\nHere"
  );
  expect(replyText("Look\n```thebe:library\n" + card.slice(0, -1))).toBe(
    "Look"
  );
});

it("loads allowlisted syntax and escapes code and unknown languages", async () => {
  await loadHighlight("typescript");
  const code = 'const x: string = "<img src=x>";';
  const html = render(createElement(Highlight, { language: "ts", code }));
  expect(html).toContain('class="token keyword"');
  expect(html).not.toContain("<img");
  expect(
    render(createElement(Highlight, { language: "constructor", code }))
  ).not.toMatch(/<img|<span/);
});

it("renders TeX without fetching linked resources or trusting incomplete formulas", () => {
  const formula = (value: string) =>
    render(createElement(Formula, { value, display: true }));
  expect(formula("x^2")).toContain("katex-display");
  expect(formula("\\includegraphics{https://example.test/x}")).not.toMatch(
    /<img|src=/
  );
  expect(formula("\\frac{<img>")).toContain("&lt;img&gt;");
});

it("resolves lazy formula and code blocks through the message parser", async () => {
  const children = createElement(Markdown, {
    text: "Energy $x^2$\n\n$$\ny^2\n$$\n\n```js\nconst x = 2;\n```",
  });
  const stream = await renderToReadableStream(
    createElement(AdminLocaleProvider, { children })
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(html).toContain('class="katex-display"');
  expect(html).toContain('class="token keyword"');
  expect(html).toContain("x^2");
});

it("quotes every line and renders only the latest assistant suggestions with tool metadata", () => {
  expect(quoteMessage("Check\r\n/command")).toBe("> Check\n> /command\n\n");
  const reuse = vi.fn();
  const html = render(
    createElement(Thread, {
      messages: [
        {
          id: "1",
          role: "assistant",
          text: 'A\n```thebe:suggest\n["Older"]\n```',
        },
        { id: "2", role: "user", text: "Hi" },
        {
          id: "3",
          role: "assistant",
          text: 'B\n```thebe:suggest\n["Newer"]\n```',
          steps: [
            { id: "1", name: "inspect", status: "completed", durationMs: 215 },
          ],
        },
      ],
      name: "Thebe",
      stopped: false,
      stopping: false,
      preview: false,
      reuse,
    })
  );
  expect(html).toContain("Newer");
  expect(html).not.toContain("Older");
  expect(html).toContain("215 ms");
  expect(html).toContain("<details");
  expect(reuse).not.toHaveBeenCalled();
});
