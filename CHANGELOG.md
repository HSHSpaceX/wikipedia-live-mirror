# Changelog

## v1.1.0 — 2027-01-01

默认改为直出维基百科原生界面（Vector 2022 皮肤）。

### 新增

- `src/native.js`：抓取维基百科完整页面 HTML（含原生顶栏、搜索框、侧边栏、目录、页脚与 `load.php` 样式表），重写链接/媒体/样式后原样直出。
- `MIRROR_UI=classic`：可切回内置精简读页；原生抓取失败时自动回退到 Parsoid 读页。
- `/w/` 代理支持 `/w/static/...`（还原上游 `/static/...` 图标与字标），CSS 里的 `/static/`、`/resources/`、`/skins/` 统一走 `/w/` 代理。
- URL 重写补齐原生页面常见的根相对路径：`/w/index.php?title=...` → `/wiki/...`，`/static/...` → `/w/static/...`。
- 首页、搜索页均支持直出原生页面；原生页面搜索表单自动改为镜像 `/search`。
- 测试新增原生页面重写、表单改写、静态资源代理与回退用例（42 项）。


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
