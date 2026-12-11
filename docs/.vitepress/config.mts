import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'SparkChat 文档',
  description: 'SparkChat 自托管单服务器聊天应用中文文档',
  cleanUrls: true,
  lastUpdated: true,
  themeConfig: {
    logo: '/screenshots/login.png',
    nav: [
      { text: '首页', link: '/' },
      { text: '快速开始', link: '/guide/quickstart' },
      { text: '功能与边界', link: '/guide/features' },
      { text: 'GitHub', link: 'https://github.com/BOOMDEE/SparkChat' },
    ],
    sidebar: [
      { text: '开始使用', items: [
        { text: '项目概览', link: '/guide/features' },
        { text: '本地开发', link: '/guide/quickstart' },
        { text: '部署应用', link: '/guide/deploy' },
      ] },
      { text: '使用说明', items: [
        { text: '账号、好友与群组', link: '/guide/account-and-chat' },
        { text: '加密、附件与备份', link: '/guide/security' },
        { text: '隐私与已知限制', link: '/guide/limits' },
      ] },
      { text: '开发参考', items: [
        { text: '架构与数据', link: '/development/architecture' },
        { text: '测试与贡献', link: '/development/contributing' },
      ] },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/BOOMDEE/SparkChat' }],
    search: { provider: 'local' },
    footer: { message: 'Apache-2.0 · SparkChat', copyright: '基于仓库事实编写，部署状态以实际环境为准' },
  },
})
