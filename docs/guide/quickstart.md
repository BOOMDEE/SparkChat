# 本地开发

## 环境要求

- Node.js 22.12 或更高版本
- pnpm 11.25 或更高版本

在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 会先构建前端、对本地 Wrangler D1 应用 migration，再并行启动 Vite 与 Wrangler。打开 `http://localhost:5173`；Vite 将 `/api` 转发到 `http://127.0.0.1:8787`。本地数据位于被忽略的 `.wrangler/`，不会访问远程数据库。

## 常用检查

```bash
pnpm db:local:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm quality
pnpm exec wrangler deploy --dry-run
```

不要提交 `.wrangler/`、`.env`、真实 D1 ID、账号数据或任何秘密。
