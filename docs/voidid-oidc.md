# VoidID OIDC 配置与现有账号绑定

SparkChat 的 VoidID 入口使用服务端 authorization-code + PKCE。Worker 从 `https://account.boomdee.dpdns.org/api/auth/.well-known/openid-configuration` discovery，校验 issuer、state、nonce、PKCE、JWT 签名、issuer、audience/authorized party（多 audience 时必须有匹配的 `azp`）、`exp`、`iat`，并调用 userinfo 确认 `sub` 与 ID token 相同。成功登录复用既有 D1 `sessions` 与 `sparkchat_session` HttpOnly、SameSite cookie。

## 配置与入口门控

- `VOIDID_CLIENT_ID`：VoidID 管理员注册的 client ID。
- `VOIDID_CLIENT_SECRET`：仅 Worker secret，绝不注入前端、localStorage 或响应。
- `VOIDID_REDIRECT_URI`：必须逐字设置为 `https://sparkchat.boomdee.dpdns.org/api/auth/voidid/callback`，并与 VoidID client 注册值完全一致；Worker 会拒绝其他回调值。

前端初始不显示 VoidID。它只在同源 `GET /api/auth/voidid/availability` 明确返回 `available: true` 后显示，并在用户点击前再次检查。Worker 仅在三个配置值齐全、回调 URI 精确匹配，且 VoidNexus 的 `/api/health` 与 OIDC discovery 都成功并通过校验时返回可用；缺配置时不发出外部探测请求。探测最多等待 4 秒且不缓存；服务或 discovery 异常、超时、响应无效都会返回不可用。登录界面每 30 秒重新检查，并在用户切回页面时重查，因此失败后会自动隐藏入口。客户端不接收 client ID 或 client secret。

标准 SparkChat ID/密码登录、注册、原有临时账号与现存 session 不依赖这项探测，仍可继续使用；可用性接口在登录验证前返回，不读取或改写 SparkChat session。无须设置默认开启的前端构建开关。

## 未映射身份的明确绑定流程

SparkChat **不会**按 email、昵称、preferred username 或任何其他可变字段自动合并账号。唯一身份键是经过服务端校验的 `(issuer, sub)`；只有已经存在的映射才会直接登录。

当经过 OIDC callback 校验的 subject 尚未映射时，Worker 不创建新账号，也不登录任何账号。它创建一个 10 分钟、一次性、与同一浏览器授权流程绑定的 pending transaction，并通过短期 HttpOnly、SameSite=Strict cookie 绑定浏览器。前端显示明确的绑定说明：当前 VoidID 身份将绑定到当前 SparkChat 账号。

用户必须重新输入既有 SparkChat ID 和密码。即使浏览器当前已有 SparkChat session，服务端也不会把长期 session 当作重新认证；若已登录，重新认证的 ID 必须与当前 session 用户相同。密码验证成功只会把 transaction 标记为 `reauthenticated`，不会写入映射。用户还必须点击“确认绑定”；确认后才以原子操作写入 `oidc_identities (issuer, subject, user_id)`、消费 transaction 并建立该旧账号的新 session，因此原有聊天、关系、密钥和其他数据保持不变。

取消、密码错误、确认前离开、过期、state/nonce/PKCE/token/userinfo 校验失败、重放或 cookie/transaction 不匹配都不会写入映射。确认时数据库主键 `(issuer, subject)` 与唯一约束 `(user_id, issuer)` 原子保证唯一性：subject 已绑定另一用户、该旧账号已有不同 VoidID、或任何并发冲突都会拒绝且不覆盖已有记录。失败后恢复路径是重新开始 VoidID 流程或使用标准 SparkChat ID/密码登录。

## 测试与上线边界

`src/client/voidid.test.tsx` 验证前端只接受明确的可用响应，并确认不可用时仍显示 ID/密码表单；`tests/worker.test.ts` 覆盖缺配置时不做外部探测、健康和 discovery 成功时可用、健康/服务异常时隐藏。现有测试继续覆盖重新认证后明确确认绑定成功、取消/未确认无副作用、subject/email 不自动合并、已占用 subject/用户 issuer 冲突、过期和重放拒绝，以及原账号 session/data 保留。没有真实 VoidID client credentials，也没有声称端到端生产登录完成。上线前管理员必须注册 client、准确登记回调 URI、设置 Worker secrets/vars，并应用 `0006_oidc_identity.sql` 与 `0007_oidc_binding.sql`。不需要手工写入映射。
