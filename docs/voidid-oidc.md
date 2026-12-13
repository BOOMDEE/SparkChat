# VoidID OIDC 配置

SparkChat 的 VoidID 入口使用服务端 authorization-code + PKCE。Worker 从 `https://account.boomdee.dpdns.org/api/auth/.well-known/openid-configuration` discovery，校验 issuer、state、nonce、PKCE、JWT 签名/issuer/audience/expiry，并调用 userinfo 校验 `sub`。成功后复用既有 D1 `sessions` 与 `sparkchat_session` HttpOnly、SameSite cookie。

## 必需的 Worker secrets/vars

- `VOIDID_CLIENT_ID`：VoidID 管理员注册的 client ID。
- `VOIDID_CLIENT_SECRET`：仅 Worker secret，绝不注入前端、localStorage 或响应。
- `VOIDID_REDIRECT_URI`：必须与 VoidID client 注册值逐字一致，通常为 `https://<SparkChat-host>/api/auth/voidid/callback`。

可选前端构建变量 `VITE_VOIDID_ENABLED=false` 可隐藏主入口；默认显示入口，但配置缺失或 discovery/network 失败会回到 SparkChat ID/密码表单。SparkChat ID/密码登录、注册始终保留。

## 账户映射

`oidc_identities` 只以 `(issuer, subject)` 映射到已经存在的 SparkChat 用户。回调不会按 email、昵称或其他字段自动并户；未明确映射的 VoidID 主体会失败并回到登录页，不会静默切换身份。当前仓库没有安全的交互式绑定流程，因此管理员需要通过受控运维流程写入映射，或后续另行实现要求当前 SparkChat 会话、重新认证并显示确认的绑定流程。

## 测试与上线边界

`tests/oidc.test.ts` 使用 mock discovery/claims 测试 discovery、PKCE 与失败校验；没有真实 VoidID client credentials，也没有声称端到端生产登录完成。上线前管理员必须注册 client、准确登记回调 URI、设置 Worker secrets/vars、应用 migration `0006_oidc_identity.sql`，并为每个用户完成明确的 issuer+sub 映射。无这些配置时，标准 SparkChat ID/密码流程仍可用。
