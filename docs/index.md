---
layout: home
hero:
  name: SparkChat
  text: 自托管、单服务器范围的加密聊天
  tagline: 用 Cloudflare Workers、D1 与私有 R2 构建的简洁聊天应用
  image:
    src: /screenshots/chat.png
    alt: SparkChat 聊天界面
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/quickstart
    - theme: alt
      text: 查看功能
      link: /guide/features
features:
  - title: 端到端加密
    details: 新消息和聊天附件在浏览器端加密，私钥保存在本机 IndexedDB，不上传服务器。
  - title: 清晰的权限边界
    details: 好友、屏蔽、群邀请和资料可见性由 Worker 服务端执行，群组加入需要明确接受。
  - title: Cloudflare 原生
    details: Workers 处理 API，D1 保存结构化数据，私有 R2 保存媒体，Static Assets 托管前端。
---

## 从这里开始

- [了解实际功能与边界](/guide/features)
- [在本地启动开发环境](/guide/quickstart)
- [准备 Cloudflare 应用部署](/guide/deploy)
- [阅读架构与数据说明](/development/architecture)

> 当前项目版本为 0.2.0 Cloudflare 原生预览，不是稳定发行版或安全审计结论。本文档站只描述仓库中已实现或明确记录的内容。
