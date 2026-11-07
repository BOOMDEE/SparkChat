# 安全政策 | Security Policy

## 项目状态与信任边界

SparkChat 当前是 **0.2.0 Cloudflare 原生可运行预览**，不是稳定发行版，也未经过第三方安全审计。产品面向单服务器部署，不支持服务器联邦或跨服务器好友。仓库包含 Cloudflare Workers、D1、私有 R2 和 GitHub Actions 部署代码；这不代表 Cloudflare 资源、GitHub 凭据或公网环境已配置。

Cloudflare 账户拥有者和有权限的仓库维护者可能访问 D1 中的账号资料、会话摘要、关系与消息，以及 R2 中的文件。应用没有端到端加密、账户找回或管理员审核工具。备份、留存、账户处理、删除和滥用应对由部署者负责。自动化测试不是渗透测试、审计证明或真实部署验证。

## 报告漏洞

请不要在公开议题、聊天或提交中披露可利用漏洞、私人消息、真实凭据、Cloudflare 资源 ID 或生产数据。

**私下安全报告渠道尚未配置。**当前没有经过验证的远端仓库或维护者安全联系地址，因此本文件尚不是可用的私密披露渠道。维护者应在公开仓库或正式部署前补充并验证私下报告方式（例如代码托管平台的私有安全公告功能或专用安全邮箱），并明确响应流程。

配置报告渠道后，请提供受影响组件/版本、复现步骤、影响范围、可行缓解措施及是否已公开披露。不要附上真实用户数据、有效密码、API token 或 D1/R2 生产信息。修复与披露时间由维护者和报告者协调；当前不承诺响应 SLA。

## 已知安全措施与限制

- 密码在 Cloudflare Worker 中使用 Web Crypto PBKDF2-HMAC-SHA-256（600,000 次迭代、16 字节随机盐、64 字节派生密钥）；明文不写入 D1 或响应。会话令牌为随机值，D1 仅保存 SHA-256 摘要；Cookie 为 HttpOnly、SameSite=Strict，HTTPS 请求下带 Secure。
- 写 API 要求同源 `Origin` 和 `X-SparkChat-Request` 标记；使用参数化 D1 查询、输入和请求体长度限制、安全响应头、`Cache-Control: no-store` 及 D1 速率限制。JSON body 读取上限为 256 KiB；multipart 上传在解析前按实际字节流计数，限制为 20 MiB + 64 KiB。权限由 Worker API 检查，而非只依赖前端按钮。
- R2 bucket 设计为私有，不使用匿名公开 URL。文件下载需登录并验证头像可见性，或验证消息引用、会话成员资格及屏蔽状态。上传先在 D1 新列 `upload_state` 保存 `uploading` reservation，再写 R2；客户端对失败清理保留随机媒体 ID 并重试。超过 15 分钟的失败 reservation 可由所有者清理；R2 删除失败时保留 D1 `deleting` 状态让所有者重试。
- Markdown 不启用原始 HTML并经前端 sanitize；不从服务器访问用户提供的外部 URL。头像仅接受 PNG/JPEG/GIF/WebP 文件签名；附件以 `application/octet-stream` 下载，避免作为网页内容内联执行。
- D1 资源 schema 通过 migration 管理；Cloudflare 账户、Worker 发布权限、D1 migration 和 GitHub Actions secrets 都在运营者信任边界中。不要在日志、提交、构建产物或公开 workflow 输出中暴露 token、个人数据或生产数据库信息。
- 仍没有第三方审计、端到端加密、账户恢复、正式版本支持/响应 SLA、自动孤立文件清理或多节点部署。运营者控制 D1/R2 和备份，因此可访问数据。

以上措施不保证没有漏洞；Cloudflare 配置、GitHub 仓库权限、依赖、账户安全、备份以及 Worker 部署过程仍需运营者妥善管理。

## English

SparkChat is a **0.2.0 runnable Cloudflare-native preview**, not a stable release and not independently security-audited. It is scoped to one server; federation and cross-server friends are out of scope. The repository contains Workers, D1, private R2, and GitHub Actions deployment code, but this does not mean Cloudflare resources, GitHub credentials, or a public environment have been configured.

Cloudflare account owners and authorized repository maintainers may access profile data, session digests, relationships, and messages in D1, as well as files in R2. There is no end-to-end encryption, account recovery, or admin moderation tool. Deployers control backups, retention, account handling, deletion, and abuse response. Automated tests are not penetration testing, an audit, or proof of a successful deployment.

### Reporting

Do not disclose exploitable vulnerabilities, private messages, real credentials, Cloudflare resource IDs, or production data in public issues, chats, or commits.

**A private security-reporting channel is not configured.** There is no verified remote repository or maintainer security contact, so this file is not yet an operational private-disclosure channel. Maintainers should add and verify a private method (for example, private security advisories or a dedicated security email) before public release/deployment and document a response workflow.

Once a private channel is available, include affected components/versions, reproduction steps, impact, possible mitigations, and whether the issue is public. Never attach real user data, valid passwords, API tokens, or production D1/R2 details. Coordinate remediation and disclosure timing with maintainers; no response SLA is promised.

### Controls and known limitations

Passwords use Workers Web Crypto PBKDF2-HMAC-SHA-256 (600,000 iterations, a 16-byte random salt, and a 64-byte derived key); plaintext is not stored in D1 or returned. Session tokens are random and D1 stores only SHA-256 digests. Cookies are HttpOnly and SameSite=Strict, with Secure on HTTPS.

Write APIs require a same-origin `Origin` and `X-SparkChat-Request` marker. The Worker uses parameterized D1 queries, input/request-body limits, security headers, `Cache-Control: no-store`, and D1-backed rate limits. JSON bodies are capped at 256 KiB while being read; multipart bodies are byte-counted while streaming and capped at 20 MiB plus 64 KiB before parsing. Authorization is enforced by API handlers, not just by frontend visibility.

The R2 bucket is private and has no anonymous public URL. Uploads reserve D1 `upload_state='uploading'` before writing to R2; the client retains the random media ID and retries failed cleanup. An incomplete reservation can be cleared by its owner after 15 minutes. Downloads require sign-in and enforce avatar visibility or message-reference, conversation-membership, and block checks. If R2 deletion fails, D1 keeps a `deleting` state so the owner can retry through the same endpoint. Markdown does not enable raw HTML and is sanitized in the client; user-provided external URLs are not fetched by the server. Avatars are limited to PNG/JPEG/GIF/WebP signatures, and attachments use `application/octet-stream` downloads.

D1 schema changes are managed by migrations. Cloudflare account access, Worker deployment permissions, D1 migrations, GitHub repository permissions, and Actions secrets remain within the operator's trust boundary. Never expose tokens, personal data, or production database information in logs, commits, build artifacts, or public workflow output.

There is still no third-party audit, end-to-end encryption, account recovery, formal release-support/SLA, automatic orphan cleanup, or multi-node deployment. Operators control D1/R2 and backups and can access the data. These controls do not prove the absence of vulnerabilities; operators must also secure Cloudflare configuration, GitHub permissions, dependencies, accounts, backups, and deployments.
