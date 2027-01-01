/**
 * 维基百科原生界面（Vector 2022）直出：
 * 直接抓取维基百科完整页面 HTML，保留它自己的 <head> 样式表、<body> 结构和 class，
 * 只把链接/图片/样式表地址改写到镜像路由，并移除所有脚本（纯只读、零客户端 JS）。
 */
import { mapUrl, decodeEntities, encodeAttr, escapeHtml } from "./urls.js";
import { rewriteCss } from "./css.js";
import { rewriteHtmlFragment, parseUpstreamHtml } from "./html.js";
import { basePathFor, ZH_VARIANTS } from "./config.js";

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

/**
 * 中文界面左下角的「简体 / 繁體 / 粵語」切换条。
 * 原生 Vector 2022 的变体菜单依赖脚本才能展开，这里额外放一个始终可见的入口。
 */
function buildVariantSwitcher(ctx, options = {}) {
  const lang = ctx.lang;
  if (lang !== "zh" && lang !== "zh-yue") return "";
  const defaultLang = ctx.defaultLang;
  const variant = ZH_VARIANTS.has(ctx.variant) ? ctx.variant : "";
  const title = options.title || "";
  const isHome = Boolean(options.isHome);
  const searchQuery = options.searchQuery || "";

  const hrefFor = (targetLang, targetVariant = "") => {
    const base = basePathFor(targetLang, defaultLang);
    const variantQuery = targetVariant ? `variant=${encodeURIComponent(targetVariant)}` : "";
    if (searchQuery) {
      return `${base}/search?q=${encodeURIComponent(searchQuery)}${variantQuery ? `&${variantQuery}` : ""}`;
    }
    if (isHome || !title) {
      return `${base}/${variantQuery ? `?${variantQuery}` : ""}`;
    }
    return `${base}/wiki/${encodeTitle(title)}${variantQuery ? `?${variantQuery}` : ""}`;
  };

  const items = [];
  if (lang === "zh-yue") {
    items.push({ label: "简体", href: hrefFor("zh", "zh-hans"), active: false });
    items.push({ label: "繁體", href: hrefFor("zh", "zh-hant"), active: false });
    items.push({ label: "粵語", href: hrefFor("zh-yue"), active: true });
  } else {
    items.push({ label: "简体", href: hrefFor("zh", "zh-hans"), active: variant === "zh-hans" || variant === "zh-cn" || variant === "zh-sg" || variant === "zh-my" });
    items.push({ label: "繁體", href: hrefFor("zh", "zh-hant"), active: variant === "zh-hant" || variant === "zh-tw" || variant === "zh-hk" || variant === "zh-mo" });
    items.push({ label: "粵語", href: hrefFor("zh-yue"), active: false });
  }

  const links = items
    .map(
      (it) =>
        `<a class="mirror-variant-link${it.active ? " is-active" : ""}" href="${encodeAttr(it.href)}"${it.active ? ' aria-current="true"' : ""}>${escapeHtml(it.label)}</a>`,
    )
    .join("");

  return `<nav class="mirror-variant-switch" aria-label="中文语言变体">${links}</nav>
<style>.mirror-variant-switch{position:fixed;left:10px;bottom:10px;z-index:2147483640;display:flex;align-items:center;gap:2px;padding:4px 6px;background:#f8f9fa;border:1px solid #a2a9b1;border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.18);font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}.mirror-variant-switch .mirror-variant-link{display:inline-block;padding:2px 8px;border-radius:5px;color:#3366cc;text-decoration:none}.mirror-variant-switch .mirror-variant-link:hover{background:#eaecf0}.mirror-variant-switch .mirror-variant-link.is-active{background:#3366cc;color:#fff;font-weight:600}@media (max-width:480px){.mirror-variant-switch{left:6px;bottom:6px;font-size:12px;padding:3px 4px}.mirror-variant-switch .mirror-variant-link{padding:2px 6px}}</style>`;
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
  if (options.switcher !== false) bodyInner = buildVariantSwitcher(ctx, options) + bodyInner;

  const htmlAttrs = htmlOpen && htmlOpen[1].trim() ? stripEventAttrs(htmlOpen[1]) : ` lang="${ctx.lang}" dir="ltr"`;
  const bodyAttrs = bodyMatch && bodyMatch[1].trim() ? stripEventAttrs(bodyMatch[1]) : ' class="skin-vector mediawiki"';

  const html = `<!DOCTYPE html>\n<html${htmlAttrs}>\n<head>\n${head}\n</head>\n<body${bodyAttrs}>${bodyInner}</body>\n</html>`;
  return {
    html,
    title: meta.title,
    description: meta.description,
  };
}
