/**
 * 全局配置：版本号、语言与站点映射、允许代理的媒体主机。
 * 所有模块共享这里的常量，避免把域名散落在各处。
 */

export const VERSION = "1.4.0";

/** 媒体 URL 缓存版本号：改写后的媒体地址带 ?mwv=2，用于绕开浏览器/CDN 里缓存的旧缩略图响应 */
export const MEDIA_VERSION = 2;

/** 默认站点语言（可用环境变量 MIRROR_LANG 覆盖） */
export const DEFAULT_LANG = "zh";

/** 中文维基的 URL 语言变体（/zh-hans/标题 这类链接使用的代号） */
export const ZH_VARIANTS = new Set(["zh-hans", "zh-hant", "zh-cn", "zh-hk", "zh-mo", "zh-my", "zh-sg", "zh-tw"]);

/** 项目代号 -> 上游站点。没列出的语言代码一律当作 `<lang>.wikipedia.org`。 */
export const PROJECT_HOSTS = {
  commons: "commons.wikimedia.org",
  meta: "meta.wikimedia.org",
  species: "species.wikimedia.org",
  wikidata: "www.wikidata.org",
  mediawiki: "www.mediawiki.org",
  www: "www.wikimedia.org",
  incubator: "incubator.wikimedia.org",
  foundation: "foundation.wikimedia.org",
  wikimediafoundation: "wikimediafoundation.org",
  wikimania: "wikimania.wikimedia.org",
  outreach: "outreach.wikimedia.org",
  wikifunctions: "www.wikifunctions.org",
  wikitech: "wikitech.wikimedia.org",
  wiktionary: "zh.wiktionary.org",
  wikibooks: "zh.wikibooks.org",
  wikisource: "zh.wikisource.org",
  wikiquote: "zh.wikiquote.org",
  wikinews: "zh.wikinews.org",
  wikiversity: "zh.wikiversity.org",
  wikivoyage: "zh.wikivoyage.org",
};

/** 允许通过 /media/<host>/... 代理的媒体主机（只读、白名单） */
export const MEDIA_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "maps.wikimedia.org", "wikimedia.org"]);

/**
 * 媒体主机别名：维基百科 把页面里的缩略图域名换成 thumb.wikimedia.org，
 * 路径与 upload.wikimedia.org 完全一致。国内直连会被墙，必须经镜像代理；
 * 代理回源时统一走 upload.wikimedia.org（已验证可抓取）。
 */
export const MEDIA_HOST_ALIASES = {
  "thumb.wikimedia.org": "upload.wikimedia.org",
};

/** 部分主机只允许代理特定路径（wikimedia.org 只代理 REST 媒体，如数学公式 SVG） */
export const MEDIA_HOST_PREFIXES = {
  "wikimedia.org": ["/api/rest_v1/media/"],
};

/** 标题长度上限，防止构造超长请求 */
export const MAX_TITLE_LENGTH = 512;

/** 合法语言/项目代号：小写字母开头，仅含字母、数字、连字符 */
const LANG_RE = /^[a-z][a-z0-9-]{0,19}$/;

export function isValidLang(lang) {
  return typeof lang === "string" && LANG_RE.test(lang);
}

/** 语言/项目代号 -> 上游 wiki 主机名 */
export function hostForLang(lang) {
  const key = String(lang || DEFAULT_LANG).toLowerCase();
  if (!isValidLang(key)) throw new Error(`invalid language code: ${lang}`);
  return PROJECT_HOSTS[key] || `${key}.wikipedia.org`;
}

/** 上游 wiki 主机名 -> 语言/项目代号（不是维基媒体站点则返回 null） */
export function langFromHost(host) {
  let h = String(host || "").toLowerCase().replace(/\.$/, "");
  // 手机版域名 en.m.wikipedia.org / zh.m.wikipedia.org 与主站视为同一个 wiki
  h = h.replace(/^([a-z][a-z0-9-]{0,19})\.m\.wikipedia\.org$/, "$1.wikipedia.org");
  for (const [code, v] of Object.entries(PROJECT_HOSTS)) {
    if (v === h) return code;
  }
  if (h === "wikifunctions.org") return "wikifunctions";
  if (h === "www.wikimediafoundation.org") return "wikimediafoundation";
  const m = /^([a-z][a-z0-9-]{0,19})\.wikipedia\.org$/.exec(h);
  return m && isValidLang(m[1]) ? m[1] : null;
}

/** 是否是手机版域名（en.m.wikipedia.org 等） */
export function isMobileHost(host) {
  return /^[a-z][a-z0-9-]{0,19}\.m\.wikipedia\.org$/i.test(String(host || ""));
}

/** 非默认语言需要带 /lang/<lang> 前缀 */
export function basePathFor(lang, defaultLang = DEFAULT_LANG) {
  return lang === defaultLang ? "" : `/lang/${lang}`;
}

/**
 * 默认 User-Agent。
 * 开头使用常见浏览器 UA 标识（维基媒体 2026 年起对非浏览器 UA 的媒体请求限流很严，
 * 仅用小众 UA 会导致图片大量 429），末尾保留项目地址便于溯源。
 */
export const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 WikipediaLiveMirror/1.2 (+https://github.com/HSHSpaceX/wikipedia-live-mirror)";

/** 各个路由允许缓存的时间（秒）；部署时可在 wrangler.toml 用 MIRROR_TTL_* 覆盖 */
export const TTL = {
  article: 300, // 条目 HTML：边缘缓存 5 分钟（近实时）；线上默认已通过 wrangler.toml 调长
  home: 600, // 首页聚合
  search: 120, // 搜索结果
  asset: 604800, // /w/ 静态资源与 CSS（7 天）
  media: 2592000, // 媒体 30 天
};
