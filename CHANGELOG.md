# Changelog

## v1.0.0 — 2027-01-01

首个公开版本。

### 核心

- Cloudflare Pages Functions 入口 `functions/[[path]].js` + 独立 Worker 入口 `src/worker.js`。
- 条目抓取：Parsoid REST（`/api/rest_v1/page/html/<title>`）→ 原生 Parsoid（`/w/rest.php/v1/page/<title>/html`）→ `action=parse` 三级回退。
- HTML 重写：站内链接、跨语言/姐妹项目链接、`src`、`srcset`、`poster`、`background`、`<source>`、`<track>`、内联 `style` 与 `<style>` 块全部映射到镜像路由。
- 媒体代理 `/media/:host/*`：仅允许 `upload.wikimedia.org`、`maps.wikimedia.org`；透传 `Content-Type`、`ETag`、`Range` 相关头；浏览器缓存 7 天、边缘缓存 30 天。
- `/w/*` 静态资源与样式表代理，CSS 中的 `url()`、`@import` 自动重写。
- 首页聚合：今日特色条目、每日图片、最受关注、历史上的今天。
- 搜索页：代理 MediaWiki `list=search`。
- 随机条目：`/wiki/Special:Random` 跟随上游 302。
- 安全：剥离 `<script>`、事件处理器、`<base>`、`<link>`；页面零客户端 JS；`script-src 'none'` CSP；媒体主机白名单。
- 缓存：Cloudflare Cache API，可通过 `MIRROR_TTL_*` 调整；`?refresh=1` 强制回源。
- 界面：内置参考 Vector 2022 的响应式样式表（无需加载维基原始皮肤 CSS）；可选 `MIRROR_REMOTE_CSS=1` 加载原始样式表。

### 工程

- 33 项单元 / 路由集成测试（`node --test`，零依赖）。
- 零依赖本地开发服务器（`--mock` 可离线预览）。
- 冒烟脚本：直连维基百科或检查已部署站点。
- `wrangler.toml`（Pages）与 `wrangler.worker.toml`（Workers，可选）。
- GitHub Actions CI。
