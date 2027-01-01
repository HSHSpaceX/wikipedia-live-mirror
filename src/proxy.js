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

/** 给媒体请求挑选最合适的上游 Referer（维基媒体按 Referer/UA 判断是否限流） */
export function mediaReferer(host, path, lang = DEFAULT_LANG) {
  if (host === "upload.wikimedia.org") {
    const m = /^\/wikipedia\/([a-z0-9-]+)\//i.exec(path);
    const code = m ? m[1].toLowerCase() : "";
    if (!code || code === "commons") return "https://commons.wikimedia.org/";
    if (code === "meta" || code === "species" || code === "incubator") return `https://${code}.wikimedia.org/`;
    return `https://${code}.wikipedia.org/`;
  }
  try {
    return `https://${hostForLang(lang)}/`;
  } catch {
    return "https://commons.wikimedia.org/";
  }
}

function isRetryableStatus(status) {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

/** 媒体扩展名 → MIME 兜底表（部分上游/缓存返回 octet-stream，Safari 会拒绝显示） */
const MIME_BY_EXT = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
  ico: "image/x-icon",
  xcf: "image/x-xcf",
  djvu: "image/vnd.djvu",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  ogv: "video/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  m4a: "audio/mp4",
  webm: "video/webm",
  mp4: "video/mp4",
  pdf: "application/pdf",
};

/** 规范化媒体 Content-Type：去掉参数、统一小写；缺失或过于笼统时按扩展名推断 */
export function normalizeMediaType(rawType, path = "") {
  const raw = String(rawType || "").split(";")[0].trim().toLowerCase();
  if (raw && raw !== "application/octet-stream" && raw !== "binary/octet-stream" && raw !== "text/plain") {
    return raw;
  }
  const clean = String(path || "").split(/[?#]/)[0];
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(clean) || [])[1]?.toLowerCase() || "";
  return MIME_BY_EXT[ext] || raw || "application/octet-stream";
}

/**
 * 固定发给上游的 Accept：不转发客户端协商结果，并且明确拒绝 WebP / AVIF / JPEG XL。
 * 维基媒体缩略图会根据 Accept 返回 WebP/AVIF 等新格式，旧款 iPad Safari 无法解码，
 * 表现为“原图能打开、页面里的缩略图全是空白”；这里强制上游返回 JPEG/PNG/GIF/SVG。
 */
const MEDIA_ACCEPT =
  "image/jpeg,image/png,image/gif,image/svg+xml,image/x-icon,image/tiff;q=0.8,image/webp;q=0,image/avif;q=0,image/jxl;q=0,video/*;q=0.5,audio/*;q=0.5,*/*;q=0.1";

/** 兜底重试用的最严格 Accept（不含任何通配符，杜绝格式协商） */
const STRICT_IMAGE_ACCEPT = "image/jpeg,image/png,image/gif,image/svg+xml";

/** 镜像内部缓存版本参数，仅用于浏览器/CDN 缓存分桶，转发上游前会剥掉 */
function stripMirrorParams(search) {
  if (!search) return "";
  const raw = String(search).replace(/^\?/, "");
  if (!raw) return "";
  const params = new URLSearchParams(raw);
  params.delete("mwv");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** 上游是否对缩略图做了现代格式协商（旧 Safari 无法解码） */
function isModernNegotiatedImage(response) {
  const ct = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  return ct === "image/webp" || ct === "image/avif" || ct === "image/jxl";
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

  const target = `https://${host}${path}${stripMirrorParams(search)}`;
  const defaultLang = (env.MIRROR_LANG || DEFAULT_LANG).toLowerCase();

  const primaryReferer = mediaReferer(host, path, defaultLang);
  const fallbackReferer =
    primaryReferer === "https://commons.wikimedia.org/" ? "https://www.wikipedia.org/" : "https://commons.wikimedia.org/";
  const headers = upstreamHeaders(env, {
    Accept: MEDIA_ACCEPT,
    Referer: primaryReferer,
  });
  const range = request.headers.get("range");
  if (range) headers.Range = range;

  const method = request.method === "HEAD" ? "HEAD" : "GET";
  const fetchOptions = {
    method,
    redirect: "follow",
    cf: {
      cacheEverything: true,
      cacheTtl: TTL.media,
      // 只缓存成功响应；403/429 等限流错误不能被缓存，否则会一直显示破图
      cacheTtlByStatus: { "200-299": TTL.media, "301-302": 86400 },
    },
  };
  let upstream;
  try {
    upstream = await fetchImpl(target, { ...fetchOptions, headers });
    const retryable = isRetryableStatus(upstream.status);
    const negotiated = !retryable && isModernNegotiatedImage(upstream) && /\.(jpe?g|png|gif|svg)$/i.test(path);
    if (retryable || negotiated) {
      try {
        await upstream.body?.cancel?.();
      } catch {
        /* ignore */
      }
      // 限流时换一个 Referer 重试；格式协商成 WebP/AVIF 时改用最严格 Accept 重试
      const retryHeaders = negotiated
        ? { ...headers, Accept: STRICT_IMAGE_ACCEPT, Referer: primaryReferer }
        : { ...headers, Referer: fallbackReferer };
      upstream = await fetchImpl(target, { ...fetchOptions, headers: retryHeaders });
    }
  } catch (err) {
    return plain(502, `Media upstream error: ${err?.message || err}`, { "cache-control": "no-store" });
  }

  const out = new Headers();
  const contentType = normalizeMediaType(upstream.headers.get("content-type"), path);
  out.set("content-type", contentType);
  for (const name of ["content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  out.set("access-control-allow-origin", "*");
  out.set("x-content-type-options", "nosniff");
  if (upstream.ok || upstream.status === 206) {
    out.set("cache-control", `public, max-age=604800, s-maxage=${TTL.media}, stale-while-revalidate=86400`);
  } else {
    out.set("cache-control", "no-store");
  }
  out.set("x-mirror-cache", "MEDIA");

  // 图片（非 Range、非 HEAD）完整读入后返回：Content-Length 与实际字节严格一致，
  // 避免上游压缩/分块导致 Safari（iPad）因长度或 MIME 不匹配而破图。
  const isRange = Boolean(range);
  const isImage = contentType.startsWith("image/");
  const declaredLength = Number(upstream.headers.get("content-length") || "");
  const canBuffer =
    method === "GET" &&
    upstream.status === 200 &&
    isImage &&
    !isRange &&
    (!Number.isFinite(declaredLength) || declaredLength <= 12 * 1024 * 1024);
  if (canBuffer) {
    try {
      const buf = await upstream.arrayBuffer();
      out.set("content-length", String(buf.byteLength));
      return new Response(buf, { status: upstream.status, statusText: upstream.statusText, headers: out });
    } catch {
      /* 读取失败则退回流式返回 */
    }
  }
  // 流式响应不转发上游 Content-Length（206 与 HEAD 除外），由运行时按实际字节数处理
  if (upstream.status === 206 || method === "HEAD") {
    const len = upstream.headers.get("content-length");
    if (len) out.set("content-length", len);
  }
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
    const assetInit = {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers,
      cf: { cacheEverything: true, cacheTtl: TTL.asset },
    };
    upstream = await fetchImpl(target, assetInit);
    if (isRetryableStatus(upstream.status)) {
      try {
        await upstream.body?.cancel?.();
      } catch {
        /* ignore */
      }
      upstream = await fetchImpl(target, { ...assetInit, headers: { ...headers, Referer: `https://${host}/wiki/Main_Page` } });
    }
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
