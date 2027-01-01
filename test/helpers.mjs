import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

export function fixture(name) {
  return readFileSync(join(here, "fixtures", name), "utf8");
}

/**
 * 构造一个可编程的假 fetch：routes 是数组 [{ match(url, init), respond(url, init) }]。
 * 每次调用都会记录到 calls 里，方便断言上游请求地址与请求头。
 */
export function makeFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    for (const route of routes) {
      const matched = typeof route.match === "function" ? route.match(u, init) : u.startsWith(route.match);
      if (matched) {
        const out = await route.respond(u, init);
        if (out instanceof Response) return out;
        const { status = 200, headers = {}, body = "" } = out || {};
        return new Response(body, { status, headers });
      }
    }
    return new Response("not found in mock", { status: 404, headers: { "content-type": "text/plain" } });
  };
  impl.calls = calls;
  return impl;
}

/** 安装一个内存版 Cache API，用于测试缓存命中 */
export function installMemoryCache() {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(request) {
        const key = typeof request === "string" ? request : request.url;
        const hit = store.get(key);
        return hit ? hit.clone() : undefined;
      },
      async put(request, response) {
        const key = typeof request === "string" ? request : request.url;
        store.set(key, response.clone());
      },
      async delete(request) {
        const key = typeof request === "string" ? request : request.url;
        return store.delete(key);
      },
    },
  };
  return store;
}

export function uninstallCache() {
  delete globalThis.caches;
}

/** 带 waitUntil 的假执行上下文，收集后台任务 */
export function makeCtx() {
  const pending = [];
  return {
    pending,
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

/** 用独立 fetch 替换全局 fetch，测试结束记得还原 */
export async function withFetch(mock, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}
