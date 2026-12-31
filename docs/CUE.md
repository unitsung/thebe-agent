# Cue 与 115 转存

此可选桥接连接独立部署的 [Mukicheung/Cue](https://github.com/Mukicheung/Cue)。
它使用 Cue 的搜索、任务提交和任务列表接口。接口依据为
[上游路由](https://github.com/Mukicheung/Cue/blob/f20856dcb2d050d50b041ed569a000adc5fd8cb6/cinebridge/app.py)。
巡影 Mediary Scout 中名为 Cue 的助手属于另一个项目，不能使用此配置。

## 先只读验证

桥接运行在 Thebe Core 所在主机。只读检索不需要配对手机或绑定 115。安装时先确认运行主机，按 [Cue 的部署说明](https://github.com/Mukicheung/Cue) 核对持久目录和端口。未配置来源时 Cue 可能使用公共搜索网关，关键词会离开本机。只用获准对外查询的词。

询问是否已接入独立 Cue 时，Agent 可用 `tool_search` 查询 `service:cue`。巡影用 `service:mediary`。这两个查询只核对当前会话能看到的服务工具，不会发出转存请求。服务使用其他注册名时应按实际名称查询。已配置但没有可见工具时，先核对权限和重载状态。未匹配时可以选择接入已有实例或分步安装，无需读取手机设置。

在运行 Agent 的主机上将 [Cue 脚本](../scripts/cue-mcp.mjs) 与
[共享传输模块](../scripts/media-stdio.mjs) 放在同一目录，需要 Node.js 24。
容器部署时将脚本只读挂载到容器内。将以下配置合并到私有的
`.thebe/mcp.json`，替换路径和示例地址。回环地址仅在共享网络命名空间时可用。

```json
{
  "mcpServers": {
    "cue": {
      "command": "node",
      "args": ["/opt/thebe/scripts/cue-mcp.mjs"],
      "env": { "CUE_URL": "http://127.0.0.1:8080" },
      "readTools": ["search", "status"],
      "exposure": "codemode",
      "disabled": false
    }
  }
}
```

使用可信的 Cue 实例。需要 Bearer 认证时，仅通过私有环境配置传入
`CUE_TOKEN`，远程必须使用 HTTPS。凭据不要放入聊天或提交到仓库。
新开会话，请助手查询一个已获授权的样例并列出候选，暂不转存。
未指定连接时只能搜索和查看各连接最近的任务。结果最多十条，核对
`omitted` 与 `failedSources`，避免把部分失败当成查无结果。只读连接、有遗漏或来源失败时，桥接不会签发可提交的 `choice`。

源码目录可用 Node 24 运行 `node scripts/verify-cue.mjs "有权查询的关键词"`。通过环境提供 `CUE_URL` 和必要的 `CUE_TOKEN`，脚本只启动只读桥接，验证检索、近期任务、没有下单工具和没有选择凭据。只打印状态和计数。

## 启用写入

在同一 `env` 内加入 `CUE_DOWNLOADER_ID`，值为 Cue 中已启用的目标
115 连接 ID，可在受信任实例的 `GET /api/connections` 核对。先在 Cue
中核对目标根目录。重启 MCP 进程并新开会话。保留逐次审批，别把
`enqueue` 列入 `readTools`，也不要设置整台服务器为只读权限或免确认。

1. 让用户选择版本。搜索返回的 `choice` 只在当前桥接进程内有效，
   最长十分钟，保留最近 100 个。过期后重新选择。
2. 经批准调用一次 `enqueue`。拒绝则停止。提交前即消耗该选择，
   超时或断线时通过 `status` 对照近期任务，禁止盲目重发。重新搜索会
   生成新引用，不能用来保证跨进程去重。
3. 用返回的 `ref` 查询 `status`。只有 Cue 报告完成且有文件记录时
   才返回 `verified: true`。这代表上游的验证结果。需要确认入库或播放
   时另查媒体服务器。不要再向 OpenList 或下载器提交同一任务。

运行 `npx vitest run tests/adapters/pi/session/pi-session.test.ts -t "Cue bridge"`
可通过 Pi Code Mode、真实 stdio 子进程和模拟 HTTP 服务验证授权、拒绝、
断线与重复提交。实盘验收另需 Cue 和 115 连接。
