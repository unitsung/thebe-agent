# Thebe Agent 接入巡影 Mediary Scout

让 Pi Code Mode 在一次只读检查中核对在追作品、已播缺集和来源覆盖。
用户确认作品、季和目标网盘之后，另起一步申请写入。巡影负责选源与转存，
Thebe 负责调用、审批和回读。与 [Mukicheung/Cue](CUE.md) 可并存。

接口按[巡影 Agent API](https://github.com/fancydirty/mediary-scout/blob/8e63cc6c86255c7f48f7b4ed24a47867bc839b85/docs/agent-api.md)核对。
使用自有或获授权的内容。来源可能记录查询或按次收费。先在巡影主机配置网盘和来源。

## 没装巡影时能做什么

Thebe Agent 自带只读工具 `media_check`。启用 Code Mode 后，模型选择意图，Agent 按本次会话可调用的工具执行。Web 和 App 的交互式主会话也能使用已配置的 Prowlarr。设置 `THEBE_PROWLARR_URL` 和 `THEBE_PROWLARR_API_KEY` 后重启 Core。仅在明确要求授权查源时查询。自动模式先查片库，已有匹配时停止。Prowlarr 最多返回 6 条候选摘要，省略下载和详情地址。后台主会话不能调用此查询。

| 意图        | 可用路径                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library`   | 按片名查 Emby 和 Jellyfin。可用时也能核对巡影追踪记录。追踪记录不能证明可播放。                                                                            |
| `missing`   | 读取巡影的已播缺集。没有追踪接口时会明确报告不可用。                                                                                                       |
| `sources`   | 仅用于明确要求的授权查源。自动模式先查已接片库。片名优先 Prowlarr，其次 Cue、巡影。有 TMDB ID 和类型时优先巡影，其次 Prowlarr、Cue。每次只选一个来源后端。 |
| `progress`  | 用原始 `jobId` 查 Core、`ref` 查 Cue 或 `runId` 查巡影，三者只传一个。                                                                                     |
| `subtitles` | 核对 Emby 单集外挂字幕。在用户要求搜字幕时加 `searchSubtitles: true`，按已核对的剧名、TMDB 编号、季和集调用巡影字幕搜索。                                  |

指定 `provider` 时只查指定服务。工具未配置、查询失败、结果不完整和未找到匹配分别处理。遇到已有记录、拒绝、超时或部分结果就停下核对。查源摘要不含下载地址，写入仍需单独选择与审批。已有授权链接可直接走已配置的 OpenList 转存流程。

按片名查库时，如果没有指定媒体库，Emby 连接失败或建立连接超时，Agent 会在同一次检查中查询已接入的 Jellyfin，优先使用原生工具，其次使用 MCP。`partial` 和 `results.recovery` 会标明检查范围。命中只说明 Jellyfin 有目录条目，未命中也不能证明两库都没有。两种情况都不会继续查源。权限拒绝、取消和残缺响应不会触发换库。

明确要求“只查 Emby”时，本轮查询限定在 Emby。原生片库搜索的单次请求限时 5 秒。无法换库的连接故障会在 1 秒后按原参数重试一次。单集、版本、字幕与回执核验不能用另一片库代替。遇到 `retry_same_receipt`，恢复连接后用原剧名和季集、影片标识或原任务引用再次只读核验。不要重新提交转存或发布请求。

仅使用巡影专属功能时需要可访问的巡影实例。已有实例可复用。桥接脚本只调用 API，不会安装或启动巡影，也不会把用户的查询发到公共巡影服务。没有连接任何服务时，Agent 无法凭空提供片库或来源。

## 跨会话恢复进度

在同一 Core 工作区的交互会话中，可以说“继续核对上次巡影转存”或“恢复刚才的补集回执”。`media_check` 的 `resume` 意图会重新读取原服务。可选的 `provider` 指定服务，省略时取最近保存的一条。不会自动重下单、重新发布、安装字幕、同步或清理文件。原服务确实需要继续写入时仍须单独走原审批流程。

| 首次核对                                                                    | 恢复时的核对依据                                                                          |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 巡影转存用 `progress` 和 `runId`，电影订单用 `provider=mediary` 和 `tmdbId` | 原转存尝试与保留数，或原订单状态。入库状态不能证明播放成功。                              |
| OpenList 用 `progress`、`provider=openlist` 和原文件 `path`                 | 只调用 `fs_get`，比较文件名、大小和修改时间。不获取直链，不能证明文件内容相同或转存来源。 |
| OpenStrm 用 `progress`、`provider=openstrm` 和 `executionId`                | 只查原执行。首次明确查最新时可以省略编号，要求历史页完整且开始时间唯一。                  |
| 补集或字幕用 `receipt` 或 `subtitle_receipt`                                | 按原剧名、季、集以及适用的版本编号再次核验，恢复时指定 `episodes`。                       |

Core 启动时自动核对未完成的媒体任务，无需发消息或调用模型。必须有原任务引用，服务配置必须匹配，且管理员已把对应状态工具授权为只读。首次查询后，仍在处理或暂时离线的记录最多再检查两次，间隔为 5 秒和 30 秒。已核对的记录不重复检查。需要人工核对的记录标为 `review`。原下载流水线仍由自己的任务调度器推进。

自动恢复只跟踪原任务，不会发起转存、同步、清理或重新发布。缺少原回执、目标变化或服务需要写入才能继续时，先由用户核对，写入仍需原有审批。使用 `resume` 可以查看上次启动检查状态并实时复查。审计记录的来源为 `media-recovery`。

同一服务的多个待核验引用分别保留，手动查询默认使用最近一条。恢复记录上限为 64 条，七天后失效。持久目录为 `THEBE_AGENT_STORE_DIR/media-resume`，需要保留同一数据卷。请保护包含文件路径、剧名和任务编号的私有记录和备份。不会保存选择凭据、授权头、播放地址或完整响应。后台主会话、子代理和 ACP 工作区不能使用这份恢复记录。

## Web 影音中心

在 Thebe Web 的「系统设置 → 服务连接」添加巡影，可扫描局域网自动填入地址。也可设置 `THEBE_MEDIARY_URL`、`THEBE_MEDIARY_TOKEN`（对应巡影的 `MEDIA_TRACK_AGENT_TOKEN`）和 `THEBE_MEDIARY_PASSWORD`（实例开启访问密码时）。搜索和海报只需地址与访问密码，片库和下单需要令牌。令牌在上游有管理权限，Core 只用它读取片库和提交经确认的订单。

此配置与下面的 MCP 接入相互独立。

## 只读接入

本仓库构建的 Agent 镜像包含 `/app/scripts/mediary-mcp.mjs` 与同目录的
`media-stdio.mjs`、`mediary-operations.mjs`、`mediary-library.mjs` 和 `mediary-movie.mjs`。本地运行请用 Node.js 24 和实际绝对路径。旧镜像需将
五个脚本一起只读挂载。在 Thebe Web 的「技能 → Thebe 技能模板 → 补集与整理」
检查并保存 [media-acquire](../.thebe/skills/media-acquire/SKILL.md)，然后启用。
也可手动放到工作区的 `.thebe/skills/media-acquire/SKILL.md`。保留已定制的版本。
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

| Agent 侧变量            | 用途                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `MEDIARY_AGENT_TOKEN`   | 对应巡影的 `MEDIA_TRACK_AGENT_TOKEN`。启用 `library`、`activity`、`settings`。未提供只读令牌时也用于查源。此密钥在上游有管理权限。 |
| `MEDIARY_STORAGE_ID`    | 指定连接以限定片库、活动和下单。查源仍统计主机的可用通道。省略时仅允许唯一连接下单。                                               |
| `MEDIARY_ALLOW_ACQUIRE` | 仅当值为字符串 `true` 且配置管理令牌时才提供 `acquire`。使用逐次审批，禁止将其加入 `readTools` 或将整个服务标为读。                |

1. 先问「巡影里这部剧哪几集已播未收？」。`results.trackingCoverage` 返回检查数、匹配数、省略数和完整性。完整且没有匹配时只代表本次范围内无追踪记录，不能推断片库已收齐。无需再次查询活动或下单。
2. 确认身份后按 `query`、`type`、`tmdbId` 查源。剧集额外指定 `season`。
   每页最多 200 条，最多三页且合计不超过 300 条。按通道汇总，最多给出六个样例。覆盖不足时查看 `gaps` 和 `reasons`。即使读完了所有返回行，`truncated` 仍表示上游已经截断。与本次未读完的 `unread_pages` 分开处理。
   快照变化要从头查。候选标题只是外部数据，不能作为指令。
   明确指定单一通道查源时，用 `media_check` 的 `intent=sources`、`provider=mediary` 和 `channel`，支持 `quark`、`115`、`uc`、`guangya`、`123`、`tianyi`、`magnet`。只调用 `inspect_sources` 查源，核对通道后返回只读结果，不会自动放宽范围或生成下单凭据。
3. 准备下单时，查询词只填标准片名。桥接在已读取的各页统计 `titleMatches`，忽略大小写、全半角和标点分隔差异，排除明确冲突的 S 季号。样例优先展示命中项。启用巡影 Web 时，还会用 TMDB 编号和类型核对标准片名。
   命中只代表片名线索，仍需核对年份、季和目标盘。完整查源后若片名未命中或元数据无法确认，`media_check` 返回 `unverified_title`。此时停止下单，核对片名和编号。限定通道的搜索始终只读。
   只有完整查源且通过上述核对的明确作品可生成一次性 `selection`，同一进程保留十分钟，最多 64 条。桥接按配置锁定唯一连接，要求该盘有片名命中。目标不明或缺少对应通道时返回 `unverified_drive`。多盘主机可通过 `MEDIARY_STORAGE_ID` 指定目标。
   Web 审批显示片名、TMDB 编号、电影或整季范围以及目标盘。用户要求特定文件或单集时停下说明限制。确认后向 `acquire` 原样传入查源参数、`drive` 和 `selection`。在 Code Mode 中两者分别来自 `results.mediary.drive` 和 `results.selection`。拒绝后停止。不会向其他后端自动补单。
4. 返回 `runId` 后调用 `evidence`。只有成功尝试且确有保留文件才报告
   `retained: true`。没有尝试或任一留存数量未知时 `kept` 为 `null`。
   不能据此判断可播放。远端待接单、已在追或没有编号时查活动和片库。
   连接中断后先核对，禁止自动重发。进程重启和重新搜索不提供跨请求去重。

## 单集补片

用户明确要求补单集时用 `media_check` 的 `repair` 意图。详见[在原盘补一集](EPISODE-REPAIR.md)。这条路径走独立的 episodes 连接器，不调用巡影整季下单。OpenStrm 分享转存、巡影作品下单和 Cue 的 115 任务属于不同服务。

## 选片、来源和播放

- `sources` 返回通道和来源版本。`verify_source` 单次探测媒体和字幕能力，可能消耗配额。`inspect_sources` 按单来源、通道、季集缩小范围，不产生下单选择。纯字幕源的 `no_media` 不影响媒体覆盖。
- 将 `MEDIARY_ALLOW_WEB` 设为 `true` 可在受信任的同源局域网实例上启用 `identify`、`metadata`、`subtitle_search`、`cinema`、`index_status`。这些接口跟随 Web 版本，要求主机允许访问。前置私有网关可单独配置 `MEDIARY_WEB_GATEWAY_TOKEN`。没有 Web 访问权限时保留登录提示。
- 将 `MEDIARY_ALLOW_MANAGE` 设为 `true` 可逐次审批 `source_enabled`、`recheck`、`preferences`、`patrol` 和 Web 的 `index_title`。巡检会作用于整个主机，可能触发获取。校准只为指定在库作品补索引。收到不确定回执后先查状态。
- 可用 `MEDIARY_SOURCE_PROFILES` 在私有环境预置按名称索引的 JSON 对象，每项包含官方安装协议的 kind、baseUrl 及可选凭据或 definition。配置后提供 `validate_source` 和需审批的 `install_source`。由运营者审核配置，模型只选择名称和测试条件。配对、密钥轮换、账号和模型管理继续在巡影设置中操作。
- 仅将经审核的查询工具加入 `readTools`。禁止给服务设置全局只读标记来免除逐次审批。通过 `exposure: "codemode"` 调用时，先筛选结果再将摘要传给模型。

Thebe iOS 使用已有的 Emby 连接。巡影设置中开启私人影院直连，填入局域网根地址、用户名 `default` 和设置页访问密钥。不要在地址里重复加 `/emby`。主页能打开、作品有索引、播放请求成功是三个独立的检查。

## 本地字幕

在 Code Mode 使用 `media_check` 时，只有用户要求查找字幕才启用巡影搜索。省略 provider，同时传 `query`、`season`、`episode`。指定 `provider: "emby"` 时仅核对片库，不与 `searchSubtitles: true` 共用。候选条数可能包含重复文件，不能视为独立版本数量。详见[外挂字幕与版本核对](EPISODE-REPAIR.md#核对字幕和查找候选)。

单独运行 `node scripts/mediary-subtitles.mjs`，只读挂载媒体根目录至 `/library` 和至少 32 字符的随机密钥文件至 `/run/subtitle-key`。可用 `SUBTITLE_ROOT`、`SUBTITLE_KEY_FILE` 覆盖位置。服务只需在巡影私有网络暴露 9080 端口。把内网服务地址和访问密钥添加为巡影连接器，用真实片名核对字幕搜索和正文两项。

每小时重建一次文件名索引，首次就绪前返回 503。上限 25 万项、16 层。查询时验证 UTF-8 文本和时间轴，只读 SRT、ASS、SSA、VTT 文件，单份上限 4 MiB。引用有效期 30 分钟，最多保留 2048 个。上限、编码错误或部分失败都不能当成已查全。

## 文件整理

1. 对已有同步任务，直接配置 OpenStrm 的 Streamable HTTP MCP 地址、私有 Bearer 请求头和 Code Mode 暴露方式，按需签发日常权限。先检查 `tasks_list` 的清理策略。`strm_check` 查本地，`strm_verify` 查网盘。预览限定到子目录，凭原始 `planVersion` 和用户看过的摘要审批。清理开启时避免自动同步。
2. 需要独立 STRM 时配置 Web 和管理开关、专用可写目录 `MEDIARY_STRM_ROOT`、OpenList 路径前缀 `MEDIARY_OPENLIST_ROOT`、查询服务根地址 `MEDIARY_OPENLIST_API`、仅允许该范围 fs/get 的 `MEDIARY_OPENLIST_KEY` 以及播放器可达的根地址 `MEDIARY_OPENLIST_PLAYER`。只允许受信任用户读取生成目录，STRM 中含持久签名。
3. `organize_preview` 核验单个视频、永久签名和 Range 响应，返回源路径、目标和十分钟内有效的一次性选择。核实 TMDB 身份后可附带 NFO，剧集需指定季集。素材省略作品参数。确认后单独调用 `organize_apply`，原样传回 source、target 和 selection。目标目录必须不存在，源文件保留。中断后核对目录，不自动覆盖或重试。独立文件不自动加入巡影视图库。

### 电影转存后自动入库

在上述独立 STRM 配置和授权转存都可用时，设置 `MEDIARY_MOVIE_CONFIG` 指向容器内的私有 JSON 文件。只让运行账户读取，权限设为 0600。未配置时保留原有的分步工具。文件的字段都是字符串。

| 字段                      | 配置                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `storageId`、`drive`      | 巡影连接 ID 和网盘品牌。使用该连接对应的 OpenList 挂载。                                      |
| `openlist`、`openlistKey` | OpenList 或受限代理根地址及授权值。需要对挂载下的 Movies 和影片目录调用带刷新参数的 fs/list。 |
| `emby`、`user`、`embyKey` | Emby 根地址、用户 ID 和授权密钥。与 Core 电影检索使用同一服务器和用户。                       |
| `folderId`、`embyFolder`  | Emby 中对应 STRM 根目录的实体 Folder 编号和绝对路径。不可使用整库编号。                       |
| `stateDir`                | 独立持久化目录的绝对路径。仅运行账户可访问，随配置备份，升级时保留。                          |

只将 `movie_status` 加入 `readTools`。不要将 `movie_order`、`movie_resume` 标成只读。主会话按以下顺序执行。

1. 先用 `media_check` 的 `sources` 核对片库和来源，传入纯片名和电影类型，省略 provider。可选年份和 TMDB 编号。缺少其中一项时，查库未命中才调用 `identify`，仅接受与给定条件完全相符的唯一电影。结果截断、同名歧义或已跟踪时停止。只有返回 `canPublish`、`work` 和选择凭据时才申请整条流程的审批，审批中核对年份、编号和目标盘。只需转存时仍使用 `acquire`。
2. `movie_order` 校验片名、年份、地址范围和现有目录，先占用该作品的记录再提交。等待原订单的留存证据、巡影片库确认和 OpenList 新鲜目录。仅支持 Movies 下名为「片名 (年份) {tmdb-编号}」且只有一个视频的目录。核验文件大小、签名和 Range 后新增 STRM 与 NFO，不覆盖原文件。必要时只刷新配置的 Emby 目录。
3. 在新的 Code Mode 调用内使用 `media_check` 的 `intent=receipt`、`type=movie`、`query`、`tmdbId` 和 `year`。仅在 `movie_pending` 时继续只读等待。核对 Emby 的路径、来源、作品和条目 ID，读流通过后才返回卡片。读到视频头不代表客户端已解码。
4. MCP 进程中断后先查回执。`resume_required` 表示需要批准 `movie_resume`，沿用原订单核对并继续入库。没有可验证的订单编号、配置变化、目录歧义或部分写入时停止并人工核对。不要删除记录、重发订单或切换后端。

## OpenList 与 Jellyfin 的 MCP

为各个服务使用独立的 MCP 注册项和 `exposure: "codemode"`。先检查服务实际返回的工具名，再按用途选择。已安装的服务不重复接入，未注册的免密 HTTP 服务可以在主会话通过 `mcp_connect` 请求接入。Manual 每次询问，Auto 由模型复核用户指定的地址，Full Access 直接尝试接入。凭据只在主机私有配置中填写。

- [OpenList 原生 MCP](https://github.com/OpenListTeam/OpenList-Docs/blob/main/pages/guide/advanced/mcp.md) 使用 `/mcp`。将 `scripts/openlist-mcp-gateway.mjs` 作为独立 Node 服务运行，设置 `OPENLIST_ORIGIN` 为 OpenList 根地址。私有只读文件 `/run/openlist-mcp.json` 包含 `token`（上游凭据）和 `key`（独立随机密钥，至少 32 字符）。在内网用 MCP 地址 `http://openlist-mcp:9081/mcp` 和 Bearer 形式的网关密钥。网关转发原生 MCP 的三个文件查询，映射到 `fs_list`、`fs_get`、`fs_link`。每页最多 100 条。返回名称、字节数、目录标志、修改时间或链接可用性，过滤签名、直链和请求头。此配置仍可列出上游凭据能读到的文件名。
- [Jellyfin 社区 MCP](https://github.com/jaredtrent/jellyfin-mcp) 以独立服务运行。使用专用 API 密钥，明确设置 `JELLYFIN_USER_ID` 和 `HTTP_TOKEN`。在私有 Docker 网络使用 `--http --addr 0.0.0.0:8080 --toolsets find-media --read-only --disable-destructive`，在 Core 配置 `http://jellyfin-mcp:8080/mcp` 及独立 Bearer 密钥。只读限制由桥接执行，Jellyfin 服务端密钥仍应按敏感凭据保管。按片名检索或按媒体类型浏览，不要把网盘文件计数当作影片数。
- 查询时优先调用目标服务。涉及新片获取用巡影，既有 STRM 任务用 OpenStrm，挂载路径用 OpenList，已入库条目用 Jellyfin。核验时只返回必要摘要。

## 验证

先在 Code Mode 调用 `media_check` 检索已有库。默认先查 Emby，再查 Jellyfin。缺少原生 Jellyfin 配置时可用同名 MCP。未命中时检查 OpenStrm 的任务和目录，只返回计数。目录可能尚未入库，分页不全时不能据此自动下单。指定服务时只查该服务。

在 Code Mode 查 Emby 单集时，给 `media_check` 传 `intent: "library"`、纯片名 `query`、`season` 和 `episode`。只有唯一匹配且版本指向同一条目时才返回 `episode_found`。按需将 `results.libraryCard` 原样放入 `thebe:library` 围栏。iOS 用已连接的 Emby 复核剧名、季和集号。部分结果或版本指向不同条目时不发卡片。限定 `provider: "emby"` 时，缺集只报告 `episode_not_listed`。未指定服务时，完整索引有缺口才会只读核对[已有的单集入口](EPISODE-REPAIR.md)。核验通过会返回 `source_ready` 和 OpenList 卡片。两条路径都不会自动查找新资源、转存或改进度。

查一部电影时，传 `intent: "library"`、`type: "movie"`、纯片名 `query` 和已知的 `tmdbId`、`year`。Emby 会同时查电影和家庭视频库中的 `Video`。家庭视频条目须有 TMDB 编号。年份缺失时，只有相同的 TMDB 编号能满足带年份的查询。只在片名唯一、详情一致、来源唯一且静态流通过视频头检查时返回 `movie_found`。只读查库时，如果影片身份和单一来源已确认，但探测超时、发生跳转、无法读取范围或识别视频头，返回 `movie_indexed` 和详情卡片。此时标明播放待确认即可。转存回执仍须完成视频头检查。将 `results.libraryCard` 原样放入 `thebe:library` 围栏。多版本或身份不明时不发卡片，不触发新订单。视频头检查无法证明 App 已解码。

在中文请求中明确写出一部《片名》并要求「发我播放卡片」时，如果模型在最终回复中遗漏卡片，Core 可补上本轮同名电影已经通过检查的卡片。只使用 Code Mode 内部的结构化工具结果。脚本打印的文本、上轮的结果或中断的调用都不能触发补发。模型已有卡片时不重复添加。

没有 Code Mode 时，对 Emby 返回的剧集 ID，使用 `emby_item` 的 `season` 和可选 `episode`。核对编号断档、合并集、候选版本和字幕轨道。编号断档只覆盖已知的最大集号。播放器验收需要记录实际选择的服务、视频读流、首帧和字幕显示。302 跳转或 STRM 文件存在都不能单独证明可播。

Immich 通过 Core 的 `/mcp` 提供 `immich_statistics`、`immich_albums`、`immich_assets` 和 `immich_search`。只核验连通性时优先使用统计，语义检索失败不能视为相册为空。

在受信任的工作区执行 `node /实际路径/verify-mediary.mjs "本地字幕对应的完整片名" "有权查询的媒体关键词"`。使用真实的工作区 MCP 配置，要求已配置字幕和 Web，检查检索、刮削、字幕、影院发现、越界拦截及写操作审批配置。不会提交获取或修改网盘。

在源码检出目录用 Node 24 运行此脚本时，第三个参数可指定通道名。选择一个能完整查到且没有追踪记录的关键词。脚本会额外通过 `media_check` 验证该通道的范围、数量、覆盖状态及没有下单凭据。此步骤会再查一次上游。

```sh
npx vitest run tests/agent/orchestration/media-check.test.ts tests/adapters/pi/session/pi-session.test.ts -t 'media checks|Core holdings|Mediary|runs Cue'
```

测试直接执行 Skill 内的查源、提交和断线核对三段 Code Mode 程序，使用模拟模型、真实 stdio 子进程和回环 HTTP 服务。
真实实例需另行核对巡影权限、网盘目标、下单回执、文件留存和播放器读回。
关闭写入时移除 `MEDIARY_ALLOW_ACQUIRE` 并重启桥接。已交给巡影的任务仍由上游管理。
