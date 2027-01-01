/**
 * URL 重写核心：
 * 把维基百科 HTML/CSS 里指向 wikipedia.org / upload.wikimedia.org 的地址，
 * 统一改写到镜像自己的路由（/wiki、/lang/<lang>/…、/media/<host>/…），
 * 这样浏览器在无法直连维基媒体服务器时也能正常显示链接、图片、音视频。
 */
import { hostForLang, langFromHost, MEDIA_HOSTS, DEFAULT_LANG } from "./config.js";

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(input = "") {
  return String(input).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
    const key = body.toLowerCase();
    if (key in NAMED_ENTITIES) return NAMED_ENTITIES[key];
    if (key.startsWith("#x")) {
      const code = parseInt(key.slice(2), 16);
      return safeCodePoint(code, whole);
    }
    if (key.startsWith("#")) {
      const code = parseInt(key.slice(1), 10);
      return safeCodePoint(code, whole);
    }
    return whole;
  });
}

function safeCodePoint(code, fallback) {
  try {
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
  } catch {
    return fallback;
  }
}

/** 转义成可放进双引号属性的文本 */
export function encodeAttr(input = "") {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 转义成可放进 HTML 文本节点的文本 */
export function escapeHtml(input = "") {
  return encodeAttr(input).replace(/'/g, "&#39;");
}

/** 去掉 HTML 标签并解码实体（用于搜索摘要、displaytitle 等） */
export function stripTags(input = "") {
  return decodeEntities(String(input).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

/**
 * 把任意一个来自上游 HTML/CSS 的 URL 映射到镜像路由。
 *
 * ctx = { lang, host, defaultLang }
 *  - lang: 当前页面语言/项目代号（如 zh、en、commons）
 *  - host: 当前上游主机名（如 zh.wikipedia.org）
 *  - defaultLang: 默认语言（该语言下不需要 /lang/xx 前缀）
 *
 * 返回值是“已解码、未做 HTML 转义”的 URL 字符串；
 * 写入属性前请再过一遍 encodeAttr（或由 rewriteHtmlFragment 统一处理）。
 */
export function mapUrl(raw, ctx) {
  if (raw == null) return "";
  let u = decodeEntities(String(raw)).trim();
  if (!u) return "";
  if (u.startsWith("#")) return u;
  if (/^(data:|blob:|mailto:|tel:|sms:|javascript:|about:|urn:)/i.test(u)) return u;

  const defaultLang = ctx.defaultLang || DEFAULT_LANG;
  const base = ctx.lang === defaultLang ? "" : `/lang/${ctx.lang}`;
  const currentHost = (ctx.host || hostForLang(ctx.lang || defaultLang)).toLowerCase();

  // 1) 绝对地址或协议相对地址：拆出 host / path / query / hash
  let rest = null;
  if (u.startsWith("//")) rest = u.slice(2);
  else if (/^https?:\/\//i.test(u)) rest = u.replace(/^https?:\/\//i, "");

  if (rest !== null) {
    const m = /^([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(rest);
    if (!m) return u;
    const host = m[1].toLowerCase().replace(/\.$/, "");
    const path = m[2] || "/";
    const query = m[3] || "";
    const hash = m[4] || "";

    if (host === currentHost) {
      return mapWikiPath(path, query, base) + hash;
    }

    // 媒体文件：统一走 /media 代理
    if (MEDIA_HOSTS.has(host)) {
      return `/media/${host}${path}${query}${hash}`;
    }

    // 其他语言/姐妹项目站点：走 /lang/<code>/…（默认语言可省略前缀）
    const otherLang = langFromHost(host);
    if (otherLang) {
      const otherBase = otherLang === defaultLang ? "" : `/lang/${otherLang}`;
      if (path === "/") return `${otherBase}/` + query + hash;
      if (path.startsWith("/wiki/")) return `${otherBase}/wiki/${path.slice(6)}${query}${hash}`;
      if (path.startsWith("/w/")) return `${otherBase}${path}${query}${hash}`;
      return `https://${host}${path}${query}${hash}`;
    }

    // 其他外部站点：保留绝对地址
    return `https://${host}${path}${query}${hash}`;
  }

  // 2) 站内相对地址（Parsoid 输出里最常见的是 ./条目名）
  if (u.startsWith("./")) {
    return `${base}/wiki/${u.slice(2)}`;
  }
  if (u.startsWith("../")) {
    return u;
  }
  if (u.startsWith("/")) {
    if (u.startsWith("/media/")) return u;
    if (u.startsWith("/w/index.php")) {
      // 原生页面大量使用 /w/index.php?title=...（历史、编辑等），统一转成只读条目路由
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const p = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      return mapWikiPath(p, q, base) + hash;
    }
    if (u.startsWith("/static/") || u.startsWith("/resources/")) {
      // 原生页面的 /static/ 图片、字体等统一挂到 /w/ 代理下
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const p = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      return mapWikiPath(p, q, base) + hash;
    }
    if (u.startsWith("/wiki/") || u.startsWith("/w/") || u === "/") {
      // 已经是我们自己的站内路径（例如 CSS 里的 /w/resources/...）
      return `${base}${u}`;
    }
    return u;
  }
  return u;
}

/** 当前 wiki 主机上的路径映射 */
function mapWikiPath(path, query, base) {
  if (path === "/" || path === "") return `${base}/${query}`;
  if (path.startsWith("/wiki/")) return `${base}${path}${query}`;
  if (path.startsWith("/w/index.php")) {
    const qs = new URLSearchParams(query.replace(/^\?/, ""));
    const title = qs.get("title");
    if (title) {
      const encoded = encodeURIComponent(title.replace(/ /g, "_"));
      return `${base}/wiki/${encoded}`;
    }
    return `${base}/`;
  }
  if (path.startsWith("/w/")) return `${base}${path}${query}`;
  if (path.startsWith("/static/") || path.startsWith("/resources/")) {
    return `${base}/w/${path.slice(1)}${query}`;
  }
  // 其他路径（例如 /api/rest_v1/...）保留绝对地址，交给浏览器直连
  return `${path}${query}`;
}

/**
 * srcset / imagesrcset 重写：
 * 候选之间用逗号分隔，格式为 "<url> <descriptor>"。
 * 文件名里可能本身带逗号，所以只在“逗号后面紧跟新 URL”的位置切分。
 */
export function rewriteSrcset(value, ctx) {
  if (!value) return value;
  const decoded = decodeEntities(String(value));
  const parts = decoded.split(/,\s*(?=(?:\/\/|https?:\/\/|\/|\.\/))/i);
  return parts
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return "";
      const m = /^(\S+)(\s+.*)?$/.exec(trimmed);
      if (!m) return trimmed;
      const mapped = mapUrl(m[1], ctx);
      return mapped + (m[2] || "");
    })
    .filter(Boolean)
    .join(", ");
}
