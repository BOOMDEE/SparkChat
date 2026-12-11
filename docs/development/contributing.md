# 测试与贡献

提交前在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm quality
pnpm exec wrangler deploy --dry-run
```

`pnpm quality` 组合运行类型检查、ESLint、Workers runtime 测试和生产构建。安全敏感逻辑、隐私权限、E2EE、附件授权和 migration 应保持针对性的正常、边界与失败测试。

请阅读根目录的 `CONTRIBUTING.md`、`CODE_OF_CONDUCT.md` 和 `SECURITY.md`。提交标题使用英文 Conventional Commit，例如 `feat: add group member controls`。不要将真实密钥、生产数据、`.wrangler/` 状态或构建输出提交到仓库。
