# Wikipedia Live Mirror · 维基百科实时镜像

[![CI](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml/badge.svg)](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Cloudflare Pages](https://img.shields.io/badge/deploy-Cloudflare%20Pages-F38020?logo=cloudflare&logoColor=white)](https://pages.cloudflare.com/)

一个**开源、零依赖、零存储**的维基百科实时只读镜像：把仓库连接到 Cloudflare Pages 即可上线。  
默认**直出维基百科原生界面（Vector 2022 皮肤）**：抓取维基百科完整页面 HTML，保留原生导航栏、目录、样式表与排版，只把链接与资源改写到镜像路由。  
条目内容在边缘节点实时向维基百科获取，**图片、SVG、数学公式、音频、视频、内联样式全部经镜像自己的 `/media` 代理加载**，因此在无法直连 `upload.wikimedia.org` 的网络环境里也能正常显示。

> **使用前请阅读 [合法使用声明（DISCLAIMER）](./DISCLAIMER.md)。** 本项目为非官方开源项目，与维基媒体基金会（Wikimedia Foundation）无关；所有内容来自维基百科，文字与媒体遵循 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh) 许可，页面底部已保留署名与来源。不得将本项目用于违法侵权、冒充官方或高频滥用。

---

## 特点

- **实时抓取**：每次缓存未命中都会向维基百科请求最新内容；条目 HTML 默认只做 5 分钟边缘缓存（可调为 0 = 每次回源）。
- **图片与媒体完整可用**：`src`、`srcset`、`poster`、`<source>`、`<track>`、内联 `style="background:url(...)"`、TemplateStyles `<style>` 里的 `url()` 全部重写到 `/media/<host>/...`，由边缘函数代理并做长期缓存，支持 `Range`（视频拖动）。
- **零依赖**：运行时代码全部是原生 ES Modules，不需要 `npm install` 就能测试、本地预览。
- **零存储**：不用 KV、D1、R2；只用 Cloudflare Cache API 做边缘缓存。
- **多端点回退**：条目 HTML 依次尝试 `api/rest_v1/page/html` → `w/rest.php/v1/page/.../html` → `action=parse`，任一可用即可阅读。
- **多语言 / 姐妹项目**：默认 `zh`，支持 `/lang/en/wiki/...`、`/lang/commons/wiki/File:...` 等；条目里的跨语言链接自动改写到镜像内部。
- **首页聚合（回退模式）**：原生首页抓取失败时退回今日特色条目、每日图片、最受关注、历史上的今天（来自维基官方 feed API）。
- **安全加固**：剥离上游 `<script>`、事件处理器、`<base>`、`<link>`；页面零客户端 JS，并下发 `script-src 'none'` 的 CSP。
- **原生界面（默认）**：条目页、首页、搜索页直接使用维基百科完整页面 HTML 与 Vector 2022 原生样式表（经 `/w/load.php` 代理），保留原生顶栏、搜索框、侧边栏、目录与页脚；原生样式表里的字体、图标、背景图也会自动改写。
- **精简读页回退**：原生页面抓取失败时自动回退到 Parsoid 精简读页；也可用 `MIRROR_UI=classic` 强制使用内置精简界面。
- **中文变体切换**：支持简体 / 繁體 / 粵語切换（原生语言菜单 + 页面固定的切换条）；站内链接与搜索自动保留变体。
- **移动版 / 桌面版视图**：页脚视图切换按钮有效，通过 `?view=mobile|desktop` + Cookie 记住选择。
- **极简 404**：不存在的条目与不支持的 `Special:` 页面（含登录）统一显示维基百科图标 + `404` + “在原站访问”链接，不用自制页面替代。

---

## 架构

```
浏览器
  │
  ▼
Cloudflare Pages（边缘）
  ├─ /assets/*          静态资源：mirror.css / logo.svg / favicon.svg（经 ASSETS 绑定）
  ├─ /                   首页：直出维基百科原生首页（缓存 10 分钟）
  ├─ /wiki/<标题>        条目页：原生完整 HTML（Vector 2022）→ 重写链接/媒体/样式表 → 直出（缓存 5 分钟）
  ├─ /search?q=          搜索结果页：直出原生 Special:Search 页面（缓存 2 分钟）
  ├─ /media/<host>/<path> 媒体代理：upload.wikimedia.org / maps.wikimedia.org / wikimedia.org REST 媒体（白名单，缓存 30 天）
  ├─ /w/<path>           wiki 静态资源 / 样式表代理（load.php、skins、static 等，CSS 里的 url() 会被重写）
  └─ /healthz            健康检查（返回版本号）
  │
  ├──► zh.wikipedia.org / en.wikipedia.org …   （条目、搜索、feed、随机条目）
  └──► upload.wikimedia.org                     （图片、音频、视频）
```

核心流程只有三步：

1. `src/upstream.js` 拉取维基百科原生完整页面 HTML；失败时回退到 Parsoid 多端点（`src/upstream.js` → `src/html.js` 精简读页）。
2. `src/native.js` + `src/html.js` + `src/urls.js` + `src/css.js` 把 HTML/CSS 里所有维基媒体地址改写为镜像路由，并保留原生 Vector 2022 的外壳与样式表：
   - `./条目` → `/wiki/条目`
   - `//upload.wikimedia.org/a/b.jpg 1.5x` → `/media/upload.wikimedia.org/a/b.jpg 1.5x`
   - `//en.wikipedia.org` + `/wiki/X` → `/lang/en/wiki/X`
   - CSS `url(//upload.wikimedia.org/...)` → `url("/media/upload.wikimedia.org/...")`
3. `src/proxy.js` 按白名单代理媒体与 `/w/` 资源，并做边缘缓存。

---

## 一键部署到 Cloudflare Pages

### 方式一：连接 Git 仓库（推荐）

1. 打开 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**，选择本仓库。
2. 构建配置：
   - Framework preset：`None`
   - Build command：**留空**
   - Build output directory：`public`
   - （仓库里的 `wrangler.toml` 已写好 `pages_build_output_dir = "public"` 与默认变量，Pages 会自动读取）
3. 点击 **Save and Deploy**，约 1 分钟上线，访问 `https://<项目名>.pages.dev`。
4. 可选：在 **Settings → Environment variables** 覆盖 `MIRROR_LANG`、`MIRROR_TTL_ARTICLE` 等（见下方变量表）。修改后需要重新部署一次。
5. 可选：在 **Custom domains** 绑定自己的域名（`*.pages.dev` 在部分网络环境可能不稳定）。

### 方式二：命令行直接上传

```bash
npm install -g wrangler
wrangler login
# 在仓库根目录执行：
wrangler pages deploy
# 首次会让你输入/选择项目名，之后即可得到线上地址
```

> 也可以把同一份代码部署为独立 Worker：`wrangler deploy --config wrangler.worker.toml`。

### 部署后自检

```bash
# 1) 版本号
curl https://<你的域名>/healthz
# 2) 条目页里应出现 /media/ 图片地址
curl -s https://<你的域名>/wiki/Python | grep -o 'src="/media/[^"]*' | head
# 3) 或者直接运行冒烟脚本
BASE_URL=https://<你的域名> npm run smoke
```

---

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MIRROR_LANG` | `zh` | 默认镜像语言（`zh`、`en`…，或 `commons`、`wiktionary` 等姐妹项目代号） |
| `MIRROR_UI` | `native` | `native` = 直出维基百科原生 Vector 2022 界面；`classic` = 使用内置精简读页 |
| `MIRROR_TTL_ARTICLE` | `300` | 条目 HTML 边缘缓存秒数；`0` = 不缓存、每次回源（更实时，但请求更多） |
| `MIRROR_TTL_HOME` | `600` | 首页缓存秒数 |
| `MIRROR_TTL_SEARCH` | `120` | 搜索页缓存秒数 |
| `MIRROR_REMOTE_CSS` | `0` | 仅 `MIRROR_UI=classic` 时生效：设为 `1` 时额外加载并代理维基百科原始 `load.php` 样式表 |
| `MIRROR_UA` | 项目默认 UA | 覆盖请求维基百科时使用的 User-Agent。**建议改成带你自己域名/邮箱的 UA**，符合[维基媒体 UA 政策](https://meta.wikimedia.org/wiki/User-Agent_policy) |
| `MIRROR_ACCEPT_LANGUAGE` | `zh-CN,zh;q=0.9,en;q=0.8` | 上游 `Accept-Language`（影响中文简繁转换等） |
| `UPSTREAM_TIMEOUT_MS` | `9000` | 单次上游请求超时毫秒数 |
| `MIRROR_DEBUG` | `0` | `1` 时错误页显示详细报错（排查用，生产建议关闭） |

本地定时预热缓存（可选）：用 cron 定期访问 `/wiki/常用条目?refresh=1` 即可。

---

## 路由一览

| 路由 | 作用 |
| --- | --- |
| `GET /` | 首页（默认语言） |
| `GET /lang/:lang` | 其他语言首页 |
| `GET /wiki/:title` | 条目页 / 文件页（默认语言）；`?variant=zh-hans\|zh-hant\|zh-cn\|zh-hk\|zh-tw…` 指定中文变体；`?view=mobile\|desktop` 切换手机/桌面视图 |
| `GET /zh-hans/:title` 等 | 中文变体路径别名（`zh-hans`、`zh-hant`、`zh-cn`、`zh-hk`、`zh-tw`、`zh-mo`、`zh-sg`、`zh-my`） |
| `GET /lang/:lang/wiki/:title` | 指定语言的条目页 / 文件页 |
| `GET /wiki/Special:Random` | 302 跳转到随机条目 |
| `GET /search?q=关键词` | 搜索结果页 |
| `GET /media/:host/*` | 媒体代理（`upload.wikimedia.org`、`maps.wikimedia.org`，以及 `wikimedia.org` 的 `/api/rest_v1/media/`） |
| `GET /w/*` | wiki 静态资源 / 样式表代理（`load.php`、`resources/`、`skins/`、`static/` 等） |
| `GET /healthz` | 健康检查（JSON，含版本号） |
| `GET /robots.txt` | 爬虫规则 |

给任意页面加 `?refresh=1` 可绕过边缘缓存强制回源，例如 `/wiki/Python?refresh=1`。

---

## 本地开发

需要 Node.js ≥ 20（无任何第三方依赖）：

```bash
# 1) 单元测试 + 路由集成测试（假上游，不需要联网）
npm test

# 2) 本地预览：离线 mock 模式（内置示例条目与示例图片）
node scripts/dev-server.mjs --mock
# 打开 http://localhost:8788/

# 3) 本地预览：真实上游（本机需要能访问 wikipedia.org）
node scripts/dev-server.mjs

# 4) 使用 wrangler 在 workerd 中预览（与线上 Pages 运行时一致）
npx wrangler pages dev
```

直连真实维基百科的冒烟测试：

```bash
npm run smoke                                # 从本机直连维基百科检查端点与媒体
BASE_URL=https://xxx.pages.dev npm run smoke # 检查已部署站点
```

---

## 为什么图片/媒体能正确显示？

上游页面（原生完整 HTML 或 Parsoid 片段）里的媒体地址有多种形态，本项目逐一处理：

| 位置 | 原始写法 | 重写后 |
| --- | --- | --- |
| 图片 | `<img src="//upload.wikimedia.org/.../220px-a.jpg">` | `/media/upload.wikimedia.org/.../220px-a.jpg` |
| 响应式图片 | `<img srcset="//upload.wikimedia.org/... 1.5x, //upload.wikimedia.org/... 2x">` | 每个候选都改为 `/media/...`，保留倍率描述符（文件名里的逗号不会被误切） |
| 视频/音频 | `<video poster="..."><source src="..."><track src="...">` | 同上，`poster`、`source`、`track` 全部代理 |
| 内联样式 | `style="background:url(//upload.wikimedia.org/...)"` | `style="background:url(&quot;/media/...&quot;)"` |
| TemplateStyles | `<style>.x{background:url(//upload.wikimedia.org/...)}</style>` | CSS `url()` 重写为 `/media/...` |
| 图片链接 | `<a href="./File:Example.jpg">` | `/wiki/File:Example.jpg`（文件页也能正常显示） |
| 跨语言链接 | `//en.wikipedia.org` + `/wiki/X` | `/lang/en/wiki/X` |

媒体代理的行为：

- 只允许 `upload.wikimedia.org`、`maps.wikimedia.org` 以及 `wikimedia.org` 的 `/api/rest_v1/media/` 路径（数学公式等，白名单杜绝开放代理）。
- 透传 `Content-Type`、`ETag`、`Content-Range`、`Accept-Ranges` 等响应头，支持 `Range` 请求（视频拖动进度条）。
- 浏览器缓存 7 天 + 边缘缓存 30 天（`cf.cacheEverything`），重复图片不再回源。
- 使用浏览器式 User-Agent（带项目标识）与上游维基 `Referer` 请求；遇到 403/429 等限流响应会换 `Referer` 重试一次，失败响应不写入缓存。

---

## 目录结构

```
.
├── functions/[[path]].js     # Cloudflare Pages Functions 入口（捕获全部路径）
├── src/
│   ├── app.js                # 路由与业务编排
│   ├── config.js             # 版本、语言/站点映射、TTL、白名单
│   ├── upstream.js           # 上游请求：UA、超时、原生页面抓取与 Parsoid 多端点回退
│   ├── native.js             # 维基百科原生完整 HTML（Vector 2022）重写与直出
│   ├── html.js               # HTML 解析与正文重写
│   ├── urls.js               # URL 映射与 srcset 重写
│   ├── css.js                # CSS url()/@import 重写
│   ├── proxy.js              # /media 与 /w 代理
│   ├── cache.js              # Cache API 封装
│   ├── home.js               # 首页 feed 聚合
│   ├── search.js             # 搜索
│   ├── ui.js                 # 页面外壳与模板
│   └── worker.js             # 独立 Worker 入口（可选）
├── public/
│   ├── _headers              # 静态资源缓存头
│   └── assets/               # mirror.css / logo.svg / favicon.svg / wikipedia-icon.svg
├── scripts/
│   ├── dev-server.mjs        # 零依赖本地开发服务器（--mock 离线预览）
│   └── smoke.mjs             # 冒烟测试（直连维基 / 线上站点）
├── test/                     # node:test 单元测试与路由集成测试
├── wrangler.toml             # Cloudflare Pages 配置
├── wrangler.worker.toml      # Cloudflare Workers 配置（可选）
└── .github/workflows/ci.yml  # CI：npm test + 尽量运行线上冒烟
```

---

## 已知限制

- **只读**：不支持编辑、登录、讨论页等写操作。
- **特殊页面**：`Special:Random` 支持；`Special:RecentChanges`、登录、创建账号等特殊页面不镜像，统一返回极简 404 页并提供原站访问链接。
- **无客户端 JS**：原生界面的样式与静态结构完整保留，但折叠框、下拉菜单、搜索联想、目录收起等依赖 JS 的交互不可用（原生 `client-nojs` 样式会给出无 JS 版式）。
- **依赖上游可达性**：Cloudflare 边缘节点需要能访问 `*.wikipedia.org` 与 `upload.wikimedia.org`。如果上游限流/维护，条目页会返回 502 友好提示页。
- **合规使用**：请遵守维基媒体[使用条款](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use/zh) 与 UA 政策，不要高频滥用；公共部署建议设置带自己联系方式的 `MIRROR_UA`。
- **简繁转换**：支持简体 / 繁體 / 粵語切换，由上游按变体路径（如 `/zh-hans/标题`）与 `Accept-Language` 返回；默认值可通过 `MIRROR_ACCEPT_LANGUAGE` 调整。
- 原生界面依赖上游 `load.php` 样式表与原生 HTML 结构；如果上游改版导致版面异常，可设置 `MIRROR_UI=classic` 切回内置精简读页。

---

## 参与贡献

欢迎提交 Issue 与 PR，见 [CONTRIBUTING.md](./CONTRIBUTING.md)。提交前请先跑 `npm test`。

## 合法使用声明

本项目仅用于合法的学习、技术研究与只读访问，与维基媒体基金会无关联，不代表官方服务。部署者应自行遵守所在地法律法规、维基媒体使用条款与 User-Agent 政策，不得用于侵权、冒充官方、高频滥用或绕过访问控制。完整条款见 [DISCLAIMER.md](./DISCLAIMER.md)。

## 许可

代码以 [MIT License](./LICENSE) 开源。维基百科文字与媒体内容遵循 CC BY-SA 4.0，版权归原作者与维基媒体基金会所有。
