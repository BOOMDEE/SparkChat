# 安全政策 | Security Policy

## 项目状态与信任边界

SparkChat 当前是 **0.2.0 Cloudflare 原生可运行预览**，不是稳定发行版，也未经过第三方安全审计。产品面向单服务器部署，不支持服务器联邦或跨服务器好友。仓库包含 Cloudflare Workers、D1、私有 R2 和 GitHub Actions 部署代码；这不代表 Cloudflare 资源、GitHub 凭据或公网环境已配置。

新消息和聊天附件在浏览器端端到端加密：消息内容使用 AES-GCM，随机消息密钥逐接收者使用 P-256 ECDH/HKDF 封装，envelope 用 ECDSA 签名；可选回复目标也纳入签名，附件字节上传前加密。新加密附件的原始文件名和解密参数仅随加密消息正文传递在 URL fragment 中，不会作为查询参数发给 Worker。账号私钥以不可导出的 Web Crypto `CryptoKey` 保存在本机 IndexedDB；身份创建时另生成由本机非导出 AES-GCM key 封装的恢复材料，用户可用独立口令导出 PBKDF2-HMAC-SHA-256（600,000 次、32 字节 salt）+ AES-GCM-256 加密的离线备份文件，并在另一设备手动导入。备份文件和口令均不会上传服务器，必须分开保管；旧版创建且没有恢复材料的身份无法补做导出。弱网 outbox 仅保存密文 envelope 和必要路由字段，不保存明文。Cloudflare 运营者不能仅凭 D1/R2 读取新消息正文或附件字节，但仍可访问账号/关系/成员信息、时间、附件 ID/大小、回应元数据、头像及历史旧明文。若用户配置 Webhook，服务端会向用户填写的 HTTPS URI 发送新消息提醒，其中包含最小发送者/会话链接元数据，不含正文、密文或密钥；明显本地、私网和 metadata 目标会被拒绝，且不跟随重定向。DNS 重绑定等可能使主机名在校验后解析到私网地址，当前 Worker 检查无法绝对消除此风险。应用没有自动多设备同步、服务器端密钥恢复、账户找回或管理员审核工具。备份、留存、账户处理、删除和滥用应对由部署者负责。自动化测试不是渗透测试、审计证明或真实部署验证。

信任边界与剩余风险：首次联系的公钥在本机首次接触时锁定；若服务器在首次联系时替换密钥，用户只能通过其他可信渠道核对指纹来发现，项目没有公钥透明度服务。前端由聊天服务器提供，恶意运营者可以替换 JavaScript 并在加密前读取明文。静态账户公钥方案不提供前向保密；私钥日后泄漏可能危及服务器上仍可取得的历史密文。离线备份的安全取决于用户选择的口令强度和文件保管；弱口令文件可能被离线猜测。接受/离开/移除/屏蔽会更新群组密钥 epoch，并阻止新密文继续发给当前非成员，但不能撤销其他人已下载或保存的内容。编辑会替换为新密文；撤回会清除服务端保存的 envelope 和附件引用，但不能清除他人已保存的副本。表情回应及其他关系/成员/时间等元数据不加密。历史消息不会回溯加密；头像不加密。该实现尚未经过独立密码学审查或第三方安全审计。

## 报告漏洞

请不要在公开议题、聊天或提交中披露可利用漏洞、私人消息、真实凭据、Cloudflare 资源 ID 或生产数据。

**私下安全报告渠道尚未配置。**当前没有经过验证的远端仓库或维护者安全联系地址，因此本文件尚不是可用的私密披露渠道。维护者应在公开仓库或正式部署前补充并验证私下报告方式（例如代码托管平台的私有安全公告功能或专用安全邮箱），并明确响应流程。

配置报告渠道后，请提供受影响组件/版本、复现步骤、影响范围、可行缓解措施及是否已公开披露。不要附上真实用户数据、有效密码、API token 或 D1/R2 生产信息。修复与披露时间由维护者和报告者协调；当前不承诺响应 SLA。

## 已知安全措施与限制

- 密码在 Cloudflare Worker 中使用 Web Crypto PBKDF2-HMAC-SHA-256（600,000 次迭代、16 字节随机盐、64 字节派生密钥）；明文不写入 D1 或响应。会话令牌为随机值，D1 仅保存 SHA-256 摘要；Cookie 为 HttpOnly、SameSite=Strict，HTTPS 请求下带 Secure。
- 写 API 要求同源 `Origin` 和 `X-SparkChat-Request` 标记；使用参数化 D1 查询、输入和请求体长度限制、安全响应头、`Cache-Control: no-store` 及 D1 速率限制。JSON body 读取上限为 256 KiB；加密附件 multipart 上传在解析前按实际字节流计数，上限为 20 MiB + 16 字节 GCM 标签 + 64 KiB。Worker 拒绝新明文消息并验证签名、精确活跃收件人集合与群组 epoch；权限由 Worker API 检查，而非只依赖前端按钮。
- R2 bucket 设计为私有，不使用匿名公开 URL。文件下载需登录并验证头像可见性，或验证消息引用、会话成员资格及屏蔽状态。上传先在 D1 新列 `upload_state` 保存 `uploading` reservation，再写 R2；客户端对失败清理保留随机媒体 ID 并重试。超过 15 分钟的失败 reservation 可由所有者清理；R2 删除失败时保留 D1 `deleting` 状态让所有者重试。
- Markdown 不启用原始 HTML并经前端 sanitize；不从服务器抓取任意用户 URL。用户可自填 Webhook HTTPS URI，无需主机白名单；服务端拒绝明显本地、私网和 metadata 目标、非默认端口、认证信息及 URI fragment，且不跟随重定向。DNS 重绑定仍是无法绝对消除的剩余 SSRF 风险；消息正文、密文和密钥不在 payload 中。头像仅接受 PNG/JPEG/GIF/WebP 文件签名；附件以 `application/octet-stream` 下载，避免作为网页内容内联执行。
- D1 资源 schema 通过 migration 管理；Cloudflare 账户、Worker 发布权限、D1 migration 和 GitHub Actions secrets 都在运营者信任边界中。不要在日志、提交、构建产物或公开 workflow 输出中暴露 token、个人数据或生产数据库信息。
- 仍没有独立密码学审查/第三方审计、自动多设备同步、服务器端密钥/账户恢复、正式版本支持/响应 SLA、自动孤立文件清理或多节点部署。用户可手动导入/导出加密身份备份；忘记备份口令、丢失备份文件，或使用缺少本地恢复材料的旧身份时无法恢复密钥。运营者控制前端、D1/R2 和备份；虽不能直接解密新消息内容，但可见元数据/历史明文，并能通过替换前端代码破坏客户端加密保证。

以上措施不保证没有漏洞；Cloudflare 配置、GitHub 仓库权限、依赖、账户安全、备份以及 Worker 部署过程仍需运营者妥善管理。

## English

SparkChat is a **0.2.0 runnable Cloudflare-native preview**, not a stable release and not independently security-audited. It is scoped to one server; federation and cross-server friends are out of scope. The repository contains Workers, D1, private R2, and GitHub Actions deployment code, but this does not mean Cloudflare resources, GitHub credentials, or a public environment have been configured.

New messages and chat attachments use browser-side end-to-end encryption: AES-GCM for message content, per-recipient P-256 ECDH/HKDF wrapping for random message keys, ECDSA signatures for envelopes, optional signed reply targets, and client-side encryption before attachment upload. For new encrypted attachments, the original filename and decryption parameters are carried only in a URL fragment inside the encrypted message body, never as a Worker query parameter. Account private keys are non-extractable Web Crypto `CryptoKey` objects stored in local IndexedDB. Identity creation also stores a recovery package encrypted by a device-local non-extractable AES-GCM key; users can manually export/import an offline backup encrypted with a separate passphrase using PBKDF2-HMAC-SHA-256 (600,000 iterations, 32-byte salt) and AES-GCM-256. Neither the file nor passphrase is uploaded to the server and they should be kept separately. Identities created by older versions without recovery material cannot be exported. The weak-network outbox stores ciphertext envelopes and necessary routing fields only, never plaintext. Cloudflare operators cannot read new message plaintext or attachment bytes from D1/R2 alone, but can access accounts/relationships/membership, timestamps, attachment IDs/sizes, reaction metadata, avatars, and legacy plaintext. When configured, a Webhook sends a new-message notification to the HTTPS URI entered by the user, with minimal sender/conversation-link metadata, never the message body, ciphertext, or keys. Obvious local, private, and metadata targets are rejected and redirects are not followed; DNS rebinding may still change the resolved address after validation, a residual SSRF risk the Worker cannot eliminate absolutely. There is no automatic multi-device sync, server-side key recovery, account recovery, or admin moderation tool. Deployers control backups, retention, account handling, deletion, and abuse response. Automated tests are not penetration testing, an audit, or proof of a successful deployment.

Trust boundaries and residual risks: First-contact keys are pinned locally, but a server that substitutes a key on first contact can only be detected by comparing fingerprints through another trusted channel; there is no key-transparency service. The chat server serves the frontend, so a malicious operator could replace its JavaScript and read plaintext before encryption. Static account public keys do not provide forward secrecy; a later private-key compromise may expose historical ciphertext still available from the server. Offline backup security depends on passphrase strength and file protection; a weak passphrase may be guessed offline. Group epochs change on acceptance, leave, removal, and blocking changes, preventing future ciphertext from being addressed to current non-members, but cannot revoke content already downloaded or saved. Edits replace the stored ciphertext; deletion clears the server's envelope and attachment references but cannot erase copies saved by others. Reactions and relationship/membership/timing metadata remain unencrypted. Historical messages are not retroactively encrypted; avatars remain unencrypted. This implementation has not had independent cryptographic review or a third-party security audit.

### Reporting

Do not disclose exploitable vulnerabilities, private messages, real credentials, Cloudflare resource IDs, or production data in public issues, chats, or commits.

**A private security-reporting channel is not configured.** There is no verified remote repository or maintainer security contact, so this file is not yet an operational private-disclosure channel. Maintainers should add and verify a private method (for example, private security advisories or a dedicated security email) before public release/deployment and document a response workflow.

Once a private channel is available, include affected components/versions, reproduction steps, impact, possible mitigations, and whether the issue is public. Never attach real user data, valid passwords, API tokens, or production D1/R2 details. Coordinate remediation and disclosure timing with maintainers; no response SLA is promised.

### Controls and known limitations

Passwords use Workers Web Crypto PBKDF2-HMAC-SHA-256 (600,000 iterations, a 16-byte random salt, and a 64-byte derived key); plaintext is not stored in D1 or returned. Session tokens are random and D1 stores only SHA-256 digests. Cookies are HttpOnly and SameSite=Strict, with Secure on HTTPS.

Write APIs require a same-origin `Origin` and `X-SparkChat-Request` marker. The Worker uses parameterized D1 queries, input/request-body limits, security headers, `Cache-Control: no-store`, and D1-backed rate limits. JSON bodies are capped at 256 KiB while being read; encrypted multipart uploads are byte-counted while streaming and capped at 20 MiB plus the 16-byte GCM tag plus 64 KiB before parsing. The Worker rejects new plaintext messages and checks signatures, exact active-recipient sets, and group epochs. Authorization is enforced by API handlers, not just by frontend visibility.

The R2 bucket is private and has no anonymous public URL. Uploads reserve D1 `upload_state='uploading'` before writing to R2; the client retains the random media ID and retries failed cleanup. An incomplete reservation can be cleared by its owner after 15 minutes. Downloads require sign-in and enforce avatar visibility or message-reference, conversation-membership, and block checks. If R2 deletion fails, D1 keeps a `deleting` state so the owner can retry through the same endpoint. Markdown does not enable raw HTML and is sanitized in the client; arbitrary user-provided external URLs are not fetched by the server. Users may enter their own HTTPS Webhook URI without an operator allowlist. Obvious local, private, and metadata targets, non-default ports, credentials, and URI fragments are rejected; redirects are not followed, and payloads exclude bodies, ciphertext, and keys. DNS rebinding may still change a hostname resolution after validation, a residual SSRF risk the Worker cannot eliminate absolutely. Avatars are limited to PNG/JPEG/GIF/WebP signatures, and attachments use `application/octet-stream` downloads.

D1 schema changes are managed by migrations. Cloudflare account access, Worker deployment permissions, D1 migrations, GitHub repository permissions, and Actions secrets remain within the operator's trust boundary. Never expose tokens, personal data, or production database information in logs, commits, build artifacts, or public workflow output.

There is still no independent cryptographic review/third-party audit, automatic multi-device sync, server-side key/account recovery, formal release-support/SLA, automatic orphan cleanup, or multi-node deployment. Users can manually import/export an encrypted identity backup; forgetting its passphrase, losing the file, or using a legacy identity without local recovery material makes the keys unrecoverable. Operators control the frontend, D1/R2, and backups; they cannot directly decrypt new message content but can see metadata/legacy plaintext and could undermine client encryption by replacing frontend code. These controls do not prove the absence of vulnerabilities; operators must also secure Cloudflare configuration, GitHub permissions, dependencies, accounts, backups, and deployments.
