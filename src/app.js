/**
 * 路由与业务编排：所有请求的入口。
 *
 * 路由表：
 *   GET /                         首页（默认语言）
 *   GET /lang/:lang               其他语言/项目首页
 *   GET /wiki/:title              条目页（默认语言）
 *   GET /lang/:lang/wiki/:title   条目页（指定语言/项目）
 *   GET /search?q=                搜索结果页
 *   GET /lang/:lang/search?q=     ...
 *   GET /media/:host/*            媒体代理（upload.wikimedia.org 等）
 *   GET /w/*                      wiki 静态资源 / 样式表代理
 *   GET /healthz                  健康检查（版本号）
 *   GET /robots.txt
 *
 * 中文变体：/wiki/:title?variant=zh-hans|zh-hant|zh-cn|zh-hk|zh-tw|zh-mo|zh-sg|zh-my
 * 手机版/桌面版：页面底部按钮跳 ?view=mobile|desktop，写入 mirror_view cookie 后 302 回原地址
 */
import { VERSION, DEFAULT_LANG, MAX_TITLE_LENGTH, ZH_VARIANTS, isValidLang, hostForLang, basePathFor, TTL } from "./config.js";
import { cachedResponse, withDefaultTTL, stripRefresh } from "./cache.js";
import { fetchArticleHtml, fetchRandomLocation, fetchNativePage } from "./upstream.js";
import { parseUpstreamHtml, rewriteHtmlFragment } from "./html.js";
import { rewriteNativePage } from "./native.js";
import { mapUrl, escapeHtml, stripTags } from "./urls.js";
import { renderArticlePage, renderErrorPage, renderSearchPage, renderNotFoundPage, langBase } from "./ui.js";
import { fetchFeaturedFeed, renderHomePage } from "./home.js";
import { fetchSearchResults } from "./search.js";
import { handleMedia, handleWikiAsset } from "./proxy.js";

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https:",
  "media-src 'self' https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'none'",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function htmlHeaders({ noindex = false } = {}) {
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
  if (noindex) headers["x-robots-tag"] = "noindex";
  return headers;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

function headOnly(request, response) {
  if (request.method.toUpperCase() !== "HEAD") return response;
  return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
}

export function normalizeTitle(raw) {
  let title = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!title || title.length > MAX_TITLE_LENGTH) return "";
  // 不允许路径穿越或双斜杠
  if (title.includes("..") || title.includes("//")) return "";
  title = title.replace(/ /g, "_");
  return title;
}

function parseCookies(request) {
  const out = {};
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key) out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function minimal404(lang, originalUrl, message = "这个页面在镜像里不存在。") {
  return new Response(renderNotFoundPage({ lang, originalUrl, message }), {
    status: 404,
    headers: htmlHeaders({ noindex: true }),
  });
}

function upstreamArticleUrl(lang, title) {
  let host;
  try {
    host = hostForLang(lang);
  } catch {
    host = hostForLang(DEFAULT_LANG);
  }
  return `https://${host}/wiki/${encodeURIComponent(String(title).replace(/ /g, "_"))}`;
}

function cleanVariant(raw, lang) {
  const v = String(raw || "").toLowerCase().trim();
  return lang === "zh" && ZH_VARIANTS.has(v) ? v : "";
}

export async function handleRequest(request, env = {}, ctx = {}) {
  try {
    return await route(request, env, ctx || {});
  } catch (err) {
    const lang = (env.MIRROR_LANG || DEFAULT_LANG).toLowerCase();
    return new Response(
      renderErrorPage({
        lang: isValidLang(lang) ? lang : DEFAULT_LANG,
        defaultLang: isValidLang(lang) ? lang : DEFAULT_LANG,
        status: 500,
        heading: "镜像内部错误",
        message: "处理请求时发生了意外错误，请稍后重试。",
        detail: env.MIRROR_DEBUG === "1" ? String(err?.stack || err) : "",
      }),
      { status: 500, headers: htmlHeaders({ noindex: true }) },
    );
  }
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" } });
  }

  let defaultLang = String(env.MIRROR_LANG || DEFAULT_LANG).toLowerCase();
  if (!isValidLang(defaultLang)) defaultLang = DEFAULT_LANG;

  const path = url.pathname;

  if (path === "/healthz") {
    return jsonResponse({
      status: "ok",
      version: VERSION,
      lang: defaultLang,
      time: new Date().toISOString(),
    });
  }

  if (path === "/robots.txt") {
    return new Response("User-agent: *\nAllow: /\n", {
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=86400" },
    });
  }

  if (path === "/favicon.ico") {
    return Response.redirect(`${url.origin}/assets/favicon.svg`, 302);
  }

  // 静态资源（mirror.css / logo.svg / favicon.svg）：
  // Pages Functions 的 [[path]] 会先于静态资源命中，所以这里显式交给 ASSETS 绑定。
  if (path.startsWith("/assets/")) {
    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return asset;
    }
    return new Response("Asset not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  // 媒体代理（全局）
  if (path.startsWith("/media/")) {
    return headOnly(request, await handleMedia(request, env, path.slice("/media/".length), url.search));
  }

  // 默认语言的 /w/ 静态资源
  if (path.startsWith("/w/")) {
    return headOnly(request, await handleWikiAsset(request, env, defaultLang, path.slice(3), url.search));
  }

  // 手机版 / 桌面版切换：写入 cookie 后 302 回不带 view 的地址
  const viewParam = (url.searchParams.get("view") || "").toLowerCase();
  if (viewParam === "mobile" || viewParam === "desktop") {
    const clean = new URL(url.toString());
    clean.searchParams.delete("view");
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${clean.pathname}${clean.search}`,
        "Set-Cookie": `mirror_view=${viewParam}; Path=/; Max-Age=31536000; SameSite=Lax`,
        "Cache-Control": "no-store",
      },
    });
  }
  const mobile = parseCookies(request).mirror_view === "mobile";

  // 首页（默认语言）
  if (path === "/" || path === "") {
    return headOnly(request, await handleHome(request, env, ctx, defaultLang, defaultLang, { mobile, variantOverride: "" }));
  }

  // /lang/:lang/...
  let lang = defaultLang;
  let rest = path;
  const lm = /^\/lang\/([a-z][a-z0-9-]{0,19})(\/.*)?$/.exec(path);
  if (lm) {
    lang = lm[1];
    rest = lm[2] || "/";
  }

  // 中文变体路径别名：/zh-hans/条目、/zh-hant/条目（与维基百科原生链接一致）
  let variantAlias = "";
  const vm = /^\/(zh(?:-[a-z0-9]+)?)(\/.*)?$/i.exec(rest);
  if (vm && isValidLang && lang === "zh" && ZH_VARIANTS.has(vm[1].toLowerCase()) && vm[2]) {
    variantAlias = vm[1].toLowerCase();
    rest = vm[2] || "/";
  }

  const variantOverride = variantAlias;

  if (rest === "/" || rest === "") {
    return headOnly(request, await handleHome(request, env, ctx, lang, defaultLang, { mobile, variantOverride }));
  }

  if (rest === "/search") {
    return headOnly(request, await handleSearchPage(request, env, ctx, lang, defaultLang, url, { mobile, variantOverride }));
  }

  if (rest.startsWith("/wiki/")) {
    let rawTitle;
    try {
      rawTitle = decodeURIComponent(rest.slice(6));
    } catch {
      rawTitle = rest.slice(6);
    }
    return headOnly(request, await handleArticle(request, env, ctx, lang, defaultLang, rawTitle, url, { mobile, variantOverride }));
  }

  // 维基百科原生变体链接没有 /wiki/ 前缀：/zh-hans/条目
  if (variantAlias && !rest.startsWith("/w/") && !rest.startsWith("/media/")) {
    let rawTitle;
    try {
      rawTitle = decodeURIComponent(rest.slice(1));
    } catch {
      rawTitle = rest.slice(1);
    }
    return headOnly(request, await handleArticle(request, env, ctx, lang, defaultLang, rawTitle, url, { mobile, variantOverride }));
  }

  if (rest.startsWith("/w/")) {
    return headOnly(request, await handleWikiAsset(request, env, lang, rest.slice(3), url.search));
  }

  if (rest.startsWith("/media/")) {
    return headOnly(request, await handleMedia(request, env, rest.slice(7), url.search));
  }

  return headOnly(
    request,
    minimal404(lang, `https://${hostForLang(lang)}/`, "这个地址在镜像里不存在。"),
  );
}

async function handleHome(request, env, ctx, lang, defaultLang, opts = {}) {
  if (!isValidLang(lang)) {
    return new Response(renderErrorPage({ lang: defaultLang, defaultLang, status: 400, heading: "无效的语言代码", message: "语言代码只能包含小写字母、数字和连字符。" }), {
      status: 400,
      headers: htmlHeaders({ noindex: true }),
    });
  }
  const variant = cleanVariant(opts.variantOverride || new URL(request.url).searchParams.get("variant"), lang);
  const mobile = Boolean(opts.mobile);
  const ttl = withDefaultTTL(env, "home");
  const base = langBase(lang, defaultLang);
  const keyParams = [];
  if (variant) keyParams.push(`variant=${encodeURIComponent(variant)}`);
  if (mobile) keyParams.push("view=mobile");
  const cacheKey = new URL(`${base}/`, request.url).toString() + (keyParams.length ? `?${keyParams.join("&")}` : "");
  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey,
    produce: async () => {
      // 默认直出维基百科原生首页（Vector 2022 / 手机版 Minerva 皮肤）
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({
          lang,
          path: variant ? `/${variant}/` : "/",
          variant,
          mobile,
          env,
        });
        if (native.ok) {
          try {
            const page = rewriteNativePage(
              native.html,
              { lang, host: native.host, defaultLang, variant },
              { base, isHome: true, title: "" },
            );
            return new Response(page.html, { status: 200, headers: htmlHeaders() });
          } catch {
            /* 回退到内置聚合页 */
          }
        }
      }
      let feedData = null;
      try {
        feedData = await fetchFeaturedFeed(lang, env);
      } catch {
        feedData = null;
      }
      const html = renderHomePage({ lang, defaultLang, feedData });
      return new Response(html, { status: 200, headers: htmlHeaders() });
    },
  });
}

async function handleArticle(request, env, ctx, lang, defaultLang, rawTitle, url, opts = {}) {
  if (!isValidLang(lang)) {
    return new Response(renderErrorPage({ lang: defaultLang, defaultLang, status: 400, heading: "无效的语言代码", message: "语言代码只能包含小写字母、数字和连字符。" }), {
      status: 400,
      headers: htmlHeaders({ noindex: true }),
    });
  }

  const title = normalizeTitle(rawTitle);
  if (!title) {
    return new Response(
      renderErrorPage({ lang, defaultLang, status: 400, heading: "无效的条目标题", message: "条目标题为空或格式不正确。" }),
      { status: 400, headers: htmlHeaders({ noindex: true }) },
    );
  }

  // 随机条目：跟随上游 302
  if (/^(Special|特殊):(Random|随机(页面)?|随机)$/i.test(title)) {
    return handleRandom(request, env, lang, defaultLang);
  }

  // 搜索特殊页（/wiki/Special:Search，搜索图标与旧链接会指向这里）交给 /search 处理
  if (/^(Special|特殊):(Search|搜索)$/i.test(title)) {
    return handleSearchPage(request, env, ctx, lang, defaultLang, url, opts);
  }

  const originalUrl = upstreamArticleUrl(lang, title);

  // 其他特殊页面（登录、创建账号、最近更改等）不镜像：极简 404 + 原站链接
  if (/^(Special|特殊):/i.test(title)) {
    return minimal404(lang, originalUrl, "这个特殊页面没有在镜像里提供。");
  }

  const variant = cleanVariant(opts.variantOverride || url.searchParams.get("variant"), lang);
  const mobile = Boolean(opts.mobile);
  const ttl = withDefaultTTL(env, "article");
  const base = langBase(lang, defaultLang);
  const keyParams = [];
  if (variant) keyParams.push(`variant=${encodeURIComponent(variant)}`);
  if (mobile) keyParams.push("view=mobile");
  const cacheKey =
    new URL(`${base}/wiki/${encodeURIComponent(title)}`, url.origin).toString() + (keyParams.length ? `?${keyParams.join("&")}` : "");

  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey,
    produce: async () => {
      // 默认直出维基百科原生条目页（完整 Vector 2022 / Minerva 外壳）
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({ lang, title, variant, mobile, env });
        if (native.notFound) {
          return minimal404(lang, originalUrl);
        }
        if (native.ok) {
          try {
            const page = rewriteNativePage(
              native.html,
              { lang, host: native.host, defaultLang, variant },
              { base, title, isHome: false },
            );
            return new Response(page.html, { status: 200, headers: htmlHeaders() });
          } catch {
            /* 原生页面处理失败时回退到 Parsoid 精简读页 */
          }
        }
      }

      const up = await fetchArticleHtml({ lang, title, env });
      if (up.notFound) {
        return minimal404(lang, originalUrl);
      }
      if (!up.ok) {
        return new Response(
          renderErrorPage({
            lang,
            defaultLang,
            status: up.status || 502,
            heading: "上游暂时不可用",
            message: "镜像暂时无法从维基百科获取该条目，请稍后重试。",
            detail: up.error || "",
          }),
          { status: up.status || 502, headers: htmlHeaders({ noindex: true }) },
        );
      }

      const doc = parseUpstreamHtml(up.html);
      const urlCtx = { lang, host: up.host, defaultLang, variant };
      const bodyHtml = rewriteHtmlFragment(doc.body, urlCtx);
      const displayTitle = stripTags(up.displayTitle || "") || doc.title || title.replace(/_/g, " ");
      const remoteCss =
        env.MIRROR_REMOTE_CSS === "1"
          ? [...new Set(doc.stylesheets.map((href) => mapUrl(href, urlCtx)).filter((h) => h.startsWith("/") || h.startsWith("http")))]
          : [];

      const html = renderArticlePage({
        lang,
        defaultLang,
        title,
        displayTitle,
        description: doc.description,
        bodyHtml,
        upstreamUrl: originalUrl,
        remoteCss,
      });
      return new Response(html, { status: 200, headers: htmlHeaders() });
    },
  });
}

async function handleRandom(request, env, lang, defaultLang) {
  const urlCtx = { lang, host: hostForLang(lang), defaultLang };
  try {
    const result = await fetchRandomLocation({ lang, env });
    if (result.location) {
      const mapped = mapUrl(result.location, urlCtx);
      const target = mapped.startsWith("http") ? mapped : new URL(mapped, request.url).toString();
      return Response.redirect(target, 302);
    }
  } catch {
    /* fallthrough */
  }
  return new Response(
    renderErrorPage({
      lang,
      defaultLang,
      status: 502,
      heading: "随机条目获取失败",
      message: "暂时无法从维基百科获取随机条目，请稍后再试。",
    }),
    { status: 502, headers: htmlHeaders({ noindex: true }) },
  );
}

async function handleSearchPage(request, env, ctx, lang, defaultLang, url, opts = {}) {
  if (!isValidLang(lang)) {
    return new Response(renderErrorPage({ lang: defaultLang, defaultLang, status: 400, heading: "无效的语言代码", message: "语言代码不正确。" }), {
      status: 400,
      headers: htmlHeaders({ noindex: true }),
    });
  }
  const query = (url.searchParams.get("q") || url.searchParams.get("search") || url.searchParams.get("query") || "").trim().slice(0, 200);
  const variant = cleanVariant(opts.variantOverride || url.searchParams.get("variant"), lang);
  const mobile = Boolean(opts.mobile);
  const ttl = withDefaultTTL(env, "search");
  const base = langBase(lang, defaultLang);
  const keyParams = [`q=${encodeURIComponent(query)}`];
  if (variant) keyParams.push(`variant=${encodeURIComponent(variant)}`);
  if (mobile) keyParams.push("view=mobile");
  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey: new URL(`${base}/search?${keyParams.join("&")}`, url.origin).toString(),
    produce: async () => {
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({
          lang,
          path: `/w/index.php?title=Special:Search${query ? `&search=${encodeURIComponent(query)}&fulltext=1` : ""}${variant ? `&variant=${encodeURIComponent(variant)}` : ""}`,
          variant,
          mobile,
          env,
        });
        if (native.ok) {
          try {
            const page = rewriteNativePage(
              native.html,
              { lang, host: native.host, defaultLang, variant },
              { base, searchQuery: query, title: "", isHome: false },
            );
            return new Response(page.html, { status: 200, headers: htmlHeaders({ noindex: true }) });
          } catch {
            /* 回退到内置搜索页 */
          }
        }
      }
      if (!query) {
        return new Response(renderSearchPage({ lang, defaultLang, query: "", results: [] }), {
          status: 200,
          headers: htmlHeaders({ noindex: true }),
        });
      }
      try {
        const results = await fetchSearchResults({ lang, query, env });
        return new Response(renderSearchPage({ lang, defaultLang, query, results }), { status: 200, headers: htmlHeaders({ noindex: true }) });
      } catch (err) {
        return new Response(
          renderSearchPage({ lang, defaultLang, query, results: [], error: String(err?.message || err) }),
          { status: 502, headers: htmlHeaders({ noindex: true }) },
        );
      }
    },
  });
}

export { stripRefresh, TTL, escapeHtml };
