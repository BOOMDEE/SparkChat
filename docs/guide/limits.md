# 隐私与已知限制

默认情况下，SparkChat ID 可在本服搜索；昵称、头像、SparkCall 用户名、在线状态和好友列表默认仅本人可见。用户可以分别调整资料字段的 `all`、`friends`、`self` 可见范围，以及私信、好友请求和群邀请范围。

Webhook 仅允许 HTTPS 默认端口，拒绝明显本地/私网/metadata 目标、认证信息和 URI fragment，且不跟随重定向。基于主机名的检查仍无法绝对消除 DNS 重绑定风险，部署者应自行评估风险。

密码使用 Workers Web Crypto 的 PBKDF2-HMAC-SHA-256；会话令牌只以摘要保存，Cookie 使用 HttpOnly 和 SameSite=Strict。写 API 要求同源 Origin 与 `X-SparkChat-Request` 标记，并有请求大小限制和 D1 限流。

项目是未经第三方审计的原型。部署者负责账号处理、备份、留存、删除和滥用响应规则。
