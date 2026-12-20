export type BuiltinPluginId = "nas-codemode";

export type BuiltinPluginCatalogItem = {
  id: BuiltinPluginId;
  name: string;
  description: string;
  category: "creation" | "runtime" | "ops" | "media" | "office";
  tools: string[];
  defaultEnabled: boolean;
  requiresRestart?: boolean;
  note?: string;
};

export type BuiltinPluginState = BuiltinPluginCatalogItem & {
  enabled: boolean;
};

export type RecommendedSkillPack = {
  id: string;
  name: string;
  source: string;
  path?: string;
  category: "office" | "ops" | "media" | "research";
  description: string;
  url: string;
};

export type CommunityPluginSuggestion = {
  source: string;
  name: string;
  description: string;
  category: string;
  runtime: "pi";
  tags: string[];
};

export type InstalledCommunityPlugin = {
  source: string;
  scope: "user" | "project";
  filtered?: boolean;
  installedPath?: string;
};

export type PluginsOverview = {
  builtin: BuiltinPluginState[];
  codemodeMode: "on" | "only";
  recommendedSkills: RecommendedSkillPack[];
  community: {
    supported: boolean;
    engine: "pi";
    reason?: string;
    installed: InstalledCommunityPlugin[];
    suggestions: CommunityPluginSuggestion[];
  };
};

export const BUILTIN_PLUGIN_CATALOG: readonly BuiltinPluginCatalogItem[] = [
  {
    id: "nas-codemode",
    name: "Pi Code Mode (NAS 沙盒代码编排)",
    description:
      "在 Pi 运行时启用 codemode 工具，让助手在沙盒中用一段 JS/TS 代码批量组合调用 MCP、媒体库与容器工具，支持调用非对话决策/生图模型。",
    category: "runtime",
    tools: ["codemode"],
    defaultEnabled: true,
    note: "仅 Pi 1.8+ 运行时支持（可选 on 协同模式或 only 纯代码编排模式）；新开会话生效。",
  },
];

export const RECOMMENDED_SKILL_PACKS: readonly RecommendedSkillPack[] = [
  {
    id: "octop-office-documents",
    name: "office-documents",
    source: "TencentCloud/Octop",
    path: "src/octop/infra/agents/builtin_skills/office-documents/SKILL.md",
    category: "office",
    description:
      "Octop 官方 Office 文档技能：通过 python-docx / openpyxl / python-pptx 与 LibreOffice + Poppler 生成、编辑并逐页视觉校验 Word / Excel / PPT。",
    url: "https://github.com/TencentCloud/Octop/tree/main/src/octop/infra/agents/builtin_skills/office-documents",
  },
  {
    id: "anthropic-pptx",
    name: "pptx",
    source: "anthropics/skills",
    category: "office",
    description:
      "Anthropic 官方 PowerPoint 技能：创建、解析、修改并视觉检查专业 .pptx 演示文稿与幻灯片母版（skills.sh 274k+ 安装）。",
    url: "https://skills.sh/anthropics/skills/pptx",
  },
  {
    id: "anthropic-docx",
    name: "docx",
    source: "anthropics/skills",
    category: "office",
    description:
      "Anthropic 官方 Word 技能：生成与编辑规范排版的 .docx 文档、表格、修订批注与页眉页脚。",
    url: "https://skills.sh/anthropics/skills/docx",
  },
  {
    id: "anthropic-xlsx",
    name: "xlsx",
    source: "anthropics/skills",
    category: "office",
    description:
      "Anthropic 官方 Excel 技能：生成带公式、图表、样式和透视表的 .xlsx 工作簿，并进行数值校验。",
    url: "https://skills.sh/anthropics/skills/xlsx",
  },
  {
    id: "anthropic-pdf",
    name: "pdf",
    source: "anthropics/skills",
    category: "office",
    description:
      "Anthropic 官方 PDF 技能：提取文本与表格、合并/拆分 PDF 页面及生成可打印文档。",
    url: "https://skills.sh/anthropics/skills/pdf",
  },
];

export const CURATED_COMMUNITY_PLUGINS: readonly CommunityPluginSuggestion[] = [
  {
    source: "npm:pi-web-access",
    name: "pi-web-access",
    description:
      "Web search, URL fetching, GitHub repo cloning, PDF extraction, and video analysis for Pi coding agent.",
    category: "research",
    runtime: "pi",
    tags: ["npm", "Web", "PDF"],
  },
  {
    source: "npm:pi-subagents",
    name: "pi-subagents",
    description:
      "Pi extension for single-agent delegation and scripted multi-agent workflows.",
    category: "orchestration",
    runtime: "pi",
    tags: ["npm", "Subagents", "Workflow"],
  },
  {
    source: "npm:pi-mcp-adapter",
    name: "pi-mcp-adapter",
    description:
      "MCP (Model Context Protocol) adapter extension for Pi coding agent.",
    category: "integration",
    runtime: "pi",
    tags: ["npm", "MCP"],
  },
  {
    source: "npm:pi-sleep-agent",
    name: "pi-sleep-agent",
    description: "A reviewable sleep and dream cycle for Pi agent memory.",
    category: "memory",
    runtime: "pi",
    tags: ["npm", "Memory"],
  },
  {
    source: "npm:pi-deltabox",
    name: "pi-deltabox",
    description:
      "Pi extension for agent-native sandbox sessions with diff, commit, and abort support.",
    category: "ops",
    runtime: "pi",
    tags: ["npm", "Sandbox"],
  },
];
