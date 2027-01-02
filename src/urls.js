/**
 * URL 重写核心：
 * 把维基百科 HTML/CSS 里指向 wikipedia.org / upload.wikimedia.org 的地址，
 * 统一改写到镜像自己的路由（/wiki、/lang/<lang>/…、/media/<host>/…），
 * 这样浏览器在无法直连维基媒体服务器时也能正常显示链接、图片、音视频。
 */
import { hostForLang, langFromHost, MEDIA_HOSTS, MEDIA_HOST_ALIASES, DEFAULT_LANG, ZH_VARIANTS, isMobileHost, MEDIA_VERSION } from "./config.js";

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

/** 在 URL 上追加 variant 查询参数（已有则不动） */
function withVariantQuery(target, ctx) {
  if (!ctx || !ctx.variant) return target;
  const hashIdx = target.indexOf("#");
  const hash = hashIdx === -1 ? "" : target.slice(hashIdx);
  const main = hashIdx === -1 ? target : target.slice(0, hashIdx);
  const qIdx = main.indexOf("?");
  const path = qIdx === -1 ? main : main.slice(0, qIdx);
  const query = qIdx === -1 ? "" : main.slice(qIdx + 1);
  if (/(?:^|&)variant=/.test(query)) return target;
  return `${path}?${query ? `${query}&` : ""}variant=${encodeURIComponent(ctx.variant)}${hash}`;
}

/** 在 URL 上追加 view=mobile|desktop 查询参数（已有则不动） */
function withViewQuery(target, mode) {
  if (!mode) return target;
  const hashIdx = target.indexOf("#");
  const hash = hashIdx === -1 ? "" : target.slice(hashIdx);
  const main = hashIdx === -1 ? target : target.slice(0, hashIdx);
  const qIdx = main.indexOf("?");
  const path = qIdx === -1 ? main : main.slice(0, qIdx);
  const query = qIdx === -1 ? "" : main.slice(qIdx + 1);
  if (/(?:^|&)view=/.test(query)) return target;
  return `${path}?${query ? `${query}&` : ""}view=${mode}${hash}`;
}

/** 从 wiki 路径或 /w/index.php?title= 中提取标题（已解码） */
function titleFromPath(path, qs) {
  if (path.startsWith("/wiki/")) {
    const raw = path.slice(6);
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  if (path.startsWith("/w/index.php")) return qs.get("title") || "";
  return "";
}

/** 是否是搜索特殊页（Special:Search / 特殊:搜索 等本地化写法） */
function isSearchTitle(title) {
  return /^(?:Special|特殊):(?:Search|搜索)$/i.test(String(title || "").trim());
}

function searchTermFrom(qs) {
  return qs.get("search") || qs.get("q") || qs.get("query") || "";
}

/** 搜索入口统一映射到镜像 /search，避免搜索图标/旧链接落到特殊页 404 */
function mapSearchLink(base, qs, ctx, mobileHost) {
  const q = searchTermFrom(qs);
  const target = q ? `${base}/search?q=${encodeURIComponent(q)}` : `${base}/search`;
  const mapped = withVariantQuery(target, ctx);
  return mobileHost ? withViewQuery(mapped, "mobile") : mapped;
}

/**
 * 把任意一个来自上游 HTML/CSS 的 URL 映射到镜像路由。
 *
 * ctx = { lang, host, defaultLang, variant? }
 *  - lang: 当前页面语言/项目代号（如 zh、en、commons、zh-yue）
 *  - host: 当前上游主机名（如 zh.wikipedia.org）
 *  - defaultLang: 默认语言（该语言下不需要 /lang/xx 前缀）
 *  - variant: 中文维基的语言变体（zh-hans / zh-hant / zh-cn …），仅 lang=zh 时有效
 */
export function mapUrl(raw, ctx) {
  if (raw == null) return "";
  let u = decodeEntities(String(raw)).trim();
  if (!u) return "";
  if (u.startsWith("#")) return u;
  if (/^(data:|blob:|mailto:|tel:|sms:|javascript:|about:|urn:)/i.test(u)) return u;

  const defaultLang = ctx.defaultLang || DEFAULT_LANG;
  const lang = ctx.lang || defaultLang;
  const base = lang === defaultLang ? "" : `/lang/${lang}`;
  const currentHost = (ctx.host || hostForLang(lang)).toLowerCase();
  const variant = lang === "zh" && ZH_VARIANTS.has(ctx.variant) ? ctx.variant : "";
  const cur = { ...ctx, lang, defaultLang, host: currentHost, variant };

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

    const mobileHost = isMobileHost(host);
    const mainHost = mobileHost ? host.replace(/\.m\.wikipedia\.org$/, ".wikipedia.org") : host;

    if (mainHost === currentHost) {
      return mapWikiPath(path, query, base, cur, { mobileHost }) + hash;
    }

    // 媒体文件：统一走 /media 代理，并带上缓存版本号（绕开旧版缓存的破图响应）
    if (MEDIA_HOSTS.has(host)) {
      const canonicalHost = MEDIA_HOST_ALIASES[host] || host;
      const sep = query ? (/[?&]$/.test(query) ? "" : "&") : "?";
      return `/media/${canonicalHost}${path}${query}${sep}mwv=${MEDIA_VERSION}${hash}`;
    }

    // 其他语言/姐妹项目站点：走 /lang/<code>/…（默认语言可省略前缀）
    const otherLang = langFromHost(host);
    if (otherLang) {
      const otherBase = otherLang === defaultLang ? "" : `/lang/${otherLang}`;
      const other = { ...cur, lang: otherLang, host: hostForLang(otherLang), variant: "" };
      if (path === "/") return `${otherBase}/${query}${hash}`;
      if (path.startsWith("/wiki/") || path.startsWith("/w/index.php") || path.startsWith("/w/")) {
        return mapWikiPath(path, query, otherBase, other, { mobileHost }) + hash;
      }
      if (path.startsWith("/static/") || path.startsWith("/resources/")) {
        return `${otherBase}/w/${path.slice(1)}${query}${hash}`;
      }
      // 其他路径（比如 /zh-hans/标题）按 wiki 路由处理
      const vm = variantPath(path);
      if (vm) return mapVariantPath(vm, query, otherBase, other) + hash;
      return `https://${host}${path}${query}${hash}`;
    }

    // 其他外部站点：保留绝对地址
    return `https://${host}${path}${query}${hash}`;
  }

  // 2) 站内相对地址（Parsoid 输出里最常见的是 ./条目名）
  if (u.startsWith("./")) {
    return withVariantQuery(`${base}/wiki/${u.slice(2)}`, cur);
  }
  if (u.startsWith("../")) {
    return u;
  }
  if (u.startsWith("/")) {
    if (u.startsWith("/media/")) return u;
    if (u.startsWith("/w/index.php")) {
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const p = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      return mapWikiPath(p, q, base, cur) + hash;
    }
    if (u.startsWith("/static/") || u.startsWith("/resources/")) {
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const p = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      return mapWikiPath(p, q, base, cur) + hash;
    }
    if (u.startsWith("/wiki/") || u.startsWith("/w/") || u === "/") {
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const p = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      return mapWikiPath(p, q, base, cur) + hash;
    }
    // 中文维基语言变体链接：/zh-hans/标题、/zh-hant/标题 …
    const vm = variantPath(u);
    if (vm) {
      const hashIdx = u.indexOf("#");
      const hash = hashIdx === -1 ? "" : u.slice(hashIdx);
      const withoutHash = hashIdx === -1 ? u : u.slice(0, hashIdx);
      const qIdx = withoutHash.indexOf("?");
      const q = qIdx === -1 ? "" : withoutHash.slice(qIdx);
      const pathOnly = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx);
      return mapVariantPath(variantPath(pathOnly), q, base, cur) + hash;
    }
    return u;
  }
  return u;
}

/** 匹配 /zh-hans/标题 这类中文变体路径，返回 { code, rest } */
function variantPath(path) {
  const m = /^\/(zh(?:-[a-z0-9]+)?)\/(.*)$/i.exec(path || "");
  if (!m) return null;
  const code = m[1].toLowerCase();
  if (!ZH_VARIANTS.has(code)) return null;
  return { code, rest: m[2] || "" };
}

function mapVariantPath(vm, query, base, ctx) {
  const qs = query && query !== "?" ? query.replace(/^\?/, "") : "";
  if (!vm.rest) {
    return `${base}/?variant=${encodeURIComponent(vm.code)}${qs ? `&${qs}` : ""}`;
  }
  return `${base}/wiki/${vm.rest}?variant=${encodeURIComponent(vm.code)}${qs ? `&${qs}` : ""}`;
}

/** 当前 wiki 主机上的路径映射 */
function mapWikiPath(path, query, base, ctx = {}, opts = {}) {
  const qs = new URLSearchParams(query.replace(/^\?/, ""));
  const hashLike = "";
  const mobileAction = (qs.get("mobileaction") || "").toLowerCase();
  const mobileHost = Boolean(opts.mobileHost);

  // 中文变体路径（例如站内绝对链接把 /zh-hans/... 带了过来）
  const vm = variantPath(path);
  if (vm) return mapVariantPath(vm, query, base, ctx);

  // 搜索入口：/wiki/Special:Search、/w/index.php?title=Special:Search&search=...
  const titleParam = titleFromPath(path, qs);
  if (isSearchTitle(titleParam) || (path.startsWith("/w/index.php") && !titleParam && searchTermFrom(qs))) {
    return mapSearchLink(base, qs, ctx, mobileHost);
  }

  // 历史、编辑、源代码等操作入口：镜像只读，直接跳回维基原站
  const action = (qs.get("action") || "").toLowerCase();
  if (action && action !== "view" && !isSearchTitle(titleParam)) {
    return `https://${ctx.host}${path}${query}`;
  }
  if (/^(?:Special|特殊):(?:History|EditPage|Diff|Permalink|MobileDiff|Log)\b/i.test(titleParam)) {
    return `https://${ctx.host}${path}${query}`;
  }

  // 手机版 / 桌面版切换按钮：?mobileaction=toggle_view_mobile / toggle_view_desktop
  if (mobileAction.includes("mobile") || mobileAction.includes("desktop")) {
    const mode = mobileAction.includes("desktop") ? "desktop" : "mobile";
    const title = titleFromPath(path, qs);
    if (title) {
      const encoded = encodeURIComponent(title.replace(/ /g, "_"));
      return withVariantQuery(`${base}/wiki/${encoded}?view=${mode}`, ctx);
    }
    return `${base}/`;
  }

  if (path === "/" || path === "") return withVariantQuery(`${base}/${query}`, ctx);
  if (path.startsWith("/wiki/")) {
    const mapped = withVariantQuery(`${base}${path}${query}`, ctx);
    return mobileHost ? withViewQuery(mapped, "mobile") : mapped;
  }
  if (path.startsWith("/w/index.php")) {
    const title = qs.get("title");
    if (title) {
      const encoded = encodeURIComponent(title.replace(/ /g, "_"));
      const mapped = withVariantQuery(`${base}/wiki/${encoded}`, ctx);
      return mobileHost ? withViewQuery(mapped, "mobile") : mapped;
    }
    return withVariantQuery(`${base}/`, ctx);
  }
  if (path.startsWith("/w/")) return `${base}${path}${query}`;
  if (path.startsWith("/static/") || path.startsWith("/resources/")) {
    return `${base}/w/${path.slice(1)}${query}`;
  }
  // 其他路径（例如 /api/rest_v1/...）保留相对地址
  return `${path}${query}${hashLike}`;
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
