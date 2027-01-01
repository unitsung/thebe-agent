# 在原盘补一集或新增一个版本

普通补集适用于已接入 Emby、季目录已有该集 NFO 且缺少播放入口的场景。管理员可以逐集授权，也可以授权连接器在指定媒体目录内自动定位。默认要求同名 MKV 和 SRT。管理员也可为第一季单独启用完整编号的 MP4 版本。普通补集遇到已有 Emby 条目时不查源，已有 STRM 或部分文件时停下核对。为已入库的一集新增版本需要单独启用。这里不负责重命名、覆盖、跨盘复制、订阅或整季下载。

## 播放路径

普通单集查询使用 `intent=library`。Emby 明确缺集时，若已连接 episodes，Core 只读回查该集的 `status`。已有入口和字幕通过复核才返回 OpenList 卡片。限定 `provider=emby` 时只报告 Emby 的结果。查询不会预览、转存或刷新媒体库。

1. 用 Emby 的剧名、TMDB ID、季 ID 和集号核对索引，包括合并集。元数据、目录、索引和实际解码分别验收。
2. 在 OpenList 指定目录按 NFO 基名精确查找。目录超过 100 条会停止。只有目录里两个文件都不存在且启用了夸克转存时，才查 OpenStrm 的已配置来源。每次检查两条分享，最多看 20 条，每条最多 8 个目录，深度不超过 4。结果仅代表已检查的样本。
3. 优先验证 OpenList 的 `/d`。只跟随 `cdnHosts` 明确允许的 HTTPS 主机。只有重定向后实际读取到正确字节范围才报告 `cdn`。原地址直接返回 206 时报告 `openlist`。失败再检查同盘 `/p`。不向客户端分发网盘 Cookie。服务端检查视频头部和完整 SRT，播放器仍需验证首帧、字幕和拖动。
4. 只写稳定的 OpenList 签名地址和本次所需的字幕或描述文件，保留原 NFO、封面和网盘文件。需要不会过期的签名和支持 Range 的服务器。STRM 含可播放链接，仅向本地媒体服务授予读取权限。
5. 配置了 `embyFolder` 时，先匹配该目录中的相邻集，再通知 Emby 新增了一个文件。否则仅刷新指定季。未收到索引证据时保留 `refresh_unconfirmed`，不扩大扫描范围。

## 卡片上的补集回执

在主会话回查同名配对的补集回执时，Core 会在匹配的播放卡片上方注明 SRT 条数和 Emby 入库状态。只有确认了外挂轨道才显示该轨编号。原盘直连可用时，等待入库的卡片仍可打开。

按可用外挂选版时，主会话会在本次核对的唯一播放卡片上方列出外挂轨道、条数和时间范围检查结果。换集、换来源或未能核对时不会沿用上一张卡片的字幕结论。

摘要仅使用本轮成功完成的 Code Mode 回执。若又查询字幕详情，必须明确选择同一来源，且导出的轨道和条数仍匹配。多张卡片、版本变化或读取失败时不附加摘要。回执不证明实际播放、对白同步或翻译质量。

## 核对外挂字幕时间轴

询问时间差时，用 `media_check` 的 `subtitles` 意图传剧名、季、集和 `compareTiming: true`。多版本先选择来源。普通查库、回执和写入预览不启用此检查。直接调用 `emby_item` 时同时传 `verifySubtitles: true` 和 `compareTiming: true`。

Core 只读取同一来源中第一条可识别且编号唯一的内嵌文本轨，Emby 可能需要提取字幕。按顺序核对两份 SRT 的全部起止时间。只有条数一致、时间有序、每段可解析且各自不超过 20,000 条时才会返回该组的 `embeddedTiming`。其中 `index` 为参照轨道号，`comparedCues` 是核对条数，`maxStartDeltaMs` 与 `maxEndDeltaMs` 为起止时间的最大绝对差。不会把字幕正文传给模型。

读不到参照轨或所有组都无法比较时，`timingComparison` 为 `unavailable`，仍保留读到的外挂统计。接近的时间轴不能证明对白同步或翻译准确。

## 给已发布的版本补一份外挂字幕

连接器默认关闭此功能。管理员在获准的目标里设置 `allowSiblingSubtitles: true`，并配置 `embyFolder`。对于自动定位目标，顶层开关会影响所有继承该配置的目标。只给已有发布回执、Emby 能确认精确路径和来源的编号版本使用。使用新版连接器时，在原有 `readTools` 里增加 `subtitle_preview` 和 `subtitle_status`。保留 `subtitle_apply` 的写入审批。不要把任何 apply 工具列入只读清单。

1. 用户明确要求从同集其他版本补中文字幕时，以 `library` 确认目标版本。调用 `media_check` 的 `subtitles` 意图，传剧名、季、集、`sourceId` 和 `prepareSubtitle: true`。省略 provider 与 searchSubtitles。这个步骤只读，不提交视频转存。
2. 连接器核对原盘、STRM、分集编号、Emby 物理来源、TVDB 或 IMDb 标识、片长和现有字幕。只接受没有字幕轨和本地外挂的目标。最多检查其他版本 20 条标为中文的外挂文本轨，每条 SRT 导出上限 4,000,000 字节。在 NAS 内比较统一换行后的导出。只有所有候选一致、时间有序、至少 20 条、末条落在片长的 90% 至 100% 内才可继续。该筛选不能证明对白同步、原始样式、语言、翻译质量或画面内是否有字幕。
3. 向用户说明仅新增一份 `.zh.srt`，保留原件，可能不同步。仅在 `approval_required` 时把 `results.subtitleRepair.apply` 原样交给 `mcp__episodes__subtitle_apply`。按当前权限模式处理审批。拒绝就停止。选择十分钟有效，重启失效。执行前重新核对候选和目标。写入前独占创建本地回执，不覆盖文件，仅请求刷新选定的 Emby 分集条目。
4. 保存后或写入结果不确定时，用 `media_check` 的 `intent=subtitle_receipt`，只传 `query`、`season`、`episode`、审批时的 `sourceId`。此查询不会重新预览或提交。连接器用 `subtitle_status` 复核本地文件、Emby 轨道路径和导出内容。Core 对照剧集、条目、来源、轨道编号、字幕条数和时长范围，读流通过后才发对应版本的播放卡片。`subtitle_saved` 仅证明本地文件已经保存。出现 `reconcile_subtitle` 或 `review_repair` 时核对回执与文件，不自动重试。

### 新增版本后接着补字幕

用户明确要求两项操作时，先按下文新增版本。视频获批并受理后，用 `intent=receipt`、剧名、季、集和 `prepareSubtitle: true` 核对原回执，不传来源编号。只对回执确认、可读、无字幕轨的新版本预览同集的中文字幕。视频审批不包含写字幕的权限。仅在 `approval_required` 且有 `results.subtitleRepair.apply` 时单独申请增加一份 SRT。拒绝后停止，保留已经转存的视频。

如果只有 OpenList 直连可用，核对会多等一次 Emby 索引。`awaiting_index` 时可以用同样的回执查询继续，不能再次转存。只有用户同时要求新增视频才走此流程，单独补字幕无需下载视频。升级时同步更新连接器 `subtitles.py`，旧版缺少轨道编号等证据，不能确认新卡片。

安装后连接器查询该 Emby 实例的 OpenAPI。如果有 MediaInfoKeeper 的 `/MediaInfoKeeper/Items/ScanExternalFiles`，只扫描已核对的物理分集 ID。该插件接口要求管理员授权。没有这个接口时仅请求标准的单条目刷新。扫描失败、跳过或返回不确定时不再发第二个刷新请求。任何刷新结果都以 `subtitle_status` 的回查为准。

## 查看候选范围

补集或新增版本时，用 `media_check` 的 `repair` 或 `alternate` 意图并传 `scanCandidates: true`。Core 在同一次只读查询里沿用剧名、季、集和版本选项，每页检查两条分享，最多十页。找到第一个通过核对的计划就停下等待审批。只查首页时省略该参数，遇到 `more_candidates` 就停止。查库和回执查询不接受该参数。

连接器把本次查到的分享列表保留在内存中十分钟。重新读取第一页不会打乱顺序。只有 `more_candidates` 可以按返回的 `offset` 继续。过期、服务重启、目标变化或累计计数矛盾时停止翻页，重新预览。预览仍会复核实际文件，提交时还要再核对选中的来源。

查看最后一页的累计 `coverage`。分别用 `sampleSize`、`attempted` 和 `incomplete` 表示本批样本总数、尝试过的分享数和其中未能完整核对的数量。不要将各页数字相加。无权限、列表截断、超过遍历上限或文件配对不明确都可能导致核对不完整。`hasMore=false` 表示这一批已到末尾，不能据此推断其他来源没有资源。

同一集的预览在连接器内排队，其他集和状态查询可同时进行。同名配对和编号版各自保留进度。要复验翻页，可在源码目录选择一集已授权的真实缺集，要求同名配对首批未命中且有后续分享。下面的只读检查并发请求两次首页，核对目标和样本数量后继续翻页。遇到可审批计划立即停止，不输出分享或审批凭据。最后再次查库确认仍缺集。

```sh
docker exec -i "$connector" python -B - "$title" "$season" "$episode" < tests/agent/orchestration/verify-episode-pages.py
```

## 自动定位缺集

在连接器配置顶层添加 `autoRoots` 数组。每项的 `embyFolder` 是 Emby 看到的媒体目录，`local` 是容器内挂载同一目录的位置。两者都用绝对路径，不能是根目录、符号链接或相互重叠的映射。可以只读挂载整个分类，再单独挂载获准写入的季目录。公共凭据、`user`、`state` 和原盘目录仍放顶层。仅使用自动定位时可省略 `targets` 和逐剧字段。

已有逐集配置请先按下节移入 `targets`。同名同季按原集号清单处理，自动定位不会扩大范围或新增已有集的版本。没有配置 `autoRoots` 时只使用原配置。

在连接器容器内运行 `python -B /repair/server.py --locate "$title" "$season" "$episode"`。它只查库、核对目录和原盘，不查分享、不转存、不刷新。已有集返回 `existing` 和版本数，缺集返回 `gap` 和原盘配对文件数。目录不可写、同名剧不唯一、分集不全、缺少同季 STRM 或没有唯一对应 NFO 时停下核对。合并库还会核对两个剧集详情的名称、年份、TMDB 和其他共有的 TVDB、IMDb 标识。

主会话只需剧名、季和集。Core 将连接器返回的剧集 ID 与查库结果比较，匹配后标记 `verified_automatic`。这只表明目标已确认。预览、审批后提交和发布前均检查目录与 NFO，发生变化时须重新核对。若返回 `no_exact_pair_in_sample`，只说明本次样本没有匹配文件。不要据此改转整季。

### 允许为缺集选用完整编号的 MKV

在已经启用自动定位的连接器配置顶层设置 `autoNumbered: true` 才能使用，默认关闭。此设置不改变 `targets` 里的逐集权限。仅在用户接受其他版本且第一季确实缺集时，给 `media_check` 的 `repair` 请求加上 `numbered: true`。普通查询、同版补集和为已有条目新增版本仍使用原流程。

1. 用 Emby 的剧名、TMDB 标识和首播年份确认剧集。第一季本地 NFO 的集号须从 1 连续到 N，目标集须有 TVDB 或 IMDb 标识。此路径支持 2 到 99 集。
2. 分享根目录中只能有一个匹配“剧名（年份）1-N全集”的目录，允许在剧名前有编号和字母分类前缀。目录不得有下级目录。视频须统一使用“片名缩写.分辨率.两位集号.mkv”，逐个核对 01 到 N，拒绝重复、缺号和额外视频。分辨率只是文件名标签。
3. 审批前核对单个文件名、字节数和目标盘。预览翻页和 `apply` 必须保留 `numbered: true`，沿用原始选择，不传 `alternate`。已保存的同名视频会阻止重复转存。提交前再次核对整季编号、选中文件和本地目录，仅保存指定的一集。创建独立 STRM 和 NFO，保留原 NFO，不拷贝到其他网盘。
4. 用 `status` 回查时只传剧名、季、集。新版本不会附带外部字幕，需单独核验内嵌轨或画面。索引等待期间可使用支持编号 MKV 的新版 iOS 客户端打开 OpenList 卡片。只有新来源与入口链接匹配后才确认索引。不要因超时、拒绝或来源不确定而重提。

## 核对字幕和查找候选

在 Code Mode 中使用 `media_check` 的 `subtitles` 意图，传 `query`、`season` 和 `episode`。同集有多个来源时，先根据用户选定的版本提供准确的 `sourceId`。未选择或来源已变化时返回 `review_existing`，不代选。普通查库不读取字幕正文。

仅核对 Emby 时可选 `provider: "emby"`。用户明确要求搜字幕时省略 provider，加上 `searchSubtitles: true`。确认唯一剧集和 TMDB 编号后，使用巡影的 `subtitle_search` 按季集查找。Emby 未收录该集时仍可以查找候选。查库失败、身份冲突或指定版本已失效时停止。候选数量和样本语言不代表适配程度，查询不会下载候选、覆盖文件或提交转存。

Emby 的 `emby_item` 在传入季集和 `verifySubtitles: true` 时，只读取选定来源的外挂文本轨。使用已配置的 Emby 地址，拒绝重定向，单轨 SRT 导出上限 4,000,000 字节，最多检查前 12 条外挂轨，与视频头检查共用 12 秒。正文和摘要值留在本机，不进入模型回复。内嵌、图片字幕和画面内文字不做文本核验。

- `results.selectedSubtitles` 分别给出全部轨数、外挂轨数和未能核验的外挂轨数。按 SRT 导出字节分组，保留索引，不删除或合并原文件。相同导出可能有不同的 ASS 样式。
- `groups` 提供时间码数量、格式为 `HH:MM:SS.mmm` 的开始和结束时间、含汉字条数和没有独立时间码的文本段数量。没有片长时返回 `unknown`。时间码在片长内不证明逐句同步，出现汉字不能确认简繁、语种或翻译质量。
- `results.subtitleSearch` 单独报告巡影查询。缺少服务、部分结果、没有候选各有对应状态。不可将未检查的轨道或未完成的查询解释为没有字幕。

在下方的 `check-emby-versions.mjs` 验收命令前加上 `THEBE_CHECK_SUBTITLES=1`，可逐版检查通过视频头核验的来源，核对外挂轨索引和分组。遇到未能核验的外挂轨会失败。命令不调用巡影。

## 多个目标与编号版本

查询具体某集时，`media_check` 通过 `emby_item` 的 `verifyStream=true` 检查 Emby 静态流。普通片名搜索和整季缺集统计不会读视频。每版只请求前 4 KiB，共用 12 秒预算。核对 206、字节范围、已知文件大小与容器头，默认不跟随跳转，不上报播放进度。视频头通过也不能证明 App 已解码。超时、无权限、重定向、格式不明或不支持 Range 时只说明当前路线未通过。

如果 App 通过同一台主机上的 OpenStrm 反向代理播放，可为 Core 设置 `THEBE_EMBY_STREAM_PORT`。只填写已确认代理同一个 Emby 库的受信端口。查库仍用原端口，只有静态流请求会把 Emby 认证头发给代理。代理跳到网盘时，在 `THEBE_EMBY_STREAM_HOSTS` 中填写经核对的完整 CDN 主机名，用逗号分隔，不支持通配符。只跟随一次使用默认端口的 HTTPS 跳转，不转发认证头或 Cookie。未配置或域名变更时返回 `redirect`，不能据此推断网盘原件失效。

全部来源未通过时返回 `stream_unconfirmed`，保留库内信息但不给卡片。部分通过时返回 `alternate_versions`，只给检查通过的 `versionCards`，按来源 ID 对应，不能按数组下标选。不要把读取失败当作缺集，不自动转存或覆盖已有版本。

Emby 的分季列表可能省略其他版本。查到单集时，Core 另读该集详情，分别列出每版的视频尺寸和字幕轨，缺少视频尺寸时不从文件名推断。遇到合并媒体库导致的剧集 ID 差异时，还需核对两边剧名、已知年份和至少一个相同的 TMDB、TVDB 或 IMDb 标识。标识冲突时停止选版。

用户想切换已入库的版本时，只查库。若同一集在 Emby 有多份来源，且每份都有唯一的来源 ID，即使全部通过视频头检查也只返回 `alternate_versions` 和各自的 `results.versionCards`，避免通用卡片打开默认版。明确选定后按原来的来源 ID 匹配，只发对应的一张卡片。旧版 App 可能忽略 `source_id`，需要升级客户端才能指定版本。来源已失效或无法区分版本时请用户重新选择，不发默认卡片，不重新转存。

`media_check` 的 `library` 分集请求支持四种互斥的选版方式。Core 每次重新查库和检查视频头，成功时只返回一张绑定来源的 Emby 卡片。来源编号取自此前卡片的 `source_id` 或本集查询的 `versions[].sourceId`。不要用排序位置作为编号。

- 用户指明某一版时传 `sourceId`。这版检查失败时返回 `stream_unconfirmed`，即使另一版通过也不自动切换。
- 用户指定画面宽度时传 `videoWidth`，单位为像素。只按服务器报告的实际宽度匹配，缺失或多份匹配时请用户确认版本，不根据文件名推断。
- 用户接受排除当前版后的任意其他版时传 `switchFrom`，值为当前来源编号。没有其他来源通过检查时返回 `no_other_verified_version`。当前版不明确时先询问。
- 用户接受任意一版时传 `anyVerified: true`。按 Emby 本次返回的顺序取首个视频头通过的版本。若 Emby 缺集且用户没有限定服务，仍可核对已有的 OpenList 入口。

想看有可用外挂字幕的版本时，给 `library` 分集请求加 `requireExternalSubtitles: true`，可以同时使用上面一种选版条件。比如「给我找《万神殿》第一季第七集有可用外挂字幕的版本」。Core 只在符合条件且视频头可读的来源中，按 Emby 顺序核对同一来源的字幕导出。找到第一份时间在片长内、没有未定时文本块的外挂就停止。卡片绑定该来源，`selectedSubtitles.verifiedExternal` 给出可核对的轨道编号、条数与起止时间。语言、对白同步和译文质量仍需另验，播放器沿用自己的选轨设置。

符合条件的可读版本均未列出外挂时返回 `no_external_subtitles`，有外挂但无法核实导出或时间范围时返回 `subtitle_unconfirmed`。这两种情况都不发卡片，不会放宽条件自动重试。指定或排除的来源已消失时，返回 `review_existing`，不会改走其他入口。选版不会查找新资源或转存。视频头通过只能证明读取到了可识别的字节，实际解码需在客户端验证。

运行上面的验收命令时，加上 `THEBE_CHECK_SELECTION=1` 可逐版复查指定、排除和任意选版，以及服务器返回的每种画面宽度。脚本会多次读取同一集，分别核对播放卡片、来源编号和对应字幕轨数量。可与 `THEBE_CHECK_SUBTITLES=1` 一起使用。

单目标的已有配置可继续使用。多目标时将公共服务地址、授权、工作目录和转存目录留在顶层，将每个目标的 `title`、`tmdbId`、`seriesId`、`seasonId`、`season`、`episodes`、`local` 移入 `targets` 数组中的独立对象。每个对象按需设置 `embyFolder`。逐个挂载对应季目录。相同剧名、季、集不能分给两个目标。未获授权的集号返回 `outside_scope`。

仅在允许使用其他版本时，给该目标设置 `numberedRelease`。其中 `directory` 必须为剧名紧接四位年份和“全N集”，`count` 为 1 至 99 的集数，`suffix` 为两位集号之后的完整后缀，包含起始点号和末尾的 `.mp4`。来源标题和分享内目录必须完全相同。核对从 01 到 N 的全部视频，一个集号只有一份。缺集、片尾合集、额外版本或同名云端文件都会阻止自动提交。只保存选定的单个文件。

该模式会创建独立的 `Thebe.SxxExx.strm` 和同名 NFO。NFO 只取已有描述和标识，排除旧编码的流信息。文件名不能证明字幕存在，需检查实际画面。OpenList 单视频卡片以零作为外挂字幕大小参与摘要计算。旧版客户端只支持配对字幕的 MKV，需升级后再使用 MP4 卡片。

单集只有一个版本通过视频头检查，或新增版已按来源匹配时，`results.selectedSubtitles` 给出该来源的 `sourceId` 和 `listedTracks`。零轨只表示 Emby 未列出可选择的字幕轨。硬字幕需要查看画面，`burnedIn` 保持 `unverified`。其他版本的外挂字幕不会自动适用于当前版本。

## 为已入库的一集新增版本

仅在用户明确要求新增一版时使用 `media_check` 的 `intent=alternate`。传入剧名、季号和集号，省略 `provider`。普通查库、切换版本和补集都不会触发这条路径。连接超时、未授权、未确认的跳转或缺集时停止。只有每一版的检查结果均为 `header_verified`、`unknown_header` 或 `size_mismatch` 时，Core 才继续预览。

在设置了 `numberedRelease` 和 `embyFolder` 的目标中，用 `alternateEpisodes` 列出允许新增版本的集号，必须是 `episodes` 的子集。Emby 主入口须对应本季目录里的 STRM，单集须有 TVDB 或 IMDb 标识和 1 至 9 个可区分的来源。合并集不适用。连接器根据该集的名称与标识生成独立 NFO，保留旧视频、入口和字幕。

1. 预览与提交均保留 `alternate: true`。核对预览中的条目 ID、已有版本数、目标盘、单个文件和大小。审批后沿用同一份 `selection`。提交及发布前再次比对旧来源和目录，发现变化就停下核对。
2. 用 `status` 回查。只在新入口的摘要与记录一致，且 Emby 有唯一匹配该链接的新来源时确认入库。原来的来源不能证明新增成功。等待入库时可用已复核的 OpenList 卡片。
3. 入库后用相同的 `alternate` 请求回查。通过视频头检查后，卡片的 `source_id` 指向新增版。重复请求复用回执，每个目标集只允许一次提交。字幕轨和画面中的硬字幕需要分别核实。

## 在私有网络部署

Core 包含 `scripts/episode-repair/`，连接器单独运行。基础模式需要 Python 3.11+ 和 requests。自动查源还需能导入已部署的 [quark-auto-save](https://github.com/Cp0204/quark-auto-save) 的 Python 模块。可使用自己的 QAS 镜像并指定 `PYTHONPATH=/app`。按实际版本固定镜像，变更后重新验证。不要将 Docker 套接字挂入容器。

- 将整个 `scripts/episode-repair/` 只读挂载为 `/repair`，以 `python -B /repair/server.py` 启动。只连接 Core 的私有网络，服务别名为 `episodes`，不要发布主机端口。
- 仅挂载授权的季目录，单目标可用 `/season`，另挂独立的持久目录到 `/state`。两者都需要写权限和硬链接支持。不要让自动清理任务管理这个目录，否则下次同步可能删除新入口。
- 发布前核对两个容器内的实际用户和组。连接器创建文件时请求 `0640`，最终权限还受 umask 和 NAS ACL 影响。可以让新文件继承季目录的媒体组，给 Emby 该组的目录遍历和文件读取权限。配置和回执继续仅限连接器。不要公开 STRM 或给整个库递归改权限。
- 将独立配置只读挂载为 `/run/episodes.json`，仅服务账号可读。配置不要进仓库、镜像、提示词或日志。
- 默认不启用转存。只在连接器获准查找和保存资源时提供下面的可选字段。没有配置时缺文件返回 `need_source`。

| 配置字段                       | 值                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `key`                          | 独立随机密钥，至少 32 字符                                                                    |
| `title`、`tmdbId`              | Emby 里的剧名和数字 TMDB ID                                                                   |
| `seriesId`、`seasonId`、`user` | Emby 剧集、季和用户 ID 字符串                                                                 |
| `season`、`episodes`           | 正整数季号和允许处理的正整数集号数组                                                          |
| `emby`、`embyKey`              | Emby 服务器根地址，不含 /emby，以及能读取该库并通知刷新的凭据                                 |
| `local`、`state`               | 容器内的季目录和持久状态目录                                                                  |
| `embyFolder`                   | 可选，Emby 看到的实际季目录绝对路径，不带末尾斜杠                                             |
| `openlist`、`openlistKey`      | OpenList 根地址与只读凭据。仅使用 fs/list 和 fs/get                                           |
| `player`、`provider`、`folder` | 播放器可达的 OpenList 根地址、盘名与已存在的 OpenList 目录绝对路径                            |
| `cdnHosts`                     | 可选，允许探测的 CDN 域名数组，逐项精确匹配                                                   |
| `subtitleLanguage`             | 可选，已确认简体或繁体中文时可设为 zh，缺省保留同名 .srt                                      |
| `url`、`headers`               | 可选，OpenStrm MCP 地址及只读认证头                                                           |
| `quarkConfig`、`quarkFolder`   | 可选，只读挂载的单账号 QAS 配置和夸克上已有的目标目录，必须和 OpenList 的 folder 指向同一位置 |

在 Core 工作区的私有 MCP 配置中添加名为 `episodes` 的服务器，地址为 `http://episodes:9082/mcp`，认证头为独立的 Bearer 密钥。将 `exposure` 设为 `codemode`，基础版的 `readTools` 只列 `preview` 和 `status`。启用补字幕时按上文添加两个只读工具。用 `thebe mcp tools` 确认 `apply` 和 `subtitle_apply` 均标为 `confirm`。

## 运行和对账

在装好依赖的源码目录，用 Node 24 和已有的 `THEBE_EMBY_BASE_URL`、`THEBE_EMBY_USER_ID`、`THEBE_EMBY_API_KEY` 运行 `node --experimental-transform-types scripts/check-emby-versions.mjs "$title" "$season" "$episode" "$count"`。第四个参数是从 Emby 单集详情独立确认的版本数。可追加第五个参数表示预期通过视频头检查的版本数，默认全部通过。此命令只读核对选版卡片、视频头、尺寸和字幕轨数量，不转存或播放。

用 `python -B /repair/server.py --verify-published` 在同一连接器容器内只读检查有回执的目标。检查会独立核对原盘视频、本地 STRM、配套字幕或描述信息，再查 Emby 索引。Emby 改写 NFO 时，季集和至少一个已有 TVDB 或 IMDb 标识必须匹配，不能有冲突。无回执可查或文件核对失败时命令返回非零。索引延迟单独报告为 `indexed=false`。命令不转存、不写文件、不刷新媒体库。

自动定位并发布同名 MKV 和 SRT 后，从仓库根目录对单集做只读验收。检查要求自动定位的回执、原盘文件、本地入口、唯一匹配的 Emby 来源、外挂字幕路径与导出内容、再次查询的状态全部一致。逐集预配置、仍在等待索引或字幕未确认时返回非零。

这项验收还要求 Emby 已读出视频宽度和原文件大小，静态流直接返回 HTTP 206，前 4096 字节与原盘相同。不会跟随 Emby 重定向。若返回 `video_probe_pending`，待媒体分析完成后重新检查。刚入库时的字幕轨序号可能变化。

```sh
docker exec -i "$connector" python -B - "$title" "$season" "$episode" < tests/agent/orchestration/verify-episode-pair.py
```

若 Emby 已列出该集却只返回本地 STRM 路径，检查日志中的 `FetchShortcutPath` 和 `Permission denied`。以 Emby 服务账号核对这两个新文件的读取权限。修正后回查原回执，必要时仅刷新该集，避免重复提交。

- 普通查库用 `media_check` 的 `library` 意图。明确要求补集时用 `repair`，传纯剧名 `query`、`season` 和 `episode`。只在完整查库确认缺集后调用预览。预览不写媒体文件。
- 核对文件名、大小、盘、季和集号。获得批准后将原样的 `selection` 与 `title`、`season`、`episode` 交给 `mcp__episodes__apply`。预览十分钟有效，重启即失效。服务端先独占创建操作记录，再执行写入。
- 提交返回 `accepted` 或用户问上次处理结果时，用 `media_check` 的 `receipt` 意图，只传剧名、季和集号。它不查分享、不预览、不提交。每次状态查询最多等待写入信号 8 秒。只有收到明确的写入阶段和 1 至 6 秒的建议间隔，才按此间隔再查一次。没有回执会返回 `no_receipt`，库里有旧版也不能证明新版本已经写入。
- 重启、超时、拒绝或 `reconcile` 时不要重新下单。先核对原盘、目录、已有操作记录和 Emby。确实未发生写入时才由管理员归档该条记录并重新预览。
- 收到 `source_ready` 表示已重新验证原盘视频、本地入口和对应的字幕或 NFO，Emby 仍在索引。直接返回 OpenList 的 `libraryCard`，无需重试。卡片带目录名和文件信息的截短摘要，便于客户端逐层匹配。摘要不加密，也不授予读取权限。iOS 需要能看到相同目录的 OpenList 连接，最多支持五层目录。
- 回执为 `indexed` 时，每个版本都要核对本地 STRM 摘要和 Emby 实际播放链接。`receipt` 继续核对视频头，只返回带对应 `source_id` 的卡片。即使只有一个版本，缺少来源编号也不会发卡片。升级时请同步更新连接器和 Core。新连接器会重新读取原盘来核对没有入口摘要的旧回执，不改写历史记录。
- 同名配对的 `cues` 是保存时的字幕条数。只有 `results.repair.pairedSubtitle.status=indexed` 才确认对应轨已入库。连接器先核对本地字幕摘要，再核对 `embyFolder` 下唯一匹配的外挂文本轨和导出的 SRT 内容，忽略换行格式和首尾空白。Core 回读相同版本并检查该轨编号和外挂标记。未配置 `embyFolder`、导出不一致或轨道未确认时返回 `unconfirmed`，视频仍可独立验证。在 iOS 用相同的 Emby 连接核验播放、字幕选择和时间轴。
