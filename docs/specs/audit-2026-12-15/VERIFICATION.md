# Audit 2026-12-15 执行与验收记录

2026-12-16 在本地 `dev` 从交接提交 `1e71d30` 继续，验收代码为 `000c27f`。前置 C13 和 W02 分别为 `c0d5b74` 和 `e6925c6`。C01–C15 与 W01–W09 均已提交。D01–D06 等待 DSH 去留决定，未改动 `src/adapters/dsh/`。未推送、部署或移除外部工作树。

## 依赖升级复验 · 2026-12-16

**独立包审计阻塞已解决。** 提交 `220c577` 升级 9 个生产依赖和 13 个开发依赖，统一使用 `semver@7.8.6`。Node 类型跟随 CI 24.x。DSH SDK 保持 `0.2.3-alpha.4`，npm 的 latest 标签指向更旧的版本。

- `npm ci` 干净安装成功。针对打包、Shell 解析器、Pi、MCP、OAuth 和 Web 的 209 项测试全部通过。
- `bash scripts/check-release.sh` 通过。类型、lint、格式和构建检查成功，2180 项测试通过、5 项外部联调跳过，9/9 冒烟通过。
- `npm run check:pack` 退出 0。独立安装、DSH SDK 握手、9 项冒烟和生产依赖审计通过。`npm audit` 包括开发依赖在内报告 0 个漏洞。
- 浏览器连接隔离的本地 Core，登录、维护开关、预算、Eval、Agent 和权限回读、审计页均通过。日志见工作区 `.build/verification/deps-1216/`。

以下为升级前 `000c27f` 的验收快照。

## 逐卡结果

各卡均通过双项目类型检查、oxlint、构建和提交钩子。表内数字为定向 Vitest 文件数与测试数，均零失败、零跳过。基线为上一行提交，首行基线为 `1e71d30`。各次红灯和最终运行日志位于工作区 `.build/verification/audit-1215/`，按 `编号-red.log` 和 `编号.log` 命名。W03 的存储异常另见 `W03-storage-red.log`。

| 卡片                | 提交      | 文件 / 测试 | 修复前复现                                                   | 验收证据                                                                                                                                                                                                                        |
| ------------------- | --------- | ----------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [C15](tasks/C15.md) | `40aab37` | 6 / 91      | 路由与字段缺失，三个 App 模块依赖 Pi 配置                    | AC1 补录 73 个操作，生成文档共 222 个路径、263 个操作。检查路由字面量、路径分段、指定方法、状态码及 JSON 与 SSE 响应。AC2 修订权限、工具发现、Skill 编辑与阈值文档。AC3 架构测试覆盖 MCP 交付层，用户配置迁到 App，清理空目录。 |
| [W03](tasks/W03.md) | `9ba2aeb` | 3 / 10      | 请求状态码丢失，401 被降级，受限存储抛 SecurityError         | AC1 验证 401、409、503 的状态和错误码及 no-store。AC2 失效会话退出，重登后可发码。AC3 拒绝存储时仍能渲染，登录前可切换语言。                                                                                                    |
| [W04](tasks/W04.md) | `a780e5a` | 7 / 45      | 首个发现未结束时第二个尚未启动，清单缺 removable             | AC1 发现并行且按需执行，发码与普通刷新不依赖工具列表。AC2 离线探测显示失败。AC3 配置来源决定能否移除，验证只读按钮禁用。                                                                                                        |
| [W05](tasks/W05.md) | `caf1b42` | 2 / 12      | 非法日期、冲突的调度方式、越界和小数输入未被拒绝             | AC1 验证调度互斥、合法日期和整数边界。AC2 409 在弹窗内展示并保留草稿。AC3 延迟的 A 读取不会覆盖 B，名为 **new** 的技能仍以 PUT 保存。                                                                                           |
| [W06](tasks/W06.md) | `1f02de1` | 3 / 21      | 错误日期显示 Invalid Date，缺少异常汇总                      | AC1 验证坏时间不清空二维码、OAuth 码到期移除。AC2 区分加载失败和空列表。AC3 展示隔离、来源与推送告警并区分重启方式，未在真实宿主机执行重启。                                                                                    |
| [W07](tasks/W07.md) | `1d9ccf1` | 4 / 25      | 枚举缺中文翻译，忽略浏览器语言，375 px 下操作列被截断        | AC1 四档宽度的两类弹窗、表格和短屏导航通过。AC2 枚举、搜索占位符和默认语言通过测试，浏览器验证内置技能中文状态。                                                                                                                |
| [W08](tasks/W08.md) | `9a38ed1` | 8 / 67      | 临时移除 status 和 configured 译文触发 6 个测试失败          | AC1 覆盖非 JSON、数组、空值、无代码维护错误、语言偏好、间隔边界、OAuth 主机、根路径 Host 与静态资源 HEAD 错误。AC2 恢复字段与译文后全部通过。                                                                                   |
| [W09](tasks/W09.md) | `000c27f` | 10 / 78     | 运维表单模块尚不存在，浏览器发现 React 19 的确认弹窗未初始化 | AC1 维护开关、横幅和写入限制。AC2 预算及评估规则读写与阈值校验。AC3 默认设置、权限二次确认、运行时回显、审计筛选与翻页。AC4 只新增管理表单和只读审计。                                                                          |

W05 卡片给出的下限为 1 分钟。Core 的 `src/agent/schedules/service.ts` 和 [HTTP 文档](../../CORE-PRODUCT-HTTP.md) 均要求 5–525600 分钟，管理端按该范围校验。C15 路由检查使用源码中的路径字面量与分段，并对重点方法和响应做独立断言，无法穷举任意动态构造的路由。

## V01 验收

| 项目                                                            | 结果       | 证据                                                                          |
| --------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------- |
| AC1 `npm test`                                                  | 通过       | 276 文件、2180 项通过，0 失败。MCP 和 Service API 的两个 live 文件共 5 项跳过 |
| AC2 `npm run typecheck`、`npm run lint`、`npm run format:check` | 通过       | 均退出 0，覆盖 Core 和 Web，格式检查 797 个文件                               |
| AC3 `npm run build`                                             | 通过       | 生成 `dist/web/`。打包器报告第三方模块指令警告                                |
| AC3 `bash scripts/check-release.sh --smoke`                     | 参数不支持 | 退出 2。脚本默认执行 smoke，仅支持用 `--no-smoke` 关闭                        |
| AC3 `bash scripts/check-release.sh`                             | 通过       | 按 [部署说明](../../DEPLOYMENT.md) 运行，2180 通过、5 跳过，9/9 smoke 通过    |
| AC4 Chrome 与 Playwright                                        | 通过       | 以下真实 Core 和模拟 API 两组验证                                             |
| `npm run check:pack`                                            | **失败**   | 归档、干净安装、DSH SDK 握手及 9/9 smoke 通过，最后的 npm audit 报两项中危    |

### 浏览器验证范围

- 隔离的本地 Core 使用临时配置、存储与工作目录。打开实际 `/web/`，登录，开启和解除维护，保存预算、Eval 规则、Agent 默认值和权限，并从 Core 读回，加载只读审计页。验证后关闭进程并清理临时目录。
- 桌面 1280 px 和手机 375 px 使用构建出的 Web 资源与受控接口响应。覆盖 401 退出和重登、MCP 发现挂起期间发码、只读删除限制、离线探测、过期码、无效二维码时间、调度冲突与 409 草稿、技能读取乱序、内置停用、运行时切换、绕过权限的取消和确认、维护、预算校验、审计筛选与翻页。
- 375、768、1024、1440 px 检查 Schedules 和 Skills，包含 1024 × 400 短屏。8 组均无页面水平溢出，窄屏可滚动至操作列，弹窗在视口内。证据见 `browser-layout.log`、`browser-375.log`、`browser-1280.log`、`local-core.log` 及同目录截图。
- 未验证真实 APNs、IM 账号、外部 MCP 与服务 API、Docker/NAS 设备、真实运行时切换或宿主机重启。保留 `thebe-agent-spec` 工作树，待所有者确认后再考虑清理。

### 原始发布缺口（已在 `220c577` 解决）

`@earendil-works/pi-coding-agent@1.8.0` 固定了 `semver@7.8.5`，见 [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)。两项中危来自同一条依赖链。完整输出见 `pack.log`。

在临时解包副本设置 `overrides.semver=7.8.6` 并重新解析锁文件，仅 `node_modules/semver` 条目变化。重新安装后生产依赖审计为 0，冒烟 9/9 通过，见 `semver-trial.log`。该试验未改变仓库依赖。建议在独立的依赖修复中纳入覆盖和锁文件，再运行整库回归与 `npm run check:pack`。V01 仅记录证据与缺口。

## 定向命令与改动文件

- C15 · `npx vitest run src/architecture.test.ts src/delivery/http/{openapi,handler,final-spec,settings,usage}.test.ts`
  - `docs/CORE-PRODUCT-HTTP.md`、`package.json`、`src/adapters/pi/config/provider-config.ts`、`src/adapters/pi/runtime.ts`、`src/adapters/pi/session/open-session.ts`、`src/agent/interface.ts`、`src/agent/usage/budget.ts`、`src/app/bootstrap.ts`、`src/app/config/user-config.ts`、`src/app/integrations-config.ts`、`src/app/storage-config.ts`、`src/architecture.test.ts`、`src/delivery/http/openapi.test.ts`、`src/delivery/http/openapi.ts`、`src/delivery/http/router.ts`、`src/delivery/http/routes/usage.ts`
- W03 · `npx vitest run web/tests/{status,api,locale}.test.ts`
  - `web/admin/main.tsx`、`web/admin/shared/api.ts`、`web/admin/shared/locale.tsx`、`web/admin/shared/status.ts`、`web/tests/api.test.ts`、`web/tests/locale.test.ts`、`web/tests/status.test.ts`
- W04 · `npx vitest run src/architecture.test.ts src/adapters/mcp/{registry,config}.test.ts src/delivery/http/extensions.test.ts web/tests/`
  - `src/adapters/mcp/config.ts`、`src/adapters/mcp/registry.test.ts`、`src/adapters/mcp/registry.ts`、`src/agent/extensions/mcp.ts`、`src/agent/extensions/product.ts`、`src/delivery/http/extensions.test.ts`、`src/delivery/http/openapi.ts`、`web/admin/main.tsx`、`web/admin/pages/Connectors.tsx`、`web/admin/pages/Mcp.tsx`、`web/admin/pages/Push.tsx`、`web/admin/shared/locale.tsx`、`web/admin/shared/status.ts`、`web/tests/status.test.ts`
- W05 · `npx vitest run web/tests/schedule-payload.test.ts src/delivery/http/schedules.test.ts`
  - `web/admin/pages/Schedules.tsx`、`web/admin/pages/Skills.tsx`、`web/admin/pages/schedule-payload.ts`、`web/tests/schedule-payload.test.ts`
- W06 · `npx vitest run web/tests/status.test.ts src/delivery/http/devices.test.ts src/delivery/http/oauth/service.test.ts`
  - `web/admin/admin.css`、`web/admin/main.tsx`、`web/admin/pages/Connectors.tsx`、`web/admin/pages/Overview.tsx`、`web/admin/pages/Push.tsx`、`web/admin/shared/status.ts`、`web/admin/shared/types.ts`、`web/tests/status.test.ts`
- W07 · `npx vitest run web/tests/`
  - `web/admin/admin.css`、`web/admin/main.tsx`、`web/admin/pages/Connectors.tsx`、`web/admin/pages/Mcp.tsx`、`web/admin/pages/Push.tsx`、`web/admin/pages/Schedules.tsx`、`web/admin/pages/Skills.tsx`、`web/admin/shared/locale.tsx`、`web/tests/locale.test.ts`
- W08 · `npx vitest run web/tests/ src/architecture.test.ts src/delivery/http/{admin-web,front-door,extensions}.test.ts`
  - `src/delivery/http/admin-web.test.ts`、`web/tests/api.test.ts`、`web/tests/locale.test.ts`、`web/tests/schedule-payload.test.ts`
- W09 · `npx vitest run web/tests/ src/delivery/http/{usage,eval,settings,runtime,audit}.test.ts`
  - `docs/CORE-WEB-TUI.md`、`web/admin/admin.css`、`web/admin/main.tsx`、`web/admin/pages/Audit.tsx`、`web/admin/pages/Operations.tsx`、`web/admin/pages/Overview.tsx`、`web/admin/pages/operations-input.ts`、`web/admin/shared/locale.tsx`、`web/tests/operations.test.ts`
