# Thebe NAS Agent Capability Scope (`thebe-core`)

本文档定义自托管 Thebe Agent 的服务端能力边界。Core 提供 NAS 能力与 HTTP/MCP 接口；公开 Web 仅作为 Lite Admin 管理 Core，不提供聊天、媒体或下载等 App 面向用户的工作流。

---

## 一、应当具备的核心 NAS 能力（In Scope）

1. **存储、文件与产物协作**
   - 统一封装 OpenList / WebDAV / SMB / 本地 `outputs` 目录浏览、建目录、清理与文本/HTML 产物在线预览。
   - 通过 DSH 原生 `@deepseek-ai/dsh-office-kit` / `dsh-tool-document` 或一键安装的 Octop `office-documents`、Anthropic `pptx`/`docx`/`xlsx`/`pdf` 官方技能，将运维巡检、下载周报、媒体库存导出为标准 Office 文档并支持直接下载预览。
2. **媒体与下载自动化管线**
   - 整合 Prowlarr 资源检索、qBittorrent / Aria2 下载队列管理，以及 CloudSaver / AutoBangumi / QMediaSync / Quark Auto Save / Radarr / Sonarr / Seerr 等自用服务编排。
   - 联动 Emby / Jellyfin / Immich / Navidrome 进行资料库检索、刮削刷新、音视频字幕轨检查（`media_subtitle_tracks`）、歌词检索（`navidrome_lyrics_search`）与 STRM 修复。
3. **容器、基础设施与运维诊断**
   - 通过 Arcane API 或 Docker Engine 执行容器生命周期操作（`start` / `stop` / `restart` / 资源统计 / 实时日志 / 悬空镜像清理），并整合 Proxmox VE、Portainer Stacks、Beszel、UniFi Network、Pi-hole 与 AdGuard Home 巡检与控制。
   - 支持核心配置热保存（服务集成 / 事件监控源 / 自主策略 / 模型引擎）以及显式授权的 Core 优雅重启（`POST /v1/system/restart`）。
4. **Superagent 长期目标与多代理协同**
   - 通过 Mandate 工单实现多轮自主推进、预算控制、Eval 候选审阅、子代理分工与人工接管点（Attention / 权限审批 / 入库落点选择）。
5. **运行时特性与可扩展插件体系**
   - 支持 **DSH（`0.2.3-alpha.4`）** 与 **Pi（`^1.8.0`）** 双引擎切换：DSH 原生支持 `tool-registry-ptc`（`run_code`）、`dsh-office-kit`、多厂商模型路由与 `@deepseek-ai/dsh-official-bundles` 官方组合包/连接器；Pi 支持 **Code Mode（`codemode` `on` / `only`）** 沙盒工具编排及 **Pi PackageManager** 社区包管理。
6. **受控审计终端**
   - 在 `THEBE_REMOTE_BASH_ALLOWED`、`THEBE_SANDBOX` 与高危命令拦截+审计哈希框架内，提供有限度的运维检查执行通道。

---

## 二、不应纳入的功能（Out of Scope / Guardrails）

1. **无约束的 Root Shell 与全网 SSH 凭据代理**
   - 不做通用多主机 SSH 跳板机或 root 免密交互 TTY；所有命令必须经过会话隔离、高危命令拦截（`shellGuard`）与哈希审计。
2. **宿主操作系统内核、BIOS、引导与底层分区/RAID 直接修改**
   - NAS 底层磁盘阵列组建、ZFS/Btrfs 格式化、引导分区修改与固件刷写属于硬件/宿主机面板（如 Unraid / TrueNAS / DSM 原生控制台）职责，不应由 AI 工具链直接篡改。
3. **多租户公网 SaaS 账户系统与开放计费体系**
   - Thebe Agent 面向家庭/个人私有 NAS 所有者设计（单机持有者模型 + 设备配对 / 本地 Token / 受限 `/mcp` OAuth Scope），不内置多租户商业注册/计费中心。
4. **高频交易、量化套利或高风险资金操作**
   - 与 NAS 家庭数据、媒体、私有自动化无关的金融交易类功能容易带来不可逆资金风险，不予内置。
5. **反爬破解、验证码绕过或隐私未授权抓取**
   - 不提供绕过 CAPTCHA、Cloudflare Turnstile 或破解付费墙的工具或内置插件；仅通过合法自部署服务与公开元数据进行集成。
6. **默认免鉴权裸奔公网暴露**
   - 不提供关闭 Host Allowlist 与 Token 校验后一键公网暴露的快捷开关；公网访问仍需反向代理、TLS 与明确 `ALLOWED_HOSTS` 白名单。
