# Thebe Agent

[English](README.md) · [官网](https://www.thebe.cc) · [产品概览](https://core.thebe.cc) · [文档站](https://docs.thebe.cc)

**Thebe Agent** 是一个开源、可自托管的 Homelab AI Agent 服务端，内置审批门控、只追加审计日志、MCP 服务器、终端 TUI 和 HTTP API。它连接你已经在跑的服务（NAS、Docker/Arcane、影视库、照片、音乐、文件、下载、通知），让 Agent 能安全地操作它们：读操作直接执行，有风险的操作等你批准，每次调用都有记录。

可以跑在 NAS、迷你主机、树莓派或云服务器上。有五种用法：

- **在浏览器中使用**。打开 `/web/`，和 App 里的同一个 Agent 聊天，配置模型服务商、试聊模型或查看用量。首次登录请看[网页登录指南](docs/CORE-WEB-TUI.md)。
- **作为 MCP 服务器**，给你已经在用的 Agent 使用。MCP 客户端既可以带 scoped token 调用 HTTP `/mcp` 端点，也可以直接 spawn 独立的 `thebe-mcp` stdio 入口。
- **作为 ACP Agent**，让支持 ACP 客户端模式的 harness 启动 `thebe-acp`，把完整的多轮对话交给 Thebe。
- **作为终端 Agent。** TUI 和 CLI 默认使用内嵌的 [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)，可在指定工作区读写文件、执行命令。手动设置 `THEBE_RUNTIME=dsh` 可启用实验性的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。
- **通过 HTTP API。** 会话、工单（Tickets，承载持久化执行与后台任务）、定时任务、活动流、SSE 审批事件流（`/v1/approval-events`）、审批与审计日志，OpenAPI 文档在 `/docs`。

名字来自木星的卫星 Thebe（木卫十四），读作 /ˈθiːbi/。

> **[v0.1.2](https://github.com/unitsung/thebe-agent/releases/tag/v0.1.2)** · 从 0.1.0 升级前，请先查看[不兼容变更](CHANGELOG.md#breaking-changes)和[安全指南](SECURITY.md)。

## 能做什么

配置好模型和工作区后，Agent 可以读文件、改文件、执行命令，在一次任务里连做多步。改文件和执行命令默认会先征求确认。较长的工作可以作为 Ticket、后台 worker 或定时任务持续运行。

接上服务后还可以：

- **影视库**：在 Emby、Jellyfin 里按标题、人物或年份检索条目，读取简介和演职员，并触发媒体库扫描
- **照片**：在 Immich 里按画面内容搜索照片
- **音乐**：在 Navidrome 里浏览专辑、歌手、歌单和歌词，整理播放队列；可选接入网易云和 SQMusic 查询，以及需要审批的 SQMusic 下载
- **文件、存储与下载**：通过 OpenList、WebDAV 和本地目录浏览与整理文件、执行 STRM 修复与云端转存、发起离线下载，并用 qBittorrent / aria2 查看和控制下载任务；支持串联 Prowlarr 检索、下载、拷贝、入库扫描与校验
- **容器**：通过 Arcane，或通过受限的 `docker-socket-proxy` 后面的 Docker Engine API 查看容器状态和日志；启动和重启默认需要确认
- **通用 OpenAPI 服务**：按你提供的 OpenAPI 3 或 Swagger 2 文档调用任意 HTTP 服务；允许列表中的读接口自动开放，写操作默认征求确认
- **通知与 IM**：内置 25+ 通知渠道（`webhook`、`ntfy`、`Bark`、`Telegram`、`QQ`、`iMessage`、`Slack`、`Discord`、`SMTP`、`Apprise` 等），支持免打扰时段与失败重试发件箱，以及 Telegram / QQ / 本地 `imsg` 双向对话
- **Skills、MCP 与联网搜索**：加载 Skills、在 `.thebe/mcp.json` 里接入外部 MCP 服务器，并通过你自己的 SearXNG 实例搜索网页（设置 `THEBE_WEB_SEARCH_URL` 之前默认关闭）

模型、服务地址和密钥见[配置指南](docs/configuration.md)。

## 快速开始

开发阶段请从本仓库构建容器，见[部署文档](docs/DEPLOYMENT.md)：

```bash
cd deploy
cp .env.example .env     # 设置 THEBE_TOKEN、THEBE_ALLOWED_HOSTS、THEBE_WORKSPACE
docker compose up -d --build
TOKEN=$(sed -n 's/^THEBE_TOKEN=//p' .env)
curl -s -H "X-Thebe-Token: $TOKEN" http://127.0.0.1:8787/v1/health
```

不使用 Docker 时，从源码运行（需要 Node.js `^24.22.3` 或 `>=26.13.1`，自带 npm；必须指定工作区目录）：

```bash
npm ci
cp .env.example .env
THEBE_WORKSPACE_DIR=/srv/thebe-workspace npm start
```

Thebe Agent 不自带模型。默认使用 Pi，可在终端界面里用 `/settings` 或通过 `GET /v1/provider` 接入更多模型服务商。然后按[配置指南](docs/configuration.md)连接你的服务。

## 使用方式

**通过 ACP 发起对话。** 配好 Thebe 的模型和工作区后，运行一次 `npm run build`。在支持 [Agent Client Protocol](https://agentclientprotocol.com/protocol/v1/session-setup) 的本地客户端中添加 stdio Agent。已安装命令时可直接启动 `thebe-acp`，也可以使用以下启动参数。

```json
{
  "command": "node",
  "args": ["/absolute/path/to/thebe-agent/dist/acp-stdio.js"],
  "env": { "THEBE_WORKSPACE_DIR": "/absolute/path/to/project" }
}
```

客户端先发送 `initialize`，再用 `session/new` 创建会话。将 `cwd` 设为 Thebe 配置的工作区绝对路径（`config.json` 的 `workspacePath` 优先），`mcpServers` 传空数组。工具由 Thebe 配置，客户端不能追加目录或注入 MCP 服务器。复用返回的 `sessionId` 调用 `session/prompt`，可发送文本和资源链接。链接作为文本引用传递。通过 `session/update` 接收回复和工具进度，通过 `session/cancel` 中断当前轮。

重启后，客户端先重新发送 `initialize`，再用原来的 `sessionId`、`cwd` 和空的 `mcpServers` 调用以下任一方法。两种方式都保留原对话，不会重新执行历史工具或再次发起审批。

- `session/resume` 恢复上下文，适用于本地已有聊天记录的客户端。
- `session/load` 还会通过 `session/update` 依次回放历史消息和脱敏后的工具结果，回放结束后才返回成功。

恢复时需使用相同的工作区、运行时和持久化目录。保留 Thebe 的会话元数据和运行时记录。旧版本没有标记来源的会话、普通 Core 会话和历史文件已丢失的非空会话无法通过 ACP 恢复。

支持执行本地命令的 harness 也可以通过 acpx 调用 Thebe。在配置好的工作区中执行以下命令，后续提问复用同一个会话名。

```sh
acpx --agent thebe-acp sessions ensure --name homelab
acpx --agent thebe-acp prompt -s homelab "列出当前工作区中的文件"
```

要让 Codex、Claude Code 或 DeepSeek Harness（DSH）自动委派家庭实验室任务，请[安装 Thebe Skill](docs/configuration.md#外部助手的-thebe-skill)。外部助手根据问题选择是否运行 `thebe-call`，由 acpx 启动 Thebe 并复用命名的 ACP 会话。stdio ACP 会话不提供依赖配对 Thebe App 的控制工具。

只向可信的本地客户端开放此入口。它使用 Thebe 的运行时和会话权限策略，客户端可通过 `session/request_permission` 单次批准或拒绝操作。取消、无效选择和审批超时均不会授权。MCP 专用 token 和 `THEBE_MCP_WRITES` 仅约束 MCP 入口。

**接入你自己的 Agent（MCP）。** `POST /mcp` 是无状态的 JSON-RPC 端点（仅 tools），暴露 Thebe Agent 的能力。在 `X-Thebe-Token` 请求头里带上 token：

```bash
curl -s -X POST -H "X-Thebe-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' http://127.0.0.1:8787/mcp
```

使用 HTTP 时，在 MCP 客户端里填入上面的地址和请求头。

使用 stdio 时，在本仓库根目录执行以下命令构建服务器。公开 npm 上的 `thebe-core` 属于另一个项目。

```bash
npm ci
npm run build
```

在 MCP 客户端的 `args` 中填入构建后的脚本绝对路径。用 `THEBE_WORKSPACE_DIR` 指定允许 Agent 访问的工作区。[配置文件](docs/configuration.md)中的 `workspacePath` 优先于 `THEBE_WORKSPACE_DIR`。

```json
{
  "command": "node",
  "args": ["/absolute/path/to/thebe-agent/dist/mcp-stdio.js"],
  "env": { "THEBE_WORKSPACE_DIR": "/absolute/path/to/workspace" }
}
```

客户端直接运行 `node /absolute/path/to/thebe-agent/dist/mcp-stdio.js`，无需启动 Core 对外提供的 HTTP 服务。手动启用的 DSH 运行时会在 `127.0.0.1` 启动内部 HTTP 桥接服务。

stdio 服务器从 stdin 逐行读取 JSON-RPC，向 stdout 写入协议消息，向 stderr 写入日志。它与 `/mcp` 共用工具可见性、写权限、不可逆操作检查、审计和停机流程。

经 `/mcp` 或 stdio 连接的 Agent 可以调用写工具（重启容器、改歌单、服务商 MCP 的写工具）。这条路径上 Thebe Agent 不会阻塞等待交互审批：每个工具都带 `readOnlyHint` 和 `destructiveHint`，要不要先问用户由调用方 Agent 和客户端决定，每次写操作都会记入审计日志。设置 `THEBE_MCP_WRITES=off` 可将 `/mcp` 设为只读。若希望按最小权限授权，可单独签发 scoped token：`thebe token create <名字> --scope mcp:read`（或 `mcp:write` / `mcp:irreversible`），该 token 仅可用于 `/mcp`，也支持 `Authorization: Bearer <token>`，并可重复 `--scope` 组合细粒度权限：

```bash
thebe token create "媒体只读" --scope mcp:read \
  --scope mcp:tool:container_restart:write \
  --scope mcp:service:navidrome:write
```

`tools/list` 和每次调用共用同一套 tool/service 目标与 `read`/`write`/`irreversible` 级别检查。

**在终端里。** `npm run tui` 会构建并启动交互界面。构建之后，`node dist/cli.js`（或包的 `bin`：`thebe`）效果相同；`thebe -p "列出我的容器"` 执行一条提示后退出。`thebe --help` 列出 session 和 MCP 子命令，`thebe doctor` 报告隔离状态。

**通过 HTTP。** 所有 `/v1` 路由都需要 token。API 参考在 `/docs`（Swagger UI），原始规范在 `/openapi.json`，这两个不需要 token。

```bash
curl -s -H "X-Thebe-Token: $TOKEN" http://127.0.0.1:8787/v1/capabilities
```

## 生态与配套服务

- **Thebe App**（[app.thebe.cc](https://app.thebe.cc)，私有仓库 `unitsung/thebe`）：原生 iOS / iPadOS 客户端，用于 Homelab 运维、媒体播放、审批处理与 Agent 对话。
- **官方推送中继**（私有仓库 `unitsung/thebe-relay`）：仅面向官方 App Store 版本的闭源 APNs 推送中继（`THEBE_PUSH_RELAY_PAIRING=required`）。自托管 Thebe Agent **不需要**部署 `thebe-relay` 或任何 Apple 凭据，直接使用内置的 25+ 通知渠道即可。
- **官网与文档站**（[thebe.cc](https://www.thebe.cc)、[docs.thebe.cc](https://docs.thebe.cc)，仓库 `unitsung/thebe-site`）：中英文官网、文档中心与 `llms.txt` 索引。

## 安全要点

token 默认拥有全部权限；用 `--scope` 创建的 token 只能用在 `/mcp`（见上文）。容器默认只监听回环地址；需要更大范围访问时请放在 TLS 后面（Tailscale 或反向代理），并把主机名写进 `THEBE_ALLOWED_HOSTS`。默认权限模式会在改文件和执行命令前征求确认；shell 命令会先做风险分级，在宿主机上运行于系统沙箱里；工具输出和 MCP 数据都当作不可信数据；密钥会被脱敏；每次调用都写入只追加审计日志（agent store 目录下的 `audit.jsonl`）。完整模型和漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 使用须知

Thebe Agent 操作的是你自己运行的服务和你自己的账号，它不提供、托管、索引或推荐任何内容。部分可选集成会连接下载器、索引器（Prowlarr）、网盘和第三方音乐服务（SQMusic，以及你自己部署的非官方网易云 API 服务），它们只是对你已有工具的便利封装。

你需要对让 Thebe Agent 用它们做的事负责：确认你有权下载、复制或保存相关内容，并遵守你所在地的法律和所连接服务的条款。维护者不认可、也不为侵权使用承担责任；本软件按现状提供，不附带任何担保，授权见 [Apache-2.0 许可证](LICENSE)。下载等写操作默认需要你的批准，每次调用都会记录在审计日志里，方便你查看实际执行了什么。

## 文档

| 主题                       | 位置                                                           |
| -------------------------- | -------------------------------------------------------------- |
| 模型、服务、MCP、沙箱      | [配置指南](docs/configuration.md)                              |
| 容器、升级、备份、发布检查 | [部署文档](docs/DEPLOYMENT.md)                                 |
| HTTP 路由                  | [Thebe Agent HTTP API](docs/CORE-PRODUCT-HTTP.md)              |
| 使用服务自带的 MCP 服务器  | [Provider MCP](docs/PROVIDER-MCP.md)                           |
| 变更记录                   | [CHANGELOG.md](CHANGELOG.md)                                   |
| 路线图                     | [ROADMAP.md](ROADMAP.md)                                       |
| 术语与架构                 | [CONTEXT.md](CONTEXT.md)                                       |
| 参与贡献与安全             | [CONTRIBUTING.md](CONTRIBUTING.md)、[SECURITY.md](SECURITY.md) |

开发检查：`npm run typecheck`、`npm run lint`、`npm run format`、`npm test`、`bash scripts/check-release.sh`。

## 许可证

Apache-2.0。代码按 Apache-2.0 授权；Thebe 名称和标志不在该许可范围内，也不意味着你可以用同样的名字发布产品。

贡献需要在提交里带 `Signed-off-by`，见 [CONTRIBUTING.md](CONTRIBUTING.md)。
