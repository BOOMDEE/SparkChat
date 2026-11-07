# SparkChat

![状态](https://img.shields.io/badge/status-Cloudflare%20preview-111111)
![自托管](https://img.shields.io/badge/deployment-self--hosted-555555)
![范围](https://img.shields.io/badge/scope-single--server-777777)
![跨服好友](https://img.shields.io/badge/cross--server-friends%20out%20of%20scope-lightgrey)
![运行时](https://img.shields.io/badge/runtime-Cloudflare%20Workers-F38020)
![数据库](https://img.shields.io/badge/database-Cloudflare%20D1-F38020)
![媒体存储](https://img.shields.io/badge/storage-private%20R2-F38020)
![部署](https://img.shields.io/badge/deploy-GitHub%20Actions-2088FF)
![前端](https://img.shields.io/badge/frontend-React%2019-149eca)
![构建](https://img.shields.io/badge/build-Vite%208-646CFF)
![国际化](https://img.shields.io/badge/i18n-简体中文%20%7C%20English-blueviolet)
![Markdown](https://img.shields.io/badge/messages-safe%20Markdown-black)
![许可证](https://img.shields.io/badge/license-Apache--2.0-blue)

**SparkChat 是一个自托管、单服务器范围的聊天应用。**它提供账号注册、好友关系、私聊、必须明确接受的群组邀请、细粒度资料与互动隐私、Markdown 消息、独立文件引用，以及可选的 SparkCall 外部呼叫入口。界面采用黑白极简 Dashboard 风格，内置简体中文和英文。

> **状态：Cloudflare 原生可运行预览（0.2.0），不是稳定发行版或安全审计结论。**代码和 GitHub Actions 工作流已准备；推送到 `main` 只运行验证，不会自动发布。正式发布必须由维护者从 `main` 手动触发 `workflow_dispatch`；仓库文件不证明 Cloudflare 资源或凭据已配置，也不代表任何一次部署成功。尚无账户找回、管理员审核、推送通知、端到端加密、多节点高可用或自动孤立文件清理功能。

## 界面预览

![SparkChat 登录界面](docs/screenshots/login.png)
![SparkChat 私聊界面：Markdown 消息与独立附件引用](docs/screenshots/chat.png)

## 功能

- **单服务器聊天：**好友、用户搜索、私聊和群组仅属于当前实例；没有联邦、跨服务器加好友或跨服务器发现。
- **自选账号：**用户注册时自选唯一 SparkChat ID、昵称和密码。ID 为 3–32 位小写 ASCII 字母、数字或下划线，创建后不可修改；昵称为 1–40 字符；密码为 12–128 字符。当前不收集邮箱，也不提供密码找回。
- **独立 SparkCall 资料：**SparkCall 用户名与 SparkChat ID/昵称分开保存；呼叫链接固定为 `https://call.eg.com/makecall/<SparkCall 用户名>`，用户名作为单一路径段编码。SparkChat 只打开外部页面，不承载通话。
- **细粒度设置：**分别控制 ID 展示、ID 搜索、昵称、头像、SparkCall 用户名、在线状态和好友列表范围；私信、好友请求、群邀请分别设置。服务端执行这些权限。
- **好友与屏蔽：**好友请求必须由对方接受。屏蔽优先，解除好友、清理双方待处理请求/邀请并阻止私信与后续邀请；解除屏蔽不会自动恢复好友。
- **群组明确同意：**受邀人接受前不属于群组，也不能读取群消息。每个群最多 50 个活跃成员与待处理邀请合计；单次最多邀请 20 个 ID。
- **群组成员管理：**成员可查看已加入成员并退出群组；群主可移除普通成员。退出或被移除后，成员不能继续读取群消息。拒绝邀请会释放群组容量。
- **聊天可用性与隐私：**会话按最近可见消息排序；被屏蔽用户的群消息正文和会话预览都不会显示。草稿按会话隔离，切换会话时取消过期消息请求；轮询失败会显示连接重试状态。
- **安全 Markdown：**支持常见 Markdown/GFM，不渲染原始 HTML。外部 HTTP(S) 链接只作为链接，不由服务器抓取、代理或预览。
- **独立文件：**R2 保存媒体对象，D1 保存文件元数据和消息引用关系。`file<https://media.example/a.png>` 在消息中显示为文件引用；本地附件按消息授权下载，不开放 R2 公共访问。
- **国际化：**简体中文默认，可切换英文；用户界面文案与组件逻辑分离，缺失英文译文会安全回退到中文。

### 新账号默认值

SparkChat ID 可被本服搜索，ID 字段对本服用户可见；昵称、头像、SparkCall 用户名、在线状态与好友列表仅本人可见。私信仅好友可发、好友请求允许本服用户、群邀请仅好友可发。用户可分别调整资料字段和互动范围；没有管理员绕过隐私设置的实现。

## Cloudflare 架构

- **Cloudflare Workers** 运行 Fetch API，处理认证、资料、好友、屏蔽、私信、群组和媒体权限。
- **Cloudflare D1** 保存账号、资料设置、会话摘要、好友/屏蔽关系、消息和媒体元数据；schema 变更通过 `migrations/*.sql` 管理。
- **私有 Cloudflare R2** 保存随机对象键对应的附件与头像字节。下载经 Worker 鉴权，不使用公开 R2 URL。
- **Workers Static Assets** 托管 Vite 构建产物。`/api` 路由先进入 Worker，其他路径由静态资源处理并支持 SPA 回退。
- **GitHub Actions** 在 Pull Request 和 `main` 推送上执行冻结依赖安装、ESLint、类型检查、Workers runtime 测试、生产构建与 Wrangler dry-run；PR 构建另提供保留 7 天的预览产物。生产发布仅能由维护者从 `main` 手动触发，并先应用 D1 远程迁移再部署 Worker。
- 消息列表使用约 3.5 秒短轮询，消息接口返回最近 100 条；当前不使用 WebSocket。

生产环境不再运行 Express、SQLite、Docker 或本地上传目录。Cloudflare 账户/区域和 GitHub Actions 凭据由部署者管理。

## 本地开发

需要 Node.js 22.12+ 和 pnpm 11.25+。安装、构建与本地 Cloudflare 模拟都在仓库内完成，不需要 `.env`：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 先构建前端静态资源、对本地 Wrangler D1 数据库应用 migration，再并行启动 Vite 与 Wrangler。首次应用 D1 migration 时，Wrangler 可能询问是否继续；这是 `.wrangler/` 下的本地模拟数据，不会访问远程数据库。打开 `http://localhost:5173`；Vite 将 `/api` 转发到 `http://127.0.0.1:8787`。

常用检查与本地操作：

```bash
pnpm db:local:migrate   # 重新应用待处理的本地 D1 migrations
pnpm lint               # ESLint 检查源码与测试
pnpm typecheck          # Worker 与 React 客户端严格类型检查
pnpm test               # Cloudflare Workers runtime 集成测试
pnpm build              # 构建 Workers Static Assets
pnpm quality            # 类型、lint、测试和构建的统一门禁
pnpm exec wrangler deploy --dry-run
```

本地 D1/R2 数据保存在 Wrangler 的忽略目录中；重置前请先备份需要保留的本地测试数据。不要把 `.wrangler/` 状态目录加入 Git。

## GitHub Actions 手动发布

部署前，需在 Cloudflare 账号创建 D1 数据库 `sparkchat` 和私有 R2 bucket `sparkchat-media`。可使用 Wrangler CLI 创建（这两条命令会修改 Cloudflare 账号资源，本地仅列为步骤，不会由仓库自动执行）：

```bash
pnpm exec wrangler d1 create sparkchat
pnpm exec wrangler r2 bucket create sparkchat-media
```

从 D1 创建结果取得数据库 ID。然后在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 配置：

| 名称 | 类型 | 用途 |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Secret | Wrangler 部署 Worker 并应用 D1 migration 所需的 Cloudflare API token |
| `CLOUDFLARE_ACCOUNT_ID` | Variable 或 Secret | Cloudflare 账户 ID |
| `D1_DATABASE_ID` | Variable 或 Secret | 上一步创建的 D1 数据库 ID |

Cloudflare API token 需要允许部署 Worker 和管理该 D1 数据库；不要将 token 或真实资源 ID 写入源码。`wrangler.jsonc` 中的 D1 ID 是本地占位值；部署时 `scripts/render-wrangler-config.mjs` 从 `D1_DATABASE_ID` 临时生成配置。R2 bucket 名称需与 `wrangler.jsonc` 中的 `sparkchat-media` 一致，且不应公开 bucket。

配置完后，将默认分支设为 `main`：Pull Request 和推送到 `main` 只运行质量验证；PR 还会上传保留 7 天的构建预览产物。只有维护者在 GitHub Actions 中选择 `main` 并手动触发 `workflow_dispatch` 才会运行发布工作流；它会验证账号与数据库目标、应用远程 D1 migrations，再部署 Worker。Cloudflare token 仅注入远程迁移和部署步骤，不提供给依赖安装、测试、构建或 dry-run。真实部署以 Cloudflare 与 GitHub Actions 的运行结果为准；仓库文件本身不表示已配置账号或已上线。

如果要从已登录 Wrangler 的本机手动部署，可提供 `D1_DATABASE_ID`、`CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN` 后运行 `pnpm deploy`。该命令会对**远程 D1** 应用 migration 并部署 Worker，请先检查 Cloudflare 目标账号和数据库。

## `file<...>` 引用约定

1. `file<URL>` 不允许空白、尖括号、反斜线或超过 2048 字符；支持 `http://`、`https://` 和本地受控媒体路径。
2. 本地媒体路径为 `/api/media/<32 位十六进制媒体 ID>`，可以添加 `?name=<URL 编码文件名>` 作为展示标签；文件名不参与授权。消息正文保存引用，D1 另存消息与文件关系。
3. 接收者必须登录并属于引用该文件的对话才可下载。附件以 `application/octet-stream` 和下载响应提供；头像仅接受经过文件头检查的 PNG/JPEG/GIF/WebP，并按头像隐私设置控制。原始图片字节（可能包含 EXIF 等元数据）会保留。
4. 外部 URL 不会由服务器解析 DNS、抓取、跟随重定向、代理或预览；无效引用仍是普通文本。
5. 文件与消息独立保存；所有者不能删除仍被消息或头像引用的文件。迁移 `0002` 增加 `upload_state` 列，上传时先登记 `upload_state='uploading'` 再写入 R2；失败时前端会用预先生成的媒体 ID 重试清理。为避免与进行中的上传竞争，未完成记录需满 15 分钟后才可清理。R2 删除失败时，D1 保留 `deleting` 状态供所有者重试；当前没有后台自动清理。

## 隐私与安全边界

- 密码使用 Cloudflare Workers Web Crypto：PBKDF2-HMAC-SHA-256、600,000 次迭代、16 字节随机盐和 64 字节派生密钥。会话使用随机令牌，D1 只存其 SHA-256 摘要；Cookie 为 HttpOnly、SameSite=Strict，HTTPS 下附加 Secure。
- 写 API 校验同源 `Origin` 与 `X-SparkChat-Request` 标记；使用参数化 D1 查询、输入/请求体长度验证、响应安全头、`Cache-Control: no-store` 和 D1 限流。JSON body 在读取时按流限制为 256 KiB；multipart 请求体在解析前按流计数，硬上限为 20 MiB + 64 KiB。
- Markdown 不启用原始 HTML并经 sanitize；头像按文件签名验证，附件以下载形式提供。R2 不公开，下载每次都检查会话和消息引用权限。
- 项目仍是未经第三方审计的原型。Cloudflare 账户持有者可访问 D1/R2 数据；没有端到端加密。部署者需自行制定账号处理、备份、留存、删除和滥用响应规则。
- `SECURITY.md` 中的私下安全报告渠道尚未配置。自动化测试不等于渗透测试或安全审计。

## 开发与验证

```bash
pnpm install --frozen-lockfile
pnpm quality
pnpm exec wrangler deploy --dry-run
```

Workers runtime 测试覆盖注册与会话 Cookie、资料字段及好友列表隐私、SparkCall 链接、私信权限、群组显式接受/拒绝、成员退出/移除、并发重复邀请、屏蔽和待处理邀请清理、按最近可见消息排序及群预览隐私、私有 R2 附件、JSON/multipart 流式上限、R2 写入与清理双重失败重试、同源写请求及中英文文案。测试结果不构成生产部署或安全审计证明。

产品边界和代理规则见 [`AGENTS.md`](AGENTS.md)，贡献指南见 [`CONTRIBUTING.md`](CONTRIBUTING.md)，安全报告说明见 [`SECURITY.md`](SECURITY.md)。

## 许可证

Apache License 2.0，版权署名 **尹嘉骐**。完整文本见 [`LICENSE`](LICENSE)。

---

# SparkChat (English)

![Status](https://img.shields.io/badge/status-Cloudflare%20preview-111111)
![Self-hosted](https://img.shields.io/badge/deployment-self--hosted-555555)
![Scope](https://img.shields.io/badge/scope-single--server-777777)
![Cross-server friends](https://img.shields.io/badge/cross--server-friends%20out%20of%20scope-lightgrey)
![Runtime](https://img.shields.io/badge/runtime-Cloudflare%20Workers-F38020)
![Database](https://img.shields.io/badge/database-Cloudflare%20D1-F38020)
![Media storage](https://img.shields.io/badge/storage-private%20R2-F38020)
![Deploy](https://img.shields.io/badge/deploy-GitHub%20Actions-2088FF)
![Frontend](https://img.shields.io/badge/frontend-React%2019-149eca)
![Build](https://img.shields.io/badge/build-Vite%208-646CFF)
![i18n](https://img.shields.io/badge/i18n-Simplified%20Chinese%20%7C%20English-blueviolet)
![Markdown](https://img.shields.io/badge/messages-safe%20Markdown-black)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)

**SparkChat is a self-hosted chat application scoped to one server.** It includes account registration, local friendships, direct messages, group invitations that require explicit acceptance, granular profile and interaction privacy, Markdown messages, separate file references, and an optional external SparkCall entry point. The interface uses a minimal monochrome dashboard style and supports Simplified Chinese and English.

> **Status: runnable Cloudflare-native preview (0.2.0), not a stable release or security-audit result.** The code and GitHub Actions workflows are prepared; pushes to `main` run verification only and do not deploy. A maintainer must manually dispatch `workflow_dispatch` from `main` to release. Repository files do not prove that Cloudflare resources or credentials are configured or that any deployment succeeded. Account recovery, admin moderation, push notifications, end-to-end encryption, multi-node HA, and automatic orphan-file cleanup are not available.

## Preview

![SparkChat sign-in screen](docs/screenshots/login.png)
![SparkChat direct-message screen with Markdown and a separate file reference](docs/screenshots/chat.png)

## Features

- **Single-server scope:** Search, friendships, direct messages, and groups are local to one instance. There is no federation, cross-server friending, or cross-server discovery.
- **User-chosen account:** Register with a unique SparkChat ID, nickname, and password. IDs are 3–32 lowercase ASCII letters, digits, or underscores and immutable after creation; nicknames are 1–40 characters; passwords are 12–128 characters. No email is collected and password recovery is unavailable.
- **Separate SparkCall profile:** The SparkCall username is independent from the SparkChat ID and nickname. Links use the fixed `https://call.eg.com/makecall/<SparkCall username>` host/path; the username is encoded as one path segment. SparkChat only opens the external page and does not carry calls.
- **Granular privacy:** Independently control ID display, ID discovery, nickname, avatar, SparkCall username, presence, and friend-list scope; configure direct messages, friend requests, and group invites separately. The Worker enforces these rules.
- **Friendship and blocking:** Requests require acceptance. Blocking takes precedence, ends the friendship, cancels pending requests/invites, and prevents direct messages and later invitations. Unblocking does not restore friendship.
- **Explicit group consent:** Invitees are not members and cannot read group messages until they accept. Each group is limited to 50 active members and pending invites combined; a single request can invite up to 20 IDs.
- **Group membership management:** Members can view the active roster and leave; owners can remove regular members. A member who leaves or is removed can no longer read group messages. Declined invitations release their group-capacity slot.
- **Chat reliability and privacy:** Conversations sort by the latest visible message; messages from blocked group members are hidden from both history and previews. Drafts are isolated per conversation, stale message requests are cancelled on switch, and polling failures show a retry status.
- **Safe Markdown:** Common Markdown/GFM is supported without raw HTML. External HTTP(S) links are not fetched, proxied, or previewed by the server.
- **Separate files:** R2 stores media objects; D1 stores metadata and message-reference relations. `file<https://media.example/a.png>` renders as a file reference. Local attachments are authorized per conversation; R2 is not public.
- **Internationalization:** Simplified Chinese is the default and English is available. UI copy is separated from component logic, with missing English strings safely falling back to Chinese.

### New-account defaults

SparkChat IDs are discoverable and visible to users on the server. Nickname, avatar, SparkCall username, presence, and friend list are visible only to the owner. Direct messages are friends-only, friend requests are open to local users, and group invitations are friends-only. Users can change each profile and interaction scope. There is no administrator privacy bypass.

## Cloudflare architecture

- **Cloudflare Workers** runs the Fetch API for authentication, profiles, friends, blocking, direct messages, groups, and media authorization.
- **Cloudflare D1** stores accounts, privacy settings, session digests, friendship/block relations, messages, and media metadata. Schema changes are managed through `migrations/*.sql`.
- **Private Cloudflare R2** stores attachments and avatars under random object keys. Downloads are authorized by the Worker; no public R2 URL is used.
- **Workers Static Assets** serves the Vite build. `/api` reaches the Worker first; other paths are served as static assets with SPA fallback.
- **GitHub Actions** runs frozen dependency installation, ESLint, typecheck, Workers runtime tests, production build, and Wrangler dry-run on pull requests and pushes to `main`; pull requests also receive a build artifact retained for seven days. Production releases are manually dispatched from `main` and apply remote D1 migrations before deploying the Worker.
- Chat updates use short polling (about every 3.5 seconds); the API returns the latest 100 messages. WebSockets are not currently used.

Production does not run Express, SQLite, Docker, or a local upload directory. Cloudflare accounts/regions and GitHub Actions credentials are managed by the deployer.

## Local development

Requires Node.js 22.12+ and pnpm 11.25+. Install and run the local Cloudflare simulation without a `.env` file:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` builds static assets, applies migrations to the local Wrangler D1 database, and then starts Vite and Wrangler in parallel. On first migration, Wrangler may ask for confirmation; this uses only local state under `.wrangler/`, not the remote database. Open `http://localhost:5173`; Vite proxies `/api` to `http://127.0.0.1:8787`.

Common checks and local operations:

```bash
pnpm db:local:migrate   # apply pending local D1 migrations
pnpm lint               # lint source and tests
pnpm typecheck          # strict Worker and React client typechecks
pnpm test               # Cloudflare Workers runtime integration tests
pnpm build              # build Workers Static Assets
pnpm quality            # combined typecheck, lint, tests, and build gate
pnpm exec wrangler deploy --dry-run
```

Local D1/R2 data is stored in Wrangler's ignored state directory. Back up any local test data you want to keep before resetting it. Do not commit `.wrangler/` state.

## Manual GitHub Actions deployment

Before enabling deployment, create a D1 database named `sparkchat` and a private R2 bucket named `sparkchat-media` in Cloudflare. Wrangler can create them (these commands modify Cloudflare account resources; they are documented here but are not run automatically by the repository):

```bash
pnpm exec wrangler d1 create sparkchat
pnpm exec wrangler r2 bucket create sparkchat-media
```

Copy the D1 database ID from the creation output. In the GitHub repository, open **Settings → Secrets and variables → Actions** and configure:

| Name | Type | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Secret | Cloudflare API token for deploying the Worker and applying D1 migrations |
| `CLOUDFLARE_ACCOUNT_ID` | Variable or Secret | Cloudflare account ID |
| `D1_DATABASE_ID` | Variable or Secret | ID of the D1 database created above |

Follow Cloudflare's [GitHub Actions token guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) and scope the token to this account. The first deploy creates the `sparkchat` Worker, so it needs product-level Workers Admin; after the Worker exists, access can be narrowed to that Worker’s Editor role. Applying remote migrations additionally needs Account → D1 → Edit. The R2 binding does not require separate R2 permissions just to deploy the Worker. Do not put tokens or real resource IDs in source code. The D1 ID in `wrangler.jsonc` is a local placeholder; `scripts/render-wrangler-config.mjs` generates a deployment config from `D1_DATABASE_ID`. The R2 bucket must be named `sparkchat-media` as configured in `wrangler.jsonc`, and it should not be made public. See [Workers permissions](https://developers.cloudflare.com/workers/authorization/workers/) and [D1 API token instructions](https://developers.cloudflare.com/d1/tutorials/import-to-d1-with-rest-api/).

Set the repository's default branch to `main`. Pull requests and pushes to `main` run quality checks only; pull requests also upload a build artifact retained for seven days. A maintainer must manually dispatch `workflow_dispatch` from `main` to release; the workflow validates its target, applies remote D1 migrations, and then deploys the Worker. The Cloudflare token is injected only into remote migration and deploy steps, not dependency installation, tests, build, or dry-run. Cloudflare and GitHub Actions run results determine whether deployment succeeded; the presence of workflow files does not prove that an account is configured or the app is online.

For a manual deployment from a Wrangler-authenticated machine, provide `D1_DATABASE_ID`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`, then run `pnpm deploy`. This applies migrations to **remote D1** and deploys the Worker; verify the target account and database first.

## `file<...>` reference rules

1. A `file<URL>` cannot contain whitespace, angle brackets, backslashes, or exceed 2,048 characters; supported schemes are `http://`, `https://`, and controlled local media paths.
2. Local media paths use `/api/media/<32-hex media ID>` and may add `?name=<URL-encoded filename>` as a display label; the filename is not used for authorization. The message body stores the reference and D1 stores the separate message-to-file relation.
3. A recipient must be signed in and belong to a conversation referencing the file. Attachments use `application/octet-stream` and download disposition. Avatars accept PNG/JPEG/GIF/WebP signatures and follow profile privacy. Original image bytes (and possible EXIF metadata) are retained.
4. The server never resolves DNS, fetches, follows redirects, proxies, or previews external URLs. Invalid references remain ordinary text.
5. Files are separate from messages. Owners cannot delete media still referenced by a message or avatar. Migration `0002` adds an `upload_state` column; uploads reserve `upload_state='uploading'` in D1 before writing R2, and the client retries cleanup with its pre-generated media ID after an upload error. To avoid racing an active upload, a stuck reservation can be deleted after 15 minutes. If R2 deletion fails, D1 keeps a `deleting` record for retry. No background cleanup is implemented.

## Privacy and security boundary

- Passwords use Workers Web Crypto PBKDF2-HMAC-SHA-256 with 600,000 iterations, a 16-byte random salt, and a 64-byte derived key. Session tokens are random; D1 stores only their SHA-256 digests. Cookies are HttpOnly and SameSite=Strict, with Secure over HTTPS.
- Write APIs check same-origin `Origin` and the `X-SparkChat-Request` marker. The Worker uses parameterized D1 queries, input/request-body size checks, security response headers, `Cache-Control: no-store`, and D1-backed rate limits. JSON bodies are capped at 256 KiB while being read; multipart bodies are byte-counted as a stream and capped at 20 MiB plus 64 KiB before parsing.
- Markdown does not enable raw HTML and is sanitized. Avatars are checked by file signature; attachments are downloaded rather than served inline. R2 is private and every download checks session and message-reference permissions.
- This remains an unaudited prototype. Cloudflare account owners can access D1/R2 data; there is no end-to-end encryption. Deployers are responsible for account handling, backups, retention, deletion, and abuse response.
- A private security-reporting channel is not configured in `SECURITY.md`. Automated tests are not a penetration test or security audit.

## Development and verification

```bash
pnpm install --frozen-lockfile
pnpm quality
pnpm exec wrangler deploy --dry-run
```

Workers runtime tests cover registration/session cookies, preserving existing media rows during D1 migration 0002, profile and friend-list privacy, SparkCall links, direct-message permissions, group acceptance/decline, member leave/removal, concurrent duplicate invites, block priority and invite cleanup, latest-visible-message sorting and group-preview privacy, private R2 attachments, streamed JSON/multipart limits, R2 write/cleanup failure retries, same-origin writes, and Chinese/English copy. Passing tests do not prove production deployment or a security audit.

See [`AGENTS.md`](AGENTS.md) for product boundaries and coding-agent guidance, [`CONTRIBUTING.md`](CONTRIBUTING.md) for contribution steps, and [`SECURITY.md`](SECURITY.md) for security-reporting notes.

## License

Apache License 2.0, copyright **尹嘉骐**. See [`LICENSE`](LICENSE) for the complete text.
