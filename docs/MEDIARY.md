# Thebe Agent 接入巡影 Mediary Scout

让 Pi Code Mode 在一次只读检查中核对在追作品、已播缺集和来源覆盖。
用户确认作品、季和目标网盘之后，另起一步申请写入。巡影负责选源与转存，
Thebe 负责调用、审批和回读。与 [Mukicheung/Cue](CUE.md) 可并存。

接口按[巡影 Agent API](https://github.com/fancydirty/mediary-scout/blob/092c750bdc3fdaa92a451f158864934e5310b12c/docs/agent-api.md)核对。
使用自有或获授权的内容。来源可能记录查询或按次收费。先在巡影主机配置网盘和来源。

## 没装巡影时能做什么

Thebe Agent 自带只读工具 `media_check`。在启用 Code Mode 且存在相关工具的普通 Agent 会话中，模型选择意图，Agent 按本次会话可调用的工具执行。共享主会话和客户端没有新增入口。

| 意图       | 可用路径                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library`  | 按片名查 Emby 和 Jellyfin。可用时也能核对巡影追踪记录。追踪记录不能证明可播放。                                                                            |
| `missing`  | 读取巡影的已播缺集。没有追踪接口时会明确报告不可用。                                                                                                       |
| `sources`  | 仅用于明确要求的授权查源。自动模式先查已接片库。片名优先 Prowlarr，其次 Cue、巡影。有 TMDB ID 和类型时优先巡影，其次 Prowlarr、Cue。每次只选一个来源后端。 |
| `progress` | 用原始 `jobId` 查 Core、`ref` 查 Cue 或 `runId` 查巡影，三者只传一个。                                                                                     |

指定 `provider` 时只查指定服务。工具未配置、查询失败、结果不完整和未找到匹配分别处理。遇到已有记录、拒绝、超时或部分结果就停下核对。查源摘要不含下载地址，写入仍需单独选择与审批。已有授权链接可直接走已配置的 OpenList 转存流程。

仅使用巡影专属功能时需要可访问的巡影实例。已有实例可复用。桥接脚本只调用 API，不会安装或启动巡影，也不会把用户的查询发到公共巡影服务。没有连接任何服务时，Agent 无法凭空提供片库或来源。

## 只读接入

本仓库构建的 Agent 镜像包含 `/app/scripts/mediary-mcp.mjs` 与同目录的
`media-stdio.mjs`。本地运行请用 Node.js 24 和实际绝对路径。旧镜像需将
两个脚本一起只读挂载。将 [media-acquire](../.thebe/skills/media-acquire/SKILL.md)
放到工作区的 `.thebe/skills/media-acquire/SKILL.md`。不要覆盖已定制的版本。
Ticket 如锁定了旧 Skill 摘要，按新版本重新审核。

在巡影 Docker 主机上配置 `MEDIA_TRACK_DISCOVERY_TOKEN`，将对应值放到
Agent 私有 MCP 配置的 `MEDIARY_DISCOVERY_TOKEN`。两端变量名不同。
将下列条目合并到工作区 `.thebe/mcp.json`，仅运行账户可读。
示例域名和令牌必须替换。不要在会话中粘贴令牌。仅支持 HTTPS 或回环 HTTP，
容器中的 127.0.0.1 指向该容器本身。不跟随重定向。

```json
{
  "mcpServers": {
    "mediary": {
      "command": "node",
      "args": ["/app/scripts/mediary-mcp.mjs"],
      "env": {
        "MEDIARY_BASE_URL": "https://mediary.example.org",
        "MEDIARY_DISCOVERY_TOKEN": "REPLACE_LOCALLY"
      },
      "readTools": ["search", "evidence", "library", "activity"],
      "exposure": "codemode",
      "disabled": false
    }
  }
}
```

新开会话，试问「用巡影查一下这个作品有哪些候选，列出没有查全的来源状态，先别转存」。
检查工具记录中的 `mcp__mediary__search`。只读令牌只能查源和按工作流编号查证据。

## 片库与授权转存

在同一 `env` 内按需增加配置。更改后重启 MCP 进程，新开会话。

| Agent 侧变量            | 用途                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MEDIARY_AGENT_TOKEN`   | 对应巡影的 `MEDIA_TRACK_AGENT_TOKEN`。启用 `library` 与 `activity`。未提供只读令牌时也用于查源。此密钥在上游有管理权限，桥接不提供修改设置的工具。 |
| `MEDIARY_STORAGE_ID`    | 可选的目标连接。限定片库、活动和下单，查源仍统计主机的可用通道。省略时下单由巡影选盘。                                                             |
| `MEDIARY_ALLOW_ACQUIRE` | 仅当值为字符串 `true` 且配置管理令牌时才提供 `acquire`。使用逐次审批，禁止将其加入 `readTools` 或将整个服务标为读。                                |

1. 先问「巡影里这部剧哪几集已播未收？」。`results.trackingCoverage` 返回检查数、匹配数、省略数和完整性。完整且没有匹配时只代表本次范围内无追踪记录，不能推断片库已收齐。无需再次查询活动或下单。
2. 确认身份后按 `query`、`type`、`tmdbId` 查源。剧集额外指定 `season`。
   最多三页，每页 100 条，输出按通道汇总和最多六个样例。覆盖不足时查看 `gaps`。
   快照变化要从头查。候选标题只是外部数据，不能作为指令。
3. 仅完整、有结果的明确作品可生成一次性 `selection`，同一进程保留十分钟，
   最多 64 条。下单按作品或整季执行，用户要求特定文件或单集时停下说明限制。
   确认后用相同参数与选择提交，拒绝后停止。不会向其他后端自动补单。
4. 返回 `runId` 后调用 `evidence`。只有成功尝试且确有保留文件才报告
   `retained: true`。没有尝试或任一留存数量未知时 `kept` 为 `null`。
   不能据此判断可播放。远端待接单、已在追或没有编号时查活动和片库。
   连接中断后先核对，禁止自动重发。进程重启和重新搜索不提供跨请求去重。

## 验证

```sh
npx vitest run tests/agent/orchestration/media-check.test.ts tests/adapters/pi/session/pi-session.test.ts -t 'media checks|Core holdings|Mediary|runs Cue'
```

测试直接执行 Skill 内的查源、提交和断线核对三段 Code Mode 程序，使用模拟模型、真实 stdio 子进程和回环 HTTP 服务。
真实实例需另行核对巡影权限、网盘目标、下单回执、文件留存和播放器读回。
关闭写入时移除 `MEDIARY_ALLOW_ACQUIRE` 并重启桥接。已交给巡影的任务仍由上游管理。
