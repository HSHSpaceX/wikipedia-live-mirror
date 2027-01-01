/**
 * 页面壳与通用 UI 组件（纯服务端渲染，零客户端 JS）。
 * 站点外观参考维基百科 Vector 2022 的阅读版式：顶部搜索栏 + 单栏正文。
 */
import { escapeHtml } from "./urls.js";
import { basePathFor, hostForLang, VERSION } from "./config.js";

export const SITE_NAME = "维基百科实时镜像";
export const REPO_URL = "https://github.com/HSHSpaceX/wikipedia-live-mirror";

export function langBase(lang, defaultLang) {
  return basePathFor(lang, defaultLang);
}

export function renderHeader({ lang, defaultLang, query = "" }) {
  const base = langBase(lang, defaultLang);
  const isDefault = lang === defaultLang;
  return `<header class="mirror-header">
  <div class="mirror-header-inner">
    <a class="mirror-brand" href="${base}/" aria-label="返回首页">
      <img src="/assets/logo.svg" alt="" width="40" height="40" decoding="async">
      <span class="mirror-brand-text"><strong>维基百科</strong><small>${isDefault ? "实时镜像" : `实时镜像 · ${escapeHtml(lang)}`}</small></span>
    </a>
    <form class="mirror-search" action="${base}/search" method="get" role="search">
      <input type="search" name="q" value="${escapeHtml(query)}" placeholder="搜索维基百科" aria-label="搜索维基百科" autocomplete="off" required>
      <button type="submit">搜索</button>
    </form>
    <nav class="mirror-nav" aria-label="快捷入口">
      <a href="${base}/wiki/Special:Random">随机条目</a>
      <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>
    </nav>
  </div>
</header>`;
}

export function renderFooter({ lang, defaultLang }) {
  const base = langBase(lang, defaultLang);
  return `<footer class="mirror-footer">
  <div class="mirror-footer-inner">
    <p>本站是维基百科的<b>实时只读镜像</b>，内容来自 <a href="https://${escapeHtml(hostForLang(lang))}/" target="_blank" rel="noopener noreferrer">维基百科</a>，文字与媒体遵循 <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a> 许可。</p>
    <p class="mirror-footer-meta"><a href="${base}/">首页</a> · <a href="${base}/wiki/Special:Random">随机条目</a> · <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">开源仓库</a> · v${VERSION}</p>
  </div>
</footer>`;
}

export function renderShell({
  lang,
  defaultLang,
  title,
  description = "",
  content,
  query = "",
  noindex = false,
  bodyClass = "",
}) {
  const fullTitle = title ? `${title} - ${SITE_NAME}` : `${SITE_NAME} · 维基百科，自由的百科全书`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
${noindex ? '<meta name="robots" content="noindex,follow">\n' : ""}<title>${escapeHtml(fullTitle)}</title>
${description ? `<meta name="description" content="${escapeHtml(description)}">\n` : ""}<link rel="icon" href="/assets/favicon.svg?v=w-2027" type="image/svg+xml">
<link rel="stylesheet" href="/assets/mirror.css?v=${VERSION}">
</head>
<body class="mirror-body ${bodyClass}">
${renderHeader({ lang, defaultLang, query })}
${content}
${renderFooter({ lang, defaultLang })}
</body>
</html>`;
}

/** 渲染正文重写中的外链属性（给正文里的外链添加 target/rel）已在 HTML 重写中处理，这里只负责页面装配 */
export function renderArticlePage({
  lang,
  defaultLang,
  title,
  displayTitle,
  description = "",
  bodyHtml,
  upstreamUrl,
  remoteCss = [],
  cachedAt = "",
}) {
  const cssTags = remoteCss
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("\n");
  const tools = [
    `<span class="article-badge">实时镜像</span>`,
    `<a href="${escapeHtml(upstreamUrl)}" target="_blank" rel="noopener noreferrer">查看维基原文</a>`,
    `<a href="?refresh=1">刷新本页</a>`,
  ].join("");
  const content = `<main class="mirror-main">
  <article class="mirror-article">
    <div class="article-tools">${tools}</div>
    <h1 class="firstHeading">${escapeHtml(displayTitle)}</h1>
    ${description ? `<p class="article-desc">${escapeHtml(description)}</p>` : ""}
    <div class="mw-parser-output" lang="${escapeHtml(lang)}" dir="ltr">${bodyHtml}</div>
  </article>
</main>`;
  const html = renderShell({
    lang,
    defaultLang,
    title: displayTitle,
    description,
    content,
    bodyClass: "page-article",
  });
  if (!cssTags) return html;
  // 远端样式表（可选）：放在 mirror.css 之前，确保我们的布局规则优先生效
  return html.replace(`<link rel="stylesheet" href="/assets/mirror.css`, `${cssTags}\n<link rel="stylesheet" href="/assets/mirror.css`);
}

export function renderErrorPage({ lang, defaultLang, status = 500, heading = "出错了", message = "", detail = "" }) {
  const base = langBase(lang, defaultLang);
  const content = `<main class="mirror-main">
  <section class="mirror-message">
    <div class="message-code">${Number(status) || 500}</div>
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
    ${detail ? `<pre class="message-detail">${escapeHtml(detail)}</pre>` : ""}
    <div class="message-actions">
      <a class="btn" href="${base}/">返回首页</a>
      <a class="btn btn-primary" href="${base}/wiki/Special:Random">看个随机条目</a>
    </div>
  </section>
</main>`;
  return renderShell({ lang, defaultLang, title: heading, content, noindex: true, bodyClass: "page-error" });
}

export function renderSearchPage({ lang, defaultLang, query, results, error = "" }) {
  const base = langBase(lang, defaultLang);
  const items = results
    .map(
      (r) => `<li class="search-result">
      <a class="search-result-title" href="${base}/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}">${escapeHtml(r.title)}</a>
      <p class="search-result-snippet">${escapeHtml(r.snippet || "")}</p>
    </li>`,
    )
    .join("\n");
  const body = error
    ? `<p class="search-error">搜索暂时不可用：${escapeHtml(error)}</p>`
    : results.length
      ? `<ol class="search-results">${items}</ol>`
      : `<p class="search-empty">没有找到与“${escapeHtml(query)}”相关的条目。可以换个关键词，或直接访问 <a href="${base}/wiki/Special:Random">随机条目</a>。</p>`;
  const content = `<main class="mirror-main mirror-main-narrow">
  <section class="search-page">
    <h1>搜索</h1>
    <form class="search-page-form" action="${base}/search" method="get" role="search">
      <input type="search" name="q" value="${escapeHtml(query)}" placeholder="输入关键词" aria-label="搜索维基百科" autofocus required>
      <button type="submit">搜索</button>
    </form>
    ${query ? body : '<p class="search-empty">输入关键词，搜索维基百科的全部条目。</p>'}
  </section>
</main>`;
  return renderShell({
    lang,
    defaultLang,
    title: query ? `搜索：${query}` : "搜索",
    content,
    query,
    noindex: true,
    bodyClass: "page-search",
  });
}

/**
 * 极简 404 页：只有一个维基百科图标、404 和一个原站链接。
 * 用于条目不存在、镜像不支持的特殊页面（如登录）以及未知路径。
 */
export function renderNotFoundPage({ lang = "zh", originalUrl = "", message = "这个页面在镜像里不存在。" } = {}) {
  const href = escapeHtml(originalUrl || "https://zh.wikipedia.org/");
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<link rel="icon" href="/assets/favicon.svg?v=w-2027" type="image/svg+xml">
<title>404 - 维基百科</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;background:#f8f9fa;color:#202122;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  main{text-align:center;padding:32px 24px;max-width:92vw}
  img{width:88px;height:88px;display:block;margin:0 auto 8px}
  h1{margin:0;font-size:64px;line-height:1.1;font-weight:700;letter-spacing:1px;color:#202122}
  p{margin:10px 0 22px;color:#54595d;font-size:15px}
  a{display:inline-block;padding:9px 20px;border-radius:6px;background:#3366cc;color:#fff;text-decoration:none;font-size:15px}
  a:hover{background:#2a4b8d}
</style>
</head>
<body>
<main>
  <img src="/assets/wikipedia-icon.svg" alt="维基百科" width="88" height="88">
  <h1>404</h1>
  <p>${escapeHtml(message)}</p>
  <a href="${href}" rel="noopener">在原站访问</a>
</main>
</body>
</html>`;
}
