/**
 * 维基百科原生界面（Vector 2022）直出：
 * 直接抓取维基百科完整页面 HTML，保留它自己的 <head> 样式表、<body> 结构和 class，
 * 只把链接/图片/样式表地址改写到镜像路由，并移除所有脚本（纯只读、零客户端 JS）。
 */
import { mapUrl, decodeEntities, encodeAttr } from "./urls.js";
import { rewriteCss } from "./css.js";
import { rewriteHtmlFragment, parseUpstreamHtml } from "./html.js";
import { basePathFor, ZH_VARIANTS, VERSION } from "./config.js";

const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const SCRIPT_SELF_RE = /<script\b[^>]*\/>/gi;
const BASE_RE = /<base\b[^>]*>/gi;
const META_REFRESH_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi;
const VIEWPORT_RE = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/gi;
const LINK_RE = /<link\b[^>]*>/gi;
const STYLE_BLOCK_RE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const EVENT_ATTR_RE = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi;

function stripEventAttrs(attrs = "") {
  return String(attrs).replace(EVENT_ATTR_RE, "");
}

function getAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
}

/** 处理原生页面的 <head>：保留样式表与内联样式，去掉脚本、图标、预加载等无关项 */
function rewriteHead(head, ctx) {
  let out = String(head || "");
  out = out.replace(SCRIPT_RE, "").replace(SCRIPT_SELF_RE, "");
  out = out.replace(BASE_RE, "");
  out = out.replace(META_REFRESH_RE, "");
  // 统一成响应式视口，下面会重新插入
  out = out.replace(VIEWPORT_RE, "");

  out = out.replace(LINK_RE, (tag) => {
    const rel = getAttr(tag, "rel").toLowerCase();
    if (!/\bstylesheet\b/.test(rel)) return "";
    const raw = decodeEntities(getAttr(tag, "href")).trim();
    if (!raw) return "";
    const mapped = mapUrl(raw, ctx);
    // 只保留能走镜像自身的样式表（CSP style-src 'self' 也会拦掉未知外站）
    if (!mapped.startsWith("/")) return "";
    const media = decodeEntities(getAttr(tag, "media")).trim();
    return `<link rel="stylesheet" href="${encodeAttr(mapped)}"${media ? ` media="${encodeAttr(media)}"` : ""}>`;
  });

  out = out.replace(STYLE_BLOCK_RE, (whole, attrs, css) => {
    return `<style${stripEventAttrs(attrs)}>${rewriteCss(css, ctx)}</style>`;
  });

  const extras = [
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<link rel="icon" href="/assets/favicon.svg?v=w-2027" type="image/svg+xml">',
  ];
  if (!/<meta\b[^>]*charset=/i.test(out)) extras.unshift('<meta charset="utf-8">');
  return `${extras.join("\n")}\n${out.trim()}`;
}

/** 去掉维基的 CentralAutoLogin 跟踪像素（它指向 login.wikimedia.org，镜像里不存在） */
function stripTracking(html) {
  return String(html)
    .replace(/<noscript\b[^>]*>(?:(?!<\/noscript\s*>)[\s\S])*CentralAutoLogin[\s\S]*?<\/noscript\s*>/gi, "")
    .replace(/<img\b[^>]*CentralAutoLogin[^>]*>/gi, "");
}

/** 把原生页面的搜索表单改到镜像自己的 /search（搜索框参数 search → q，变体写入隐藏字段） */
function rewriteForms(html, base, variant = "") {
  return String(html).replace(/<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi, (whole, attrs, inner) => {
    const isSearch =
      /name\s*=\s*["'](?:search|q)["']/i.test(inner) ||
      /Special:Search/i.test(attrs) ||
      /\bsearchform\b/i.test(attrs);
    if (!isSearch) return whole;

    let newAttrs = stripEventAttrs(attrs);
    if (/\baction\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i.test(newAttrs)) {
      newAttrs = newAttrs.replace(/\baction\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `action="${base}/search"`);
    } else {
      newAttrs += ` action="${base}/search"`;
    }
    if (!/\bmethod\s*=/i.test(newAttrs)) newAttrs += ' method="get"';

    let newInner = inner.replace(/<input\b(?=[^>]*\bname\s*=\s*["']title["'])[^>]*>/gi, "");
    newInner = newInner.replace(/\bname\s*=\s*["']search["']/gi, 'name="q"');
    if (variant && !/name\s*=\s*["']variant["']/i.test(newInner)) {
      newInner += `<input type="hidden" name="variant" value="${variant}">`;
    }
    return `<form${newAttrs}>${newInner}</form>`;
  });
}

function encodeTitle(title) {
  return encodeURIComponent(String(title || "").replace(/ /g, "_"));
}

const REPO_URL = "https://github.com/HSHSpaceX/wikipedia-live-mirror";
const REPO_NAME = "HSHSpaceX/wikipedia-live-mirror";

/** 左下角悬浮 GitHub 仓库徽标（图标 + 仓库名 + 当前版本），点击跳转仓库 */
function buildRepoBadge() {
  return `<a class="mirror-repo-badge" href="${REPO_URL}" target="_blank" rel="noopener noreferrer" aria-label="GitHub 仓库：${REPO_NAME}（v${VERSION}）">
<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
<span class="mirror-repo-name">${REPO_NAME}</span><span class="mirror-repo-version">v${VERSION}</span>
</a>
<style>.mirror-repo-badge{position:fixed;left:10px;bottom:10px;z-index:2147483640;display:inline-flex;align-items:center;gap:6px;max-width:calc(100vw - 20px);padding:5px 10px;background:#f8f9fa;border:1px solid #a2a9b1;border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.18);color:#202122;text-decoration:none;font:12px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}.mirror-repo-badge:hover{background:#eaecf0;color:#3366cc}.mirror-repo-badge svg{flex:none}.mirror-repo-name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mirror-repo-version{flex:none;color:#54595d;font-weight:500}.mirror-repo-badge:hover .mirror-repo-version{color:#3366cc}@media (max-width:480px){.mirror-repo-badge{left:6px;bottom:6px;padding:4px 8px;font-size:11px;gap:4px}}</style>`;
}

/**
 * 把维基百科原生完整 HTML 改写成镜像可访问的页面。
 * ctx = { lang, host, defaultLang, variant? }；base 如 "" 或 "/lang/en"
 */
export function rewriteNativePage(source, ctx, options = {}) {
  const base = options.base ?? basePathFor(ctx.lang, ctx.defaultLang);
  let src = stripTracking(String(source || "").replace(SCRIPT_RE, "").replace(SCRIPT_SELF_RE, ""));

  const htmlOpen = /<html\b([^>]*)>/i.exec(src);
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(src);
  const bodyMatch = /<body\b([^>]*)>([\s\S]*?)<\/body\s*>/i.exec(src);
  const meta = parseUpstreamHtml(src);

  const head = rewriteHead(headMatch ? headMatch[1] : "", ctx);
  let bodyInner = bodyMatch ? bodyMatch[2] : src;
  bodyInner = rewriteForms(bodyInner, base, ZH_VARIANTS.has(ctx.variant) ? ctx.variant : "");
  bodyInner = rewriteHtmlFragment(bodyInner, ctx);
  bodyInner = buildRepoBadge() + bodyInner;

  const htmlAttrs = htmlOpen && htmlOpen[1].trim() ? stripEventAttrs(htmlOpen[1]) : ` lang="${ctx.lang}" dir="ltr"`;
  const bodyAttrs = bodyMatch && bodyMatch[1].trim() ? stripEventAttrs(bodyMatch[1]) : ' class="skin-vector mediawiki"';

  const html = `<!DOCTYPE html>\n<html${htmlAttrs}>\n<head>\n${head}\n</head>\n<body${bodyAttrs}>${bodyInner}</body>\n</html>`;
  return {
    html,
    title: meta.title,
    description: meta.description,
  };
}
