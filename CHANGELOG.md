# Changelog

## v1.2.2 — 2027-01-01

针对 iPad 上“原图能打开、页面里的缩略图不显示”的修复。

### 修复

- **缩略图格式协商**：维基媒体缩略图会根据 `Accept` 返回 WebP / AVIF 等新格式，旧款 iPad Safari 无法解码时页面里的缩略图就全部空白，而原图是 JPEG/PNG 静态文件所以能打开。媒体代理现在固定向上游声明只接受 JPEG / PNG / GIF / SVG，并显式用 `q=0` 拒绝 WebP / AVIF / JPEG XL；若上游仍返回 WebP/AVIF，自动用最严格的 `Accept` 重试一次。
- **旧缓存绕过**：改写后的媒体地址追加内部缓存版本参数 `?mwv=2`（转发上游前自动剥离），让 Safari 与 Cloudflare 边缘缓存都重新拉取缩略图，不再命中之前缓存的破图响应。
- 更新媒体 URL 映射相关测试，并新增 WebP 协商重试与缓存参数剥离用例（共 62 项）。

## v1.2.1 — 2027-01-01

修复搜索入口与 iPad（Safari）图片不显示。

### 修复

- **搜索按钮**：`/wiki/Special:Search`（Vector 2022 折叠搜索图标、旧搜索链接）不再返回 404，统一改写到镜像 `/search`；`/w/index.php?title=Special:Search&search=关键词` 与 `/w/index.php?search=关键词` 也映射到 `/search?q=关键词`。空关键词的 `/search` 同样直出维基百科原生搜索页，可直接输入关键词搜索。
- **iPad / Safari 图片不显示**：媒体代理固定向上游发送通用 `Accept`（不转发 Safari 的 `image/avif` 协商），规范化 `Content-Type`（剥离参数、`application/octet-stream` 按扩展名兜底）；图片响应完整缓冲后按实际字节数设置 `Content-Length`，流式响应不再透传上游可能不一致的 `Content-Length`，避免 Safari 因 MIME 或长度不匹配拒绝渲染。
- 新增搜索入口映射、Special:Search 直出、媒体 MIME/长度规范化测试（共 61 项）。

## v1.2.0 — 2027-01-01

按线上反馈修复图片加载、原生按钮与中文变体切换。

### 修复

- **图片加载失败**：媒体请求改用浏览器式 User-Agent + 项目标识，`Referer` 改为上游维基域名（`commons.wikimedia.org` / `zh.wikipedia.org` 等）；遇到 403/408/429/5xx 时换 `Referer` 重试一次；不再缓存失败响应，避免一次限流被边缘缓存放大。
- **登录等按钮跳到原站**：`Special:` 页面（登录、创建账号、参数设置等）不再直出镜像自制页面，统一返回极简 **404 页**（维基百科图标 + `404` + “在原站访问”按钮）；`m.wikipedia.org` 手机域名链接、`mobileaction=toggle_view_mobile|desktop` 均改写回镜像。
- **语言切换**：中文页面支持 **简体 / 繁體 / 粵語** 切换。原生语言菜单里的 `/zh-hans/…`、`/zh-hant/…`、`/zh-cn/…` 等变体链接改写到 `/wiki/…?variant=…`，站内链接与搜索表单自动保留变体；左上角（左下角）额外提供固定的“简体 / 繁體 / 粵語”切换条；粤语走 `/lang/zh-yue/wiki/…`。
- **移动版 / 桌面版视图**：页脚“移动版视图 / 桌面版视图”链接改写为 `?view=mobile` / `?view=desktop`，写入 `mirror_view` Cookie 后以 302 回到原页面；手机视图请求上游时带 `mf_useformat=true`（Minerva 皮肤），桌面视图恢复 Vector 2022。
- **其他项目链接**：`foundation.wikimedia.org`、`wikifunctions.org`、`wikitech.wikimedia.org` 等基金会站点映射到 `/lang/<code>/…`，不再跳回原站。
- 移除原生页面中的 `CentralAutoLogin` 跟踪像素。

### 测试

- 新增中文变体、手机版切换、跟踪像素移除、媒体 Referer/重试等用例，共 56 项。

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
