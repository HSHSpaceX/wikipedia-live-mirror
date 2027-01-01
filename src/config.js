/**
 * 全局配置：版本号、语言与站点映射、允许代理的媒体主机。
 * 所有模块共享这里的常量，避免把域名散落在各处。
 */

export const VERSION = "1.1.0";

/** 默认站点语言（可用环境变量 MIRROR_LANG 覆盖） */
export const DEFAULT_LANG = "zh";

/** 项目代号 -> 上游站点。没列出的语言代码一律当作 `<lang>.wikipedia.org`。 */
export const PROJECT_HOSTS = {
  commons: "commons.wikimedia.org",
  meta: "meta.wikimedia.org",
  species: "species.wikimedia.org",
  wikidata: "www.wikidata.org",
  mediawiki: "www.mediawiki.org",
  www: "www.wikimedia.org",
  incubator: "incubator.wikimedia.org",
  wiktionary: "zh.wiktionary.org",
  wikibooks: "zh.wikibooks.org",
  wikisource: "zh.wikisource.org",
  wikiquote: "zh.wikiquote.org",
  wikinews: "zh.wikinews.org",
  wikiversity: "zh.wikiversity.org",
  wikivoyage: "zh.wikivoyage.org",
};

/** 允许通过 /media/<host>/... 代理的媒体主机（只读、白名单） */
export const MEDIA_HOSTS = new Set(["upload.wikimedia.org", "maps.wikimedia.org", "wikimedia.org"]);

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
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  for (const [code, v] of Object.entries(PROJECT_HOSTS)) {
    if (v === h) return code;
  }
  const m = /^([a-z][a-z0-9-]{0,19})\.wikipedia\.org$/.exec(h);
  return m && isValidLang(m[1]) ? m[1] : null;
}

/** 非默认语言需要带 /lang/<lang> 前缀 */
export function basePathFor(lang, defaultLang = DEFAULT_LANG) {
  return lang === defaultLang ? "" : `/lang/${lang}`;
}

/** 默认 User-Agent：符合维基媒体 UA 政策，带项目地址方便溯源 */
export const DEFAULT_UA =
  "WikipediaLiveMirror/1.0 (https://github.com/HSHSpaceX/wikipedia-live-mirror; static mirror on Cloudflare Pages)";

/** 各个路由允许缓存的时间（秒） */
export const TTL = {
  article: 300, // 条目 HTML：边缘缓存 5 分钟（近实时）
  home: 600, // 首页聚合
  search: 120, // 搜索结果
  asset: 86400, // /w/ 静态资源与 CSS
  media: 2592000, // 媒体 30 天
};
