# 贡献指南 | Contributing

感谢你关注 SparkChat。项目当前是 **0.2.0 Cloudflare 原生可运行预览**，不是稳定发行版。提交改动前，请先阅读 [`README.md`](README.md)、[`AGENTS.md`](AGENTS.md)、[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) 和 [`SECURITY.md`](SECURITY.md)。仓库目前没有经确认的远端 PR/讨论地址；请保持改动聚焦并如实报告验证结果。

## 产品与架构边界

SparkChat 是自托管、单服务器聊天应用，不支持跨服务器好友或联邦。当前运行架构为 Cloudflare Workers + D1 + 私有 R2 + Workers Static Assets，前端使用 React 19/Vite。不要恢复 Express、SQLite、本地上传目录或 Docker 部署路径。

核心规则包括：SparkChat ID、Nickname 和 Password 由用户自选；SparkCall 用户名是独立资料字段；资料字段和私信/好友请求/群邀请分别控制；屏蔽优先；群组必须接受邀请后才能加入；文件和消息分开存储，以 `file<...>` 引用关联；界面支持简体中文与英文。

不要擅自加入跨服聊天、管理员绕过隐私、外链抓取/预览、原始 HTML 消息渲染、公开 R2 文件、跟踪分析或其他未经批准的云服务。修改现有端到端加密协议或安全边界时，必须同步更新 `SECURITY.md`、数据格式说明和密码学/权限测试；不得作出绝对安全承诺。

## 本地开发

要求 Node.js 22.12+ 与 pnpm 11.25+。首次安装及运行：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 构建前端、应用本地 D1 migration，再启动 Wrangler Worker（默认 `127.0.0.1:8787`）与 Vite（默认 `localhost:5173`）。首次 migration 可能需要在本地终端确认；该操作只使用 `.wrangler/` 本地模拟状态。Vite 代理 `/api` 到 Wrangler Worker。

常用检查：

```bash
pnpm db:local:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm quality
pnpm exec wrangler deploy --dry-run
```

测试在 Cloudflare Workers runtime 中运行，使用隔离的 D1/R2 binding 和虚构数据；不得读取真实账号、消息、秘密或生产数据。不要将 `.wrangler/`、`.dev.vars`、`.env`、数据库文件、上传文件或构建输出提交到仓库。

## 数据库和媒体变更

1. D1 schema 变更放在新的 `migrations/NNNN_*.sql` 文件中。不可重写已经应用到任何真实环境的 migration；应新增向前迁移并说明回滚/备份考虑。
2. D1 的写操作优先使用参数化语句与 `batch()` 事务；对并发唯一性、限额和引用完整性添加数据库约束/触发器并在 Miniflare 测试覆盖。
3. 媒体字节只存私有 R2；D1 上传前先将新列 `upload_state` 设为 `uploading`，并保存随机对象键和授权所需元数据。multipart 必须在解析前按流限制到 20 MiB + 64 KiB。不要加公共 bucket URL。修改上传/下载/删除时，测试对象所有权、消息引用、会话成员、屏蔽状态、R2/D1 失败重试和过期 reservation 清理。
4. 不得将真实 Cloudflare 资源 ID、API token、个人数据或生产环境配置写入代码、测试、截图、日志、workflow 输出或提交。

## GitHub Actions 部署

`.github/workflows/test.yml` 在 Pull Request 和 `main` 推送上运行 `pnpm quality`、Wrangler 配置校验与 dry-run；PR 预览 workflow 上传 7 天构建产物。生产部署 workflow 仅支持从 `main` 手动触发，先预检 Cloudflare API token、account ID 和 `D1_DATABASE_ID`，再应用远程 D1 migration 并发布 Worker；推送不会自动部署。Cloudflare token 仅提供给预检、远程迁移和部署步骤，依赖安装、测试、构建及 dry-run 不得接触 token。第三方 Actions 固定到完整 commit SHA。启用发布需由仓库维护者在 GitHub Actions 配置上述变量/secret，并在 Cloudflare 预先创建名称匹配的 D1 `sparkchat` 与私有 R2 `sparkchat-media`。不要在测试或本地开发中调用真实远程部署。

## 贡献检查表

1. 改动聚焦并便于审查；修改 API、数据格式、默认隐私或权限前，写清用户影响和兼容/迁移方案。
2. 新界面文案放入 `src/client/i18n.ts`，覆盖中英文或保留安全回退；不要在组件内硬编码可见文案。
3. 权限必须由 Worker API 校验。新增功能需覆盖正常、拒绝、屏蔽、隐私边界、无效输入和失败路径。
4. 用户可见行为改变时同步更新 README、安全说明和相关测试，不要把规划项写成已实现。
5. 提交前运行上述检查，执行 `git diff --check`（若工作副本有 Git 元数据），检查 `git status` 和锁文件；不要提交 `.env`、`.dev.vars`、D1 数据、Wrangler 状态、R2 文件、凭据或构建产物。
6. SparkChat 使用 Apache-2.0，版权署名尹嘉骐。未经授权不要引入第三方资源或移除许可证声明。
7. Git 提交标题使用英文 Conventional Commit 格式：`type(scope): concise summary`，scope 可省略；例如 `feat: add group member controls`。

## 安全问题

不要在公开讨论或提交中披露可利用漏洞、有效凭据、私人消息或生产数据。私下报告渠道尚未配置；公开仓库前由维护者补齐并验证 `SECURITY.md` 的报告方式。

---

## English

Thanks for your interest in SparkChat. The project is a **0.2.0 runnable Cloudflare-native preview**, not a stable release. Before contributing, read [`README.md`](README.md), [`AGENTS.md`](AGENTS.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and [`SECURITY.md`](SECURITY.md). No verified remote PR/discussion destination is configured; keep changes focused and report checks honestly.

### Product and architecture boundaries

SparkChat is a self-hosted, single-server chat application. Federation and cross-server friends are out of scope. The current runtime is Cloudflare Workers + D1 + private R2 + Workers Static Assets; the frontend uses React 19/Vite. Do not restore Express, SQLite, a local upload directory, or Docker deployment paths.

Core rules include user-chosen SparkChat IDs, nicknames, and passwords; a separate SparkCall username; independent controls for profile fields, direct messages, friend requests, and group invitations; block precedence; explicit acceptance before joining groups; separate file/message storage linked with `file<...>`; and Simplified Chinese/English UI.

Do not add cross-server chat, admin privacy bypasses, remote URL fetching/previews, raw HTML messages, public R2 files, tracking analytics, or another cloud service without approval. Changes to the existing end-to-end encryption protocol or security boundaries must update `SECURITY.md`, data-format documentation, and cryptographic/authorization tests; never make absolute-security claims.

### Local development

Requires Node.js 22.12+ and pnpm 11.25+:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` builds the frontend, applies local D1 migrations, and starts a Wrangler Worker (default `127.0.0.1:8787`) with Vite (default `localhost:5173`). Wrangler may ask for confirmation on the first local migration; it uses only simulated state under `.wrangler/`. Vite proxies `/api` to the Worker.

Run checks with:

```bash
pnpm db:local:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm quality
pnpm exec wrangler deploy --dry-run
```

Tests run in the Cloudflare Workers runtime with isolated D1/R2 bindings and fictional data. Never read real accounts, messages, secrets, or production data. Do not commit `.wrangler/`, `.dev.vars`, `.env`, database files, uploads, or build output.

### Database and media changes

1. Add D1 schema changes as new `migrations/NNNN_*.sql` files. Never rewrite a migration applied to a real environment; add a forward migration and describe rollback/backup considerations.
2. Prefer parameterized statements and D1 `batch()` transactions. Cover concurrency, uniqueness, limits, and referential integrity with database constraints/triggers and Miniflare tests.
3. Store media bytes only in private R2. D1 first sets the new `upload_state` column to `uploading` with a random object key and authorization metadata. Multipart bodies must be byte-counted while streaming and capped at 20 MiB plus 64 KiB before parsing. Do not add public bucket URLs. Upload/download/delete changes must test object ownership, message references, conversation members, blocks, R2/D1 failure retries, and stale-reservation cleanup.
4. Never put real Cloudflare resource IDs, API tokens, personal data, or production configuration in code, tests, screenshots, logs, workflow output, or commits.

### GitHub Actions deployment

`.github/workflows/test.yml` runs `pnpm quality`, Wrangler config validation, and a dry-run on pull requests and pushes to `main`; a separate preview workflow uploads a build artifact for seven days. Production deployment is available only through a manual workflow dispatch from `main`; it preflights the Cloudflare API token, account ID, and `D1_DATABASE_ID`, then applies remote D1 migrations before deploying the Worker. Pushes do not deploy. The Cloudflare token is limited to preflight, remote-migration, and deploy steps; dependency installation, tests, build, and dry-run must not have access to it. Third-party Actions are pinned to full commit SHAs. Enabling deployment requires maintainers to configure these GitHub Actions secrets/variables and create matching Cloudflare resources: D1 `sparkchat` and private R2 `sparkchat-media`. Do not call remote deployment from tests or routine local development.

### Contribution checklist

1. Keep changes focused and reviewable. Explain user impact and migration/compatibility before changing APIs, data formats, privacy defaults, or permissions.
2. Put new user-facing strings in `src/client/i18n.ts`; cover both languages or preserve safe fallback. Do not hard-code UI copy in components.
3. Enforce permissions in Worker APIs. Add positive, denial, blocking, privacy-boundary, invalid-input, and failure-path tests for new behavior.
4. Update README/security notes/tests for user-visible changes. Do not describe roadmap items as implemented.
5. Run the checks above and `git diff --check` (if Git metadata exists); inspect `git status` and the lockfile. Never commit `.env`, `.dev.vars`, D1 state, Wrangler state, R2 files, credentials, or build output.
6. SparkChat is Apache-2.0, copyright 尹嘉骐. Do not add unlicensed third-party assets or remove license notices.
7. Use English Conventional Commit titles in the form `type(scope): concise summary`; scope is optional, e.g. `feat: add group member controls`.

Do not publish exploitable vulnerabilities, working credentials, private messages, or production data in public discussions or commits. A private reporting channel is not configured; maintainers must add and verify one in `SECURITY.md` before making the repository public.
