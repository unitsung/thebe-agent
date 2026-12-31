# Core 版本规则

本轮任务和验收进度统一维护在 [Agent 与 Relay 路线图](ROADMAP.md)。

开发期间保持已发布版本号（当前为 `0.2.0`）。未经用户明确要求，不提前升版、不打标签、不发布或部署。联调按源码提交与构建摘要区分同号版本。

每次发布只增加 `0.0.1`，即主版本和次版本保持不变，补丁号加一。例如 `0.2.0` → `0.2.1`，下一次为 `0.2.2`。只有用户明确要求时才调整主版本或次版本。

以最新已发布的正式标签为基准。同一候选版的修订、重建和重新验收沿用原版本号。未发布的分支和本地构建不作为下一次递增的基准。

拉取完整标签后运行 `node scripts/check-release-version.mjs`。`prepared=true` 表示当前工作区已准备好补丁号。手动改清单不会自动打标签，等对应正式标签发布后再创建下一版。见[发版流程](docs/DEPLOYMENT.md#10-release-smoke-test-and-the-release-gate)。

发布前核对 `package.json`、`package-lock.json` 的两个根版本字段、`.release-please-manifest.json`、镜像标签、发行包名、`/v1/health` 和 Relay 联合验收记录。保留历史发布和回退版本。
