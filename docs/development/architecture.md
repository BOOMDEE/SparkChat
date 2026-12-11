# 架构与数据

`src/worker.ts` 是 Fetch 入口：`/api` 和 `/api/*` 先进入 Worker，其余请求由 Workers Static Assets 提供，并支持 SPA 回退。`src/worker/routes.ts` 管理 API，`domain.ts` 负责密码、Cookie、输入边界和 Web Crypto 辅助，`policy.ts` 集中权限规则；`src/client/e2ee.ts` 与 `src/shared/e2ee.ts` 实现客户端密钥和 wire format。

D1 保存账号、公钥、隐私设置、会话摘要、关系、加密消息 envelope、媒体授权和元数据。私钥不进 D1。私有 R2 保存附件和头像对象；下载由 Worker 逐次鉴权。schema 变更按 `migrations/*.sql` 向前迁移。

当前聊天使用短轮询，不使用 WebSocket。生产路径不运行 Express、SQLite、Docker 或本地上传目录。
