/**
 * Core's `tool_search`: Pi's search with a relevance floor.
 *
 * Pi ranks deferred tools with BM25 and loads every tool with a positive score, so a query for
 * something no tool does ("analyze image", "relaxing sleep sounds") still loads whatever shares a
 * word, and the model then calls it. This keeps Pi's ranking idea and its loading mechanism, but a
 * tool must match at least half of the query's terms, and be near the best match, to load at all.
 * With nothing left the answer says so, which lets the model answer in words.
 * Pi itself is untouched: this replaces only the extension Core registers.
 */

import {
  isMcpInputSchemaDeclarable,
  mcpNamespace,
} from "@earendil-works/pi-mcp";
import type { RuntimeMcpServer } from "../../../agent/runtime/interface.ts";
import { disabledMcpTool } from "./mcp-extension.ts";

const DEFAULT_LIMIT = 8;
/** A tool must score at least this share of the best match. */
const RELATIVE_FLOOR = 0.4;
const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "with",
  "any",
  "all",
  "my",
  "me",
  "i",
  "do",
  "does",
  "can",
  "you",
]);

function stem(term: string): string {
  if (term.length > 4 && term.endsWith("ies")) return `${term.slice(0, -3)}y`;
  if (term.length > 4 && /(ches|shes|sses|xes|zes)$/.test(term))
    return term.slice(0, -2);
  if (term.length > 3 && term.endsWith("s") && !term.endsWith("ss"))
    return term.slice(0, -1);
  return term;
}

export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 0 && !STOP_WORDS.has(term))
    .map(stem);
}

export type SearchableTool = {
  name: string;
  description: string;
  namespace?: { name: string; description?: string };
};
export type ToolMatch = { name: string; score: number; matched: number };

// Search terms only. No alias can activate or execute a tool outside the filtered inventory.
function discoveryAliases(query: string): string {
  const aliases: [RegExp, string][] = [
    [/下载|下載/, "download"],
    [/容器/, "container"],
    [/照片|相册|相簿/, "immich"],
    [/文件|檔案/, "files"],
    [/磁盘|空间|空間/, "storage"],
    [/歌词|歌詞|音乐|音樂/, "music"],
    [/字幕/, "subtitle"],
    [/巡影/, "mediary"],
    [/工单|工單/, "ticket"],
    [/搜索|搜尋/, "search"],
    [/列表|列出/, "list"],
    [/状态|狀態/, "status"],
    [/日志|日誌/, "logs"],
  ];
  return aliases
    .filter(([pattern]) => pattern.test(query))
    .map(([, keyword]) => keyword)
    .join(" ");
}

/** BM25 over name, description and namespace, then the floor. Parameter text is left out on purpose. */
export function rankTools(
  query: string,
  tools: readonly SearchableTool[],
  limit: number
): ToolMatch[] {
  const exact = tools.find((tool) => tool.name === query.trim());
  if (exact && limit > 0) return [{ name: exact.name, score: 1, matched: 1 }];
  const queryTerms = [
    ...new Set(tokenize(query + " " + discoveryAliases(query))),
  ];
  if (queryTerms.length === 0 || tools.length === 0 || limit <= 0) return [];
  const counts = tools.map((tool) => {
    const map = new Map<string, number>();
    const text = [
      tool.name,
      tool.name.replaceAll("_", " "),
      tool.description,
      tool.namespace?.name ?? "",
      tool.namespace?.description ?? "",
    ].join(" ");
    for (const term of tokenize(text)) map.set(term, (map.get(term) ?? 0) + 1);
    return map;
  });
  const lengths = counts.map((map) =>
    [...map.values()].reduce((sum, n) => sum + n, 0)
  );
  const average = lengths.reduce((sum, n) => sum + n, 0) / tools.length || 1;
  const idf = new Map(
    queryTerms.map((term) => {
      const frequency = counts.filter((map) => map.has(term)).length;
      return [
        term,
        Math.log(1 + (tools.length - frequency + 0.5) / (frequency + 0.5)),
      ] as const;
    })
  );
  const k1 = 1.2;
  const b = 0.75;
  const scored: ToolMatch[] = [];
  tools.forEach((tool, index) => {
    let score = 0;
    let matched = 0;
    for (const term of queryTerms) {
      const count = counts[index]!.get(term);
      if (!count) continue;
      matched += 1;
      const norm = k1 * (1 - b + (b * lengths[index]!) / average);
      score += (idf.get(term) ?? 0) * ((count * (k1 + 1)) / (count + norm));
    }
    if (score > 0) scored.push({ name: tool.name, score, matched });
  });
  scored.sort((a, b) => b.score - a.score);
  // Modifiers such as "recently added" match no tool, so a third of the terms is enough; a lone shared
  // word in a long query ("image" in "analyze image describe picture") is not.
  const needed = Math.max(1, Math.ceil(queryTerms.length / 3));
  const best = scored[0]?.score ?? 0;
  return scored
    .filter((m) => m.matched >= needed && m.score >= best * RELATIVE_FLOOR)
    .slice(0, limit);
}

type ToolsApi = {
  getActiveTools(): string[];
  getAllTools(): Array<
    SearchableTool & { exposure?: string; parameters?: unknown }
  >;
  setActiveTools(names: string[]): void;
};

function discoveryTools(api: ToolsApi) {
  const previous = api.getActiveTools();
  const active = new Set(previous);
  const tools = api.getAllTools().filter((tool) => {
    if (tool.exposure !== "codemode" && tool.exposure !== "deferred")
      return false;
    if (isMcpInputSchemaDeclarable(tool.parameters)) return true;
    active.delete(tool.name);
    return false;
  });
  return { previous, active, tools };
}

function searchAndLoad(api: ToolsApi, query: string, limit: number) {
  const { previous, active, tools } = discoveryTools(api);
  const candidates = tools.filter((tool) => !active.has(tool.name));
  const matches = rankTools(query, candidates, limit);
  if (matches.length > 0 || previous.length !== active.size)
    api.setActiveTools([...active, ...matches.map((m) => m.name)]);
  return matches.map((m) => ({
    name: m.name,
    description: candidates.find((t) => t.name === m.name)?.description ?? "",
  }));
}

function inspectService(
  api: ToolsApi,
  servers: readonly RuntimeMcpServer[],
  service: string,
  limit: number
) {
  const prefixes = servers
    .filter(
      (s) =>
        s.enabled && s.exposure !== "hidden" && s.name.toLowerCase() === service
    )
    .map((s) => mcpNamespace(s.name) + "__");
  const active = new Set(api.getActiveTools());
  const names = api
    .getAllTools()
    .filter((tool) => {
      if (tool.exposure === "hidden" || tool.exposure === "model-only")
        return false;
      if (tool.name.startsWith("mcp__")) {
        if (
          !prefixes.some((prefix) => tool.name.startsWith(prefix)) ||
          disabledMcpTool(servers, tool.name)
        )
          return false;
      } else if (!tool.name.toLowerCase().startsWith(service + "_"))
        return false;
      if (tool.exposure === "deferred" || tool.exposure === "codemode")
        return isMcpInputSchemaDeclarable(tool.parameters);
      return active.has(tool.name);
    })
    .map((tool) => tool.name);
  const status = names.length
    ? "tools_visible"
    : prefixes.length
      ? "configured_no_visible_tools"
      : "no_visible_match";
  const result = {
    service,
    status,
    count: names.length,
    tools: names.slice(0, limit),
    health: "unchecked",
  };
  const next = names.length
    ? "Use a relevant read for live status only if requested. A tool listing does not establish health."
    : prefixes.length
      ? "Check access or reload tool discovery before suggesting another installation."
      : "No matching service tools here. Installation and aliases are unknown. Offer an existing connection or guided installation. Do not check paired App settings.";
  return {
    content: [{ type: "text", text: JSON.stringify(result) + "\n" + next }],
    details: { ...result, loaded: [] },
  };
}

const SERVICE_LOOKUP =
  "For a service connection check use query service:<name> (e.g. service:cue). This lists active and discoverable tools by exact service name without loading or calling them.";

const DESCRIPTION = `# Tool discovery

Searches deferred tools and makes the best matches available from your next call. Use short English keywords for what the task needs. A miss covers only deferred tools for that query. Consider active tools, Pi Code Mode, or a different relevant capability. Avoid repeating the same search.

Some tools, such as those of MCP servers, are not provided upfront; use this tool (\`tool_search\`) to find the ones the task needs. Chat, advice, writing, translation and questions you can answer yourself need no tool.`;

/** The Pi extension factory: registers `tool_search` in place of Pi's own. */
export function createRelevantToolSearchExtension(
  turnHints?: (prompt: string) => readonly string[],
  recallMethods?: (prompt: string) => string,
  servers: () => readonly RuntimeMcpServer[] = () => []
) {
  return (
    pi: ToolsApi & {
      registerTool(definition: unknown): unknown;
      on(
        event: "before_agent_start",
        handler: (event: {
          prompt: string;
          systemPrompt: string;
          messageType?: string;
        }) => { systemPrompt: string } | undefined
      ): void;
    }
  ) => {
    const defaultLimit = turnHints ? 2 : DEFAULT_LIMIT;
    if (turnHints) {
      pi.on("before_agent_start", ({ prompt, systemPrompt, messageType }) => {
        // Retain direct tools and extension-owned controls. Clear the last request's
        // discoveries once per user prompt, never between model calls in a tool loop.
        const { previous, active, tools } = discoveryTools(pi);
        const hints = new Set(turnHints(prompt));
        for (const tool of tools) {
          if (tool.exposure !== "deferred") continue;
          if (hints.has(tool.name)) active.add(tool.name);
          else active.delete(tool.name);
        }
        if (
          active.size !== previous.length ||
          previous.some((name) => !active.has(name))
        ) {
          pi.setActiveTools([...active]);
        }
        const context =
          messageType !== "custom" && prompt && recallMethods?.(prompt);
        return context
          ? { systemPrompt: systemPrompt + "\n\n" + context }
          : undefined;
      });
    }
    pi.registerTool({
      name: "tool_search",
      label: "tool_search",
      description:
        SERVICE_LOOKUP +
        " " +
        (turnHints
          ? "Load a missing tool by exact name or short English keywords for this request. Call it after search. Do not search for tools already listed."
          : DESCRIPTION),
      promptSnippet:
        "Search for tools that are not loaded yet and load the matches",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Short English tool keywords, or service:<name> to check a service in this session.",
          },
          limit: {
            type: "number",
            description: `Maximum number of tools to return. Defaults to ${defaultLimit}.`,
          },
        },
        required: ["query"],
      },
      exposure: "model-only",
      reachesTools: () => "all",
      defaultActive: false,
      async execute(
        _id: string,
        { query, limit }: { query: string; limit?: number }
      ) {
        if (typeof query !== "string" || query.trim() === "")
          throw new Error("query must not be empty");
        const max = limit ?? defaultLimit;
        if (!Number.isInteger(max) || max <= 0)
          throw new Error("limit must be a positive integer");
        const normalized = query.trim().toLowerCase();
        if (normalized.startsWith("service:")) {
          const service = normalized.slice(8).trim();
          if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(service))
            throw new Error("Use service:<name> with one exact service name");
          return inspectService(
            pi,
            servers(),
            service,
            Math.min(limit ?? DEFAULT_LIMIT, 32)
          );
        }
        const loaded = searchAndLoad(pi, query, max);
        return {
          content: [
            {
              type: "text",
              text:
                loaded.length === 0
                  ? "No additional matching tool. If no authorized route exists, offer to connect the service or guide installation. Use web research for public instructions only, never to infer private status. Paired App settings are for explicit App requests."
                  : `Loaded ${loaded.length} tool${loaded.length === 1 ? "" : "s"}. They are available from your next call:\n${loaded
                      .map(
                        (t) =>
                          `- ${t.name}: ${t.description.trim().split(/\r?\n/)[0]?.slice(0, 180)}`
                      )
                      .join("\n")}`,
            },
          ],
          details: { loaded: loaded.map((t) => t.name) },
        };
      },
    });
  };
}
