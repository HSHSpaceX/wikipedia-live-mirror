/**
 * 边缘缓存封装：使用 Cloudflare Cache API（caches.default）。
 * 在 Node 本地测试/开发环境中没有 caches，会自动退化为直接请求上游。
 */
import { TTL } from "./config.js";

export function getCache() {
  try {
    if (typeof caches !== "undefined" && caches && caches.default) return caches.default;
  } catch {
    /* ignore */
  }
  return null;
}

export function stripRefresh(url) {
  const u = new URL(url);
  u.searchParams.delete("refresh");
  return u.toString();
}

/**
 * 通用缓存流程：
 *  - ?refresh=1 强制绕过缓存并回源
 *  - 命中返回带 x-mirror-cache: HIT 的响应
 *  - 未命中执行 produce()，200 响应写入边缘缓存（TTL 秒）
 */
export async function cachedResponse({ request, ctx, ttl, produce, cacheKey, cacheControl }) {
  const cache = getCache();
  const force = new URL(request.url).searchParams.has("refresh");
  const keyUrl = cacheKey || stripRefresh(request.url);
  const key = new Request(keyUrl, { method: "GET" });

  if (cache && !force) {
    try {
      const hit = await cache.match(key);
      if (hit) return cloneWithHeader(hit, "x-mirror-cache", "HIT");
    } catch {
      /* 缓存读取失败时忽略，直接回源 */
    }
  }

  const response = await produce();

  if (response.status !== 200) {
    return response;
  }

  const seconds = Number(ttl) > 0 ? Number(ttl) : 0;
  // 同时让浏览器缓存 1 小时内的页面，减少重复访问产生的 Pages Functions 调用；
  // 边缘缓存仍按完整 TTL 生效，?refresh=1 可强制回源。
  const browserMaxAge = Math.min(seconds, 3600);
  const cc =
    cacheControl ||
    (seconds > 0
      ? `public, max-age=${browserMaxAge}, s-maxage=${seconds}, stale-while-revalidate=${Math.max(seconds * 2, 60)}`
      : "public, max-age=0, s-maxage=0, must-revalidate");
  response.headers.set("cache-control", cc);
  response.headers.set("x-mirror-cache", force ? "BYPASS" : "MISS");

  if (cache && seconds > 0 && ctx && typeof ctx.waitUntil === "function") {
    try {
      ctx.waitUntil(cache.put(key, response.clone()));
    } catch {
      /* ignore */
    }
  }
  return response;
}

export function cloneWithHeader(response, name, value) {
  const headers = new Headers(response.headers);
  headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function withDefaultTTL(env, key) {
  const n = Number(env?.[`MIRROR_TTL_${key.toUpperCase()}`]);
  return Number.isFinite(n) && n >= 0 ? n : TTL[key] ?? 0;
}
