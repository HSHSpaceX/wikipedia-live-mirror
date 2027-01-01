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
 */
import { VERSION, DEFAULT_LANG, MAX_TITLE_LENGTH, isValidLang, hostForLang, basePathFor, TTL } from "./config.js";
import { cachedResponse, withDefaultTTL, stripRefresh } from "./cache.js";
import { fetchArticleHtml, fetchRandomLocation, fetchNativePage } from "./upstream.js";
import { parseUpstreamHtml, rewriteHtmlFragment } from "./html.js";
import { rewriteNativePage } from "./native.js";
import { mapUrl, escapeHtml, stripTags } from "./urls.js";
import { renderArticlePage, renderErrorPage, renderSearchPage, langBase } from "./ui.js";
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

  // 首页（默认语言）
  if (path === "/" || path === "") {
    return headOnly(request, await handleHome(request, env, ctx, defaultLang, defaultLang));
  }

  // /lang/:lang/...
  let lang = defaultLang;
  let rest = path;
  const lm = /^\/lang\/([a-z][a-z0-9-]{0,19})(\/.*)?$/.exec(path);
  if (lm) {
    lang = lm[1];
    rest = lm[2] || "/";
  }

  if (rest === "/" || rest === "") {
    return headOnly(request, await handleHome(request, env, ctx, lang, defaultLang));
  }

  if (rest === "/search") {
    return headOnly(request, await handleSearchPage(request, env, ctx, lang, defaultLang, url));
  }

  if (rest.startsWith("/wiki/")) {
    let rawTitle;
    try {
      rawTitle = decodeURIComponent(rest.slice(6));
    } catch {
      rawTitle = rest.slice(6);
    }
    return headOnly(request, await handleArticle(request, env, ctx, lang, defaultLang, rawTitle, url));
  }

  if (rest.startsWith("/w/")) {
    return headOnly(request, await handleWikiAsset(request, env, lang, rest.slice(3), url.search));
  }

  if (rest.startsWith("/media/")) {
    return headOnly(request, await handleMedia(request, env, rest.slice(7), url.search));
  }

  return headOnly(
    request,
    new Response(
      renderErrorPage({ lang, defaultLang, status: 404, heading: "页面不存在", message: "你访问的地址不在这个镜像里。" }),
      { status: 404, headers: htmlHeaders({ noindex: true }) },
    ),
  );
}

async function handleHome(request, env, ctx, lang, defaultLang) {
  if (!isValidLang(lang)) {
    return new Response(renderErrorPage({ lang: defaultLang, defaultLang, status: 400, heading: "无效的语言代码", message: "语言代码只能包含小写字母、数字和连字符。" }), {
      status: 400,
      headers: htmlHeaders({ noindex: true }),
    });
  }
  const ttl = withDefaultTTL(env, "home");
  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey: new URL(`${basePathFor(lang, defaultLang) || ""}/`, request.url).toString(),
    produce: async () => {
      // 默认直出维基百科原生首页（Vector 2022 皮肤）
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({ lang, path: "/", env });
        if (native.ok) {
          try {
            const page = rewriteNativePage(native.html, { lang, host: native.host, defaultLang }, { base: langBase(lang, defaultLang) });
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

async function handleArticle(request, env, ctx, lang, defaultLang, rawTitle, url) {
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

  // 其他特殊页面不做镜像，给出说明
  if (/^(Special|特殊):/i.test(title)) {
    return new Response(
      renderErrorPage({
        lang,
        defaultLang,
        status: 404,
        heading: "暂不支持特殊页面",
        message: `“${title.replace(/_/g, " ")}” 是维基百科的特殊页面（如最近更改、贡献记录等），本镜像只提供条目页、文件页与随机跳转。`,
      }),
      { status: 404, headers: htmlHeaders({ noindex: true }) },
    );
  }

  const ttl = withDefaultTTL(env, "article");
  const base = langBase(lang, defaultLang);
  const variant = url.searchParams.get("variant") || "";
  const keyUrl =
    new URL(`${base}/wiki/${encodeURIComponent(title)}`, url.origin).toString() + (variant ? `?variant=${encodeURIComponent(variant)}` : "");

  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey: keyUrl,
    produce: async () => {
      // 默认直出维基百科原生条目页（完整 Vector 2022 外壳）
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({ lang, title, env });
        if (native.notFound) {
          return new Response(
            renderErrorPage({
              lang,
              defaultLang,
              status: 404,
              heading: "条目不存在",
              message: `维基百科上还没有“${title.replace(/_/g, " ")}”这个条目，或者它已被删除。可以搜索其他关键词，或打开一个随机条目。`,
            }),
            { status: 404, headers: htmlHeaders({ noindex: true }) },
          );
        }
        if (native.ok) {
          try {
            const page = rewriteNativePage(native.html, { lang, host: native.host, defaultLang }, { base });
            return new Response(page.html, { status: 200, headers: htmlHeaders() });
          } catch {
            /* 原生页面处理失败时回退到 Parsoid 精简读页 */
          }
        }
      }

      const up = await fetchArticleHtml({ lang, title, env });
      if (up.notFound) {
        return new Response(
          renderErrorPage({
            lang,
            defaultLang,
            status: 404,
            heading: "条目不存在",
            message: `维基百科上还没有“${title.replace(/_/g, " ")}”这个条目，或者它已被删除。可以搜索其他关键词，或打开一个随机条目。`,
          }),
          { status: 404, headers: htmlHeaders({ noindex: true }) },
        );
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
      const urlCtx = { lang, host: up.host, defaultLang };
      const bodyHtml = rewriteHtmlFragment(doc.body, urlCtx);
      const displayTitle = stripTags(up.displayTitle || "") || doc.title || title.replace(/_/g, " ");
      const upstreamUrl = `https://${up.host}/wiki/${encodeURIComponent(title)}`;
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
        upstreamUrl,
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

async function handleSearchPage(request, env, ctx, lang, defaultLang, url) {
  if (!isValidLang(lang)) {
    return new Response(renderErrorPage({ lang: defaultLang, defaultLang, status: 400, heading: "无效的语言代码", message: "语言代码不正确。" }), {
      status: 400,
      headers: htmlHeaders({ noindex: true }),
    });
  }
  const query = (url.searchParams.get("q") || "").trim().slice(0, 200);
  if (!query) {
    return new Response(renderSearchPage({ lang, defaultLang, query: "", results: [] }), { status: 200, headers: htmlHeaders({ noindex: true }) });
  }

  const ttl = withDefaultTTL(env, "search");
  const base = langBase(lang, defaultLang);
  return cachedResponse({
    request,
    ctx,
    ttl,
    cacheKey: new URL(`${base}/search?q=${encodeURIComponent(query)}`, url.origin).toString(),
    produce: async () => {
      if (env.MIRROR_UI !== "classic") {
        const native = await fetchNativePage({
          lang,
          path: `/w/index.php?title=Special:Search&search=${encodeURIComponent(query)}&fulltext=1`,
          env,
        });
        if (native.ok) {
          try {
            const page = rewriteNativePage(native.html, { lang, host: native.host, defaultLang }, { base });
            return new Response(page.html, { status: 200, headers: htmlHeaders({ noindex: true }) });
          } catch {
            /* 回退到内置搜索页 */
          }
        }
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
