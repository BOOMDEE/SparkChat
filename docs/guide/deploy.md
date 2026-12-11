# 部署应用

SparkChat 应用本身使用根目录的 `wrangler.jsonc` 和现有 GitHub Actions，目标是 Cloudflare Workers，不是 Pages。应用 Worker 使用 D1 数据库 `sparkchat` 和私有 R2 bucket `sparkchat-media`；请勿用本文档站的配置替代它。

正式应用发布只能从 `main` 手动触发已有的部署 workflow。需要配置：

- `CLOUDFLARE_API_TOKEN`：部署 Worker、应用远程 D1 migration。
- `CLOUDFLARE_ACCOUNT_ID`：Cloudflare 账户 ID，可作为 secret 或 variable。
- `D1_DATABASE_ID`：应用 D1 数据库 ID，可作为 secret 或 variable。

发布前请确认目标账户、D1 和私有 R2。仓库文件本身不代表资源或凭据已配置，也不代表已上线。

本页只讲应用 Worker。文档站使用 `docs/wrangler.jsonc` 和独立 workflow，二者不共享应用的 D1/R2/OAuth 配置。
