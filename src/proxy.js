/**
 * 代理层：
 *  - /media/<host>/<path>：代理 upload.wikimedia.org 等白名单媒体主机（图片、SVG、音频、视频，支持 Range）
 *  - /w/<path>：代理当前 wiki 的 /w/ 静态资源（load.php 样式、皮肤图片、字体），CSS 会做 url() 重写
 */
import { MEDIA_HOSTS, MEDIA_HOST_PREFIXES, hostForLang, DEFAULT_LANG, TTL } from "./config.js";
import { upstreamHeaders } from "./upstream.js";
import { rewriteCss } from "./css.js";

const SAFE_MEDIA_PATH_RE = /^\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/[\]]*$/;

const ALLOWED_W_PREFIXES = ["load.php", "resources/", "skins/", "images/", "static/", "extensions/"];

function plain(status, message, extraHeaders = {}) {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function splitMediaPath(rest) {
  const slash = rest.indexOf("/");
  const host = (slash === -1 ? rest : rest.slice(0, slash)).toLowerCase();
  const path = slash === -1 ? "/" : rest.slice(slash);
  return { host, path };
}

export async function handleMedia(request, env = {}, rest, search = "", fetchImpl = fetch) {
  const { host, path } = splitMediaPath(rest);
  if (!MEDIA_HOSTS.has(host)) {
    return plain(404, `Media host not allowed: ${host}`);
  }
  if (!path.startsWith("/") || path.includes("..") || path.includes("//") || !SAFE_MEDIA_PATH_RE.test(path)) {
    return plain(400, "Bad media path");
  }
  const prefixes = MEDIA_HOST_PREFIXES[host];
  if (prefixes && !prefixes.some((p) => path.startsWith(p))) {
    return plain(404, `Media path not allowed for host: ${host}`);
  }

  const target = `https://${host}${path}${search || ""}`;
  const origin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "https://wikipedia-live-mirror.pages.dev";
    }
  })();

  const headers = upstreamHeaders(env, {
    Accept:
      request.headers.get("accept") ||
      "image/avif,image/webp,image/apng,image/svg+xml,image/*,video/*,audio/*,*/*;q=0.8",
    Referer: `${origin}/`,
  });
  const range = request.headers.get("range");
  if (range) headers.Range = range;

  const method = request.method === "HEAD" ? "HEAD" : "GET";
  let upstream;
  try {
    upstream = await fetchImpl(target, {
      method,
      headers,
      redirect: "follow",
      cf: {
        cacheEverything: true,
        cacheTtl: TTL.media,
        cacheTtlByStatus: { "200-299": TTL.media, "301-302": 86400, "400-403": 300, "404": 300, "500-599": 0 },
      },
    });
  } catch (err) {
    return plain(502, `Media upstream error: ${err?.message || err}`, { "cache-control": "no-store" });
  }

  const out = new Headers();
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  out.set("access-control-allow-origin", "*");
  out.set("x-content-type-options", "nosniff");
  if (upstream.ok || upstream.status === 206) {
    out.set("cache-control", `public, max-age=604800, s-maxage=${TTL.media}, stale-while-revalidate=86400`);
  } else {
    out.set("cache-control", "public, max-age=60");
  }
  out.set("x-mirror-cache", "MEDIA");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export async function handleWikiAsset(request, env = {}, lang, subPath, search = "", fetchImpl = fetch) {
  const clean = subPath.replace(/^\/+/, "");
  if (!ALLOWED_W_PREFIXES.some((p) => (p.endsWith("/") ? clean.startsWith(p) : clean === p))) {
    return plain(404, "Asset not allowed");
  }
  if (clean.includes("..")) return plain(400, "Bad asset path");

  let host;
  try {
    host = hostForLang(lang);
  } catch {
    return plain(400, "Invalid language");
  }

  // 上游 /static/ 不在 /w/ 下（例如 /static/images/icons/wikipedia.png），
  // 但镜像统一挂在 /w/static/... 路由下，这里还原成上游真实路径。
  const target = clean.startsWith("static/")
    ? `https://${host}/${clean}${search || ""}`
    : `https://${host}/w/${clean}${search || ""}`;
  const headers = upstreamHeaders(env, {
    Accept: request.headers.get("accept") || "*/*",
    Referer: `${host}/`,
  });

  let upstream;
  try {
    upstream = await fetchImpl(target, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers,
      cf: { cacheEverything: true, cacheTtl: TTL.asset },
    });
  } catch (err) {
    return plain(502, `Asset upstream error: ${err?.message || err}`);
  }

  const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/css") && upstream.ok) {
    const defaultLang = (env.MIRROR_LANG || DEFAULT_LANG).toLowerCase();
    const css = rewriteCss(await upstream.text(), { lang, host, defaultLang });
    return new Response(request.method === "HEAD" ? null : css, {
      status: 200,
      headers: {
        "content-type": "text/css; charset=utf-8",
        "cache-control": `public, max-age=3600, s-maxage=${TTL.asset}`,
        "access-control-allow-origin": "*",
        "x-mirror-cache": "ASSET",
      },
    });
  }

  const out = new Headers();
  for (const name of ["content-type", "content-length", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  out.set("cache-control", `public, max-age=86400, s-maxage=${TTL.asset}`);
  out.set("access-control-allow-origin", "*");
  out.set("x-mirror-cache", "ASSET");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
