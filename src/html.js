/**
 * HTML 解析与重写：
 * 1. parseUpstreamHtml：从 Parsoid（或 action=parse）输出里拆出标题、描述、正文、样式表。
 * 2. rewriteHtmlFragment：重写正文里的链接、图片 src/srcset、音视频地址、内联样式，
 *    同时移除脚本、事件处理器、<base> 等不需要或不安全的内容。
 */
import { mapUrl, rewriteSrcset, decodeEntities, encodeAttr } from "./urls.js";
import { rewriteCss } from "./css.js";

const TITLE_SUFFIX_RE =
  /^(.*?)\s+[-–—]\s+[^-–—]*(?:维基百科|Wikipedia|维基教科书|维基语录|维基文库|维基新闻|维基导游|维基学院|维基词典|维基共享资源|维基数据|维基物种|Wiktionary|Wikibooks|Wikisource|Wikiquote|Wikinews|Wikiversity|Wikivoyage|Wikimedia Commons|Wikidata|Wikispecies|MediaWiki)[^-–—]*\s*$/iu;

export function cleanTitle(raw = "") {
  const text = decodeEntities(String(raw)).replace(/\s+/g, " ").trim();
  const m = TITLE_SUFFIX_RE.exec(text);
  return (m ? m[1] : text).trim();
}

/** 解析上游返回的完整 HTML 文档（Parsoid 输出），失败时也能处理纯片段 */
export function parseUpstreamHtml(html) {
  const source = String(html || "");
  const head = (/<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(source) || [])[1] || "";
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(source);
  const body = bodyMatch ? bodyMatch[1] : source;

  const title = cleanTitle((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source) || [])[1] || "");

  let description = "";
  let ogDescription = "";
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const key = (/(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag) || [])[1]?.toLowerCase();
    if (key !== "description" && key !== "og:description") continue;
    const content = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const value = decodeEntities(content?.[1] ?? content?.[2] ?? "").trim();
    if (key === "description") description = value;
    else ogDescription = value;
  }

  const stylesheets = [];
  for (const tag of source.match(/<link\b[^>]*>/gi) || []) {
    const rel = (/rel\s*=\s*["']?([^"'>\s]+)/i.exec(tag) || [])[1]?.toLowerCase();
    if (rel !== "stylesheet") continue;
    const href = /href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(tag);
    const raw = decodeEntities(href?.[1] ?? href?.[2] ?? "").trim();
    if (raw) stylesheets.push(raw);
  }

  return {
    head,
    body,
    title,
    description: description || ogDescription,
    stylesheets,
    hasDocument: Boolean(bodyMatch),
  };
}

const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const SCRIPT_SELF_RE = /<script\b[^>]*\/>/gi;
const LINK_OR_BASE_RE = /<(?:link|base)\b[^>]*>/gi;
const EVENT_ATTR_RE = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi;
const STYLE_BLOCK_RE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const STYLE_ATTR_RE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const SRCSET_ATTR_RE = /\s(srcset|imagesrcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const URL_ATTR_RE = /\s(href|src|poster|background)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/** 重写一段 HTML 片段（Parsoid 正文或 action=parse 的 text） */
export function rewriteHtmlFragment(html, ctx) {
  let out = String(html || "");

  // 1) 去掉脚本、事件处理器、<base>、<link>（安全 + 避免指向上游）
  out = out.replace(SCRIPT_RE, "").replace(SCRIPT_SELF_RE, "");
  out = out.replace(LINK_OR_BASE_RE, "");
  out = out.replace(EVENT_ATTR_RE, "");
  // 维基的 CentralAutoLogin 跟踪像素指向 login.wikimedia.org，镜像里没有对应资源，直接移除
  out = out.replace(/<img\b[^>]*CentralAutoLogin[^>]*>/gi, "");

  // 2) <style> 块里的 url() / @import（TemplateStyles 会以内联 <style> 形式出现）
  out = out.replace(STYLE_BLOCK_RE, (whole, attrs, css) => {
    return `<style${attrs}>${rewriteCss(css, ctx)}</style>`;
  });

  // 3) style="..." 内联样式里的 url()
  out = out.replace(STYLE_ATTR_RE, (whole, dq, sq) => {
    const raw = decodeEntities(dq ?? sq ?? "");
    const rewritten = rewriteCss(raw, ctx);
    return ` style="${encodeAttr(rewritten)}"`;
  });

  // 4) 响应式图片 srcset
  out = out.replace(SRCSET_ATTR_RE, (whole, name, dq, sq) => {
    const raw = dq ?? sq ?? "";
    return ` ${name.toLowerCase()}="${encodeAttr(rewriteSrcset(raw, ctx))}"`;
  });

  // 5) href / src / poster / background
  out = out.replace(URL_ATTR_RE, (whole, name, dq, sq) => {
    const raw = dq ?? sq ?? "";
    const mapped = mapUrl(raw, ctx);
    return ` ${name.toLowerCase()}="${encodeAttr(mapped)}"`;
  });

  return out;
}

/** 给正文里的外链补上 rel，避免被当成站内链接处理（可选增强） */
export function isExternalHref(href) {
  return /^https?:\/\//i.test(href || "");
}
