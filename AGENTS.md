# AGENTS.md — SparkChat 项目约定

本文件适用于在 SparkChat 仓库工作的编码代理。用户或维护者在当前任务中给出的更新、更具体的指令优先；如果需求与这里稳定的产品边界冲突，应先说明差异再改动。不要把路线图、未验证猜测或未执行的部署写成现成功能。

## 产品边界与已定规则

- SparkChat 是自托管、单服务器范围的聊天应用；不支持跨服务器加好友、联邦、跨服务器发现或多服务器消息。
- 栈：Cloudflare Workers（Fetch API）、D1、私有 R2、Workers Static Assets、TypeScript、React 19、Vite、Wrangler。生产 API 和静态资源由同一 Worker 提供；不保留 Express、Node 服务端、SQLite 或 Docker 运行路径。开发时 Vite 在 `5173`，Wrangler Worker 在 `8787`，Vite 将 `/api` 代理到 Worker。
- 用户自选 SparkChat ID、Nickname 和 Password。ID 为 3–32 位 ASCII 字母/数字/下划线，规范化为小写，创建后不可更改；昵称 1–40 字符；密码 12–128 字符。当前没有邮箱、账户找回、管理员审核工具或密码重置流程。
- SparkCall 用户名是独立资料字段，最多 64 位，仅字母/数字/点/下划线/连字符。呼叫 URL 必须由固定 HTTPS 主机 `call.eg.com` 和固定 `/makecall/` 路径安全构造；不得从用户输入接受 scheme、host 或路径模板。SparkChat 只提供外链，不承载通话。
- 默认隐私：ID 在本服务器可搜索、ID 字段对全服可见；昵称、头像、SparkCall 用户名、在线状态和好友列表仅本人可见；私信仅好友，好友请求允许本服用户，群邀请仅好友。ID 显示和搜索开关相互独立。
- 资料字段分别使用 `all` / `friends` / `self` 可见范围；私信、好友请求、群组邀请分别控制。屏蔽优先，阻止私信/新请求/邀请，解除好友并取消双方待处理请求/邀请；解除屏蔽不恢复好友。
- 群组邀请不等于成员资格。用户必须明确接受后才可读取群聊；拒绝不能静默加入。每群最多 50 个活跃成员与待处理邀请合计；屏蔽双方的群消息相互隐藏。
- 群成员列表只能返回当前已加入成员，并按资料隐私与屏蔽规则过滤；只有群主可移除普通成员，普通成员可退出且退出/移除后立即失去群消息访问权。群主不能自行退出，除非先实现明确的所有权转移。
- 简体中文为默认语言，英文可切换；文案放在 `src/client/i18n.ts`。日期使用 `Intl.DateTimeFormat`；缺失英文键安全回退到中文。新增 UI 文案不得硬编码在组件里。
- 消息使用安全 Markdown/GFM；不启用原始 HTML。`file<...>` 是有限消息引用语法，不是任意 URL 抓取：本地路径为 `/api/media/<32 位十六进制 ID>`，可附加 `?name=<URL 编码文件名>` 作为不参与授权的展示标签；远程只接受安全 HTTP(S) 链接，服务器不抓取、预览或代理。文件字节存于 R2，D1 保存元数据和消息引用关系；接收者需登录并属于引用文件的对话。
- 当前聊天通过短轮询更新，接口返回最近 100 条；没有端到端加密、多节点高可用、推送、管理员例外或自动孤立文件清理。自托管运营者可访问 D1、消息和 R2 文件；不得宣称端到端加密或绝对安全。

## 架构与数据

- `src/worker.ts` 是 Worker Fetch 入口：`/api` 和 `/api/*` 优先交给 Worker，其余请求由 `ASSETS` 提供。API 错误不能回退为 SPA 页面。
- `src/worker/routes.ts` 管理 API；`src/worker/domain.ts` 管理 Web Crypto、Cookie、内容和输入边界；`src/worker/policy.ts` 集中权限规则；`src/worker/platform.ts` 仅包含 D1/R2 绑定接口及助手。
- D1 schema 由 `migrations/*.sql` 管理。新增/修改表结构时添加向前迁移，不编辑已应用到任何真实环境的迁移；开发环境用 `pnpm db:local:migrate`。切勿把 D1 数据库 ID 或生产数据写进代码/测试。
- 媒体对象只能存入私有 R2 binding `MEDIA`，不得配置公开桶域名或允许匿名下载。D1 保存随机对象键；上传先将 D1 新列 `upload_state` 设为 `uploading` reservation，再写 R2；multipart 在解析前按流限制到 20 MiB + 64 KiB。前端以预生成媒体 ID 重试清理，未完成 reservation 满 15 分钟后才可清理；R2 删除失败时 D1 保留 `deleting` 记录。下载逐次验证登录状态、资料可见性、群/私聊成员资格和消息引用。
- Static Assets 的 `run_worker_first` 必须涵盖 `/api` 和 `/api/*`，未命中 API 不得 SPA 回退。更新 `wrangler.jsonc` 或 config renderer 时要同时验证本地 Wrangler 与 Actions 所用配置。
- `.github/workflows/test.yml` 在 PR、`main` 推送和手动验证时执行冻结依赖安装、`pnpm quality`、Wrangler JSONC 校验和 dry-run；`.github/workflows/preview.yml` 为 PR 上传 7 天构建产物。`.github/workflows/deploy.yml` 仅允许维护者从 `main` 手动触发，预检 Cloudflare 凭据与 D1 ID 后先应用远程 migration，再部署 Worker；推送 `main` 不会自动发布。第三方 Actions 固定到完整 commit SHA。当前 Action 文件不等于真实 Cloudflare 资源或 GitHub 凭据已配置，更不表示已经公网部署。

## 开发方式

- 开始前阅读 `README.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`SECURITY.md`，并检查工作区状态、目录和相关代码。
- 尽量做边界清晰、容易审查的改动。Cloudflare 是当前用户明确批准的目标平台；其他云服务、遥测或第三方脚本/字体仍需维护者批准。
- 用户可见功能、权限、API、配置、数据格式或默认值改变时，同步更新 README、必要示例和测试。
- 权限必须由 Worker API 执行；不能以隐藏前端按钮代替授权。检查搜索、资料、好友列表、私信、群成员、消息、媒体和屏蔽双方等旁路。
- 文件引用、Markdown、SparkCall 输入及所有用户内容都是不可信输入。不得在服务端抓取用户 URL；使用固定跳转主机；保护附件免于内联执行。
- 不得创建或修改远端仓库、触发真实 Cloudflare 资源变更、公开发布或执行其他外部副作用，除非用户明确要求。实现 Actions 工作流本身不代表可代替用户添加 secrets 或部署线上资源。

## 隐私与安全

- 密码在 Worker 中用 Web Crypto PBKDF2-HMAC-SHA-256、600,000 次迭代、16 字节随机盐和 64 字节派生密钥处理；明文不得进入 D1、日志或响应。会话令牌 32 字节随机，D1 仅存 SHA-256 摘要；Cookie 为 HttpOnly/SameSite Strict，HTTPS 下加 Secure。
- 所有写 API 要求同源 `Origin` 和 `X-SparkChat-Request` 标记。使用参数化 D1 SQL、输入/请求体长度验证、同源检查、安全响应头、`Cache-Control: no-store` 和 D1 限流；JSON body 读取上限为 256 KiB，multipart 上传在任何解析/缓存之前按实际字节流计数。错误信息不得泄露密码、令牌、消息或内部配置。
- 默认把账号 ID、个人资料、消息、文件名、R2 对象键、元数据和备份视为敏感信息。文件对象随机命名；媒体下载必须检查会话成员和消息引用授权。不得使用公开 R2 URL。
- 头像只允许经文件头校验的 PNG/JPEG/GIF/WebP。上传原图字节可能保留 EXIF 等元数据，UI 与文档须保持这一说明。
- Apache-2.0，署名尹嘉骐。不得将真实密钥、用户记录、个人资料或生产数据写入代码、测试输出、提交和示例。
- 安全报告私下联系渠道尚未配置；不要声称仓库已有可用的私密漏洞披露渠道。正式公开前必须填写并验证 `SECURITY.md` 的私下报告方式。

## 测试与交付

常用命令：

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm quality
pnpm exec wrangler deploy --dry-run
```

`pnpm dev` 会构建静态资源、提示应用本地 D1 migration（首次运行可能需要确认），再启动 Vite 和 Wrangler。测试应在 Cloudflare Workers runtime 中运行，仅使用虚构数据和隔离的 Miniflare D1/R2；不得触碰真实账号、消息、秘密或生产数据库。

- 安全敏感逻辑、隐私边界、API 权限、并发/限流、Markdown/文件引用、D1 migration、i18n 回退应有针对性正常、边界、恶意和失败测试；媒体测试需覆盖流式请求上限、R2/D1 双重失败重试以及并发重复群邀请。
- 不得为通过测试而放宽生产验证；测试不得依赖生产凭据。
- 交付前检查格式/类型/测试/构建、`git diff --check`（若存在 Git 元数据）、锁文件和打包产物，并扫描 `.env`、D1 数据、`.wrangler` 本地状态、R2 文件及构建输出是否误入版本控制/发布包。
- 所有 Git 提交标题使用英文 Conventional Commit 格式：`type(scope): concise summary`（scope 可省略），例如 `feat: add group member controls`、`fix(worker): hide blocked group previews`。类型应准确表达变更；不要使用模糊或与实际改动不符的提交标题。
- 如构建或测试未通过，明确报告并修复；不得声称通过未实际运行的检查。
