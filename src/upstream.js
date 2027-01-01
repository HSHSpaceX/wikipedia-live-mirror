/**
 * 上游访问：统一 User-Agent、超时控制，以及条目 HTML 的多端点回退。
 *
 * 回退顺序：
 *   1. RESTBase Parsoid：https://<host>/api/rest_v1/page/html/<title>
 *   2. MediaWiki 原生 Parsoid：https://<host>/w/rest.php/v1/page/<title>/html
 *   3. action=parse（前两者都不可用时兜底，返回传统解析 HTML 片段）
 */
import { hostForLang, DEFAULT_UA, ZH_VARIANTS } from "./config.js";

export function upstreamHeaders(env = {}, extra = {}) {
  const headers = {
    "User-Agent": env.MIRROR_UA || DEFAULT_UA,
    "Accept-Language": env.MIRROR_ACCEPT_LANGUAGE || "zh-CN,zh;q=0.9,en;q=0.8",
    ...extra,
  };
  return headers;
}

/** 带超时的 fetch：超时会 abort 并抛出 AbortError */
export async function timedFetch(url, init = {}, timeoutMs = 9000, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function articleEndpoints(lang, title) {
  const host = hostForLang(lang);
  const enc = encodeURIComponent(title.replace(/ /g, "_"));
  return {
    host,
    rest: `https://${host}/api/rest_v1/page/html/${enc}`,
    restNative: `https://${host}/w/rest.php/v1/page/${enc}/html`,
    parseApi:
      `https://${host}/w/api.php?action=parse&page=${enc}` +
      "&prop=text%7Cdisplaytitle&format=json&formatversion=2&redirects=1&disableeditsection=1&disabletoc=1",
  };
}

/**
 * 抓取维基百科完整页面 HTML（带原生 Vector 2022 / Minerva 皮肤）。
 *   - title：条目标题，默认请求 /wiki/<title>；指定 variant 时请求 /zh-hans/<title>
 *   - path：直接指定上游路径（例如首页 "/"、搜索 "/w/index.php?title=Special:Search&search=..."）
 *   - variant：中文维基语言变体（zh-hans / zh-hant / zh-cn …）
 *   - mobile：true 时带 mf_useformat=true 请求手机版（Minerva）页面
 */
export async function fetchNativePage({ lang, title = "", path = "", variant = "", mobile = false, env = {}, fetchImpl = fetch }) {
  const host = hostForLang(lang);
  const timeout = Number(env.UPSTREAM_TIMEOUT_MS) || 9000;
  const useVariant = lang === "zh" && ZH_VARIANTS.has(variant) ? variant : "";
  const url = path
    ? `https://${host}${path}`
    : useVariant
      ? `https://${host}/${useVariant}/${encodeURIComponent(String(title).replace(/ /g, "_"))}`
      : `https://${host}/wiki/${encodeURIComponent(String(title).replace(/ /g, "_"))}`;
  const extraHeaders = {
    Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    Referer: `https://${host}/`,
  };
  if (useVariant) extraHeaders["Accept-Language"] = `${useVariant},zh;q=0.9,en;q=0.8`;
  if (mobile) extraHeaders.Cookie = "mf_useformat=true; stopMobileRedirect=true";
  const headers = upstreamHeaders(env, extraHeaders);
  try {
    const res = await timedFetch(url, { headers, redirect: "follow" }, timeout, fetchImpl);
    if (res.status === 404) return { notFound: true, status: 404 };
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && (contentType.includes("text/html") || contentType === "")) {
      const html = await res.text();
      if (html && /<html[\s>]/i.test(html) && /<body[\s>]/i.test(html)) {
        return { ok: true, native: true, html, host, lang, url };
      }
    }
    return { error: `native ${res.status}`, status: 502 };
  } catch (err) {
    return { error: `native ${err?.name === "AbortError" ? "timeout" : err?.message || err}`, status: 502 };
  }
}

/**
 * 获取条目解析后的 HTML。
 * 返回：
 *   { ok: true, html, host, lang, title, endpoint, fragment, displayTitle? }
 *   { notFound: true, status: 404 }
 *   { error: string, status: 502 }
 */
export async function fetchArticleHtml({ lang, title, env = {}, fetchImpl = fetch }) {
  const timeout = Number(env.UPSTREAM_TIMEOUT_MS) || 9000;
  const { host, rest, restNative, parseApi } = articleEndpoints(lang, title);
  const headers = upstreamHeaders(env, { Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8" });
  let lastError = "";

  for (const endpoint of [rest, restNative]) {
    try {
      const res = await timedFetch(endpoint, { headers, redirect: "follow" }, timeout, fetchImpl);
      if (res.status === 404) return { notFound: true, status: 404 };
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && /(text\/html|application\/xhtml\+xml)/.test(contentType)) {
        const html = await res.text();
        if (html && html.trim()) {
          return { ok: true, html, host, lang, title, endpoint, fragment: false };
        }
      }
      lastError = `REST ${res.status}`;
    } catch (err) {
      lastError = `REST ${err?.name === "AbortError" ? "timeout" : err?.message || err}`;
    }
  }

  // 兜底：action=parse
  try {
    const res = await timedFetch(parseApi, { headers }, timeout, fetchImpl);
    if (res.ok) {
      const data = await res.json();
      if (data?.error) {
        if (data.error.code === "missingtitle" || data.error.code === "nosuchpageid") {
          return { notFound: true, status: 404 };
        }
        return { error: `parse: ${data.error.code || data.error.info || "unknown"}`, status: 502 };
      }
      const text = data?.parse?.text;
      if (typeof text === "string" && text.trim()) {
        return {
          ok: true,
          html: text,
          host,
          lang,
          title,
          endpoint: parseApi,
          fragment: true,
          displayTitle: data.parse.displaytitle || data.parse.title || "",
        };
      }
    }
    lastError = `parse ${res.status}`;
  } catch (err) {
    lastError = `parse ${err?.name === "AbortError" ? "timeout" : err?.message || err}`;
  }

  return { error: lastError || "upstream unavailable", status: 502 };
}

/** 跟随维基的 Special:Random 重定向，拿到随机条目标题（返回上游 Location 原值） */
export async function fetchRandomLocation({ lang, env = {}, fetchImpl = fetch }) {
  const host = hostForLang(lang);
  const timeout = Number(env.UPSTREAM_TIMEOUT_MS) || 9000;
  const res = await timedFetch(
    `https://${host}/wiki/Special:Random`,
    { headers: upstreamHeaders(env), redirect: "manual" },
    timeout,
    fetchImpl,
  );
  const location = res.headers.get("location");
  if (location) return { location };
  if (res.status === 200 || res.status === 301 || res.status === 302) return { location: `https://${host}/wiki/Special:Random` };
  return { error: `random ${res.status}` };
}
