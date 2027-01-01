#!/usr/bin/env node
/**
 * 本地开发服务器（无需安装任何依赖）：
 *   node scripts/dev-server.mjs          # 直连真实维基百科（需要网络能访问 wikipedia.org）
 *   node scripts/dev-server.mjs --mock   # 使用内置假数据，离线预览页面与图片代理
 * 环境变量：PORT（默认 8788）、MIRROR_LANG（默认 zh）
 */
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname } from "node:path";
import { handleRequest } from "../src/app.js";
import { fixture } from "../test/helpers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const args = new Set(process.argv.slice(2));
const MOCK = args.has("--mock");
const PORT = Number(process.env.PORT || 8788);

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
};

const TINY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#eaecf0"/><text x="160" y="108" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#54595d">Mock Image</text></svg>';

function installMockUpstream() {
  const parsoid = fixture("parsoid-python.html");
  const nativeVector = fixture("native-vector.html");
  const nativeHome = fixture("native-home.html");
  const nativeSearch = fixture("native-search.html");
  const feed = {
    tfa: {
      titles: { normalized: "Python" },
      extract: "Python 是一种广泛使用的高级编程语言，由吉多·范罗苏姆设计。",
      thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/320px-Example.jpg" },
    },
    image: {
      title: "File:Example.jpg",
      thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/640px-Example.jpg" },
      description: { text: "每日图片（mock）" },
    },
    mostread: { pages: [{ titles: { normalized: "Python" }, views: 12345 }, { titles: { normalized: "编程语言" }, views: 8000 }] },
    onthisday: [{ year: 1991, text: "Python 首次发布", pages: [{ titles: { normalized: "Python" } }] }],
  };

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u === "https://zh.wikipedia.org/") {
      return new Response(nativeHome, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (u.startsWith("https://zh.wikipedia.org/wiki/Python")) {
      return new Response(nativeVector, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (u.includes("title=Special:Search")) {
      return new Response(nativeSearch, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (u.startsWith("https://zh.wikipedia.org/static/")) {
      return new Response(TINY_SVG, { status: 200, headers: { "content-type": "image/svg+xml" } });
    }
    if (u.includes("/api/rest_v1/page/html/")) {
      return new Response(parsoid, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (u.includes("/api/rest_v1/feed/featured/")) {
      return new Response(JSON.stringify(feed), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.includes("action=query&list=search")) {
      return new Response(
        JSON.stringify({ query: { search: [{ title: "Python", snippet: '<span class="searchmatch">Python</span> 编程语言', timestamp: new Date().toISOString() }] } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (u.includes("/wiki/Special:Random")) {
      return new Response(null, { status: 302, headers: { location: "https://zh.wikipedia.org/wiki/Python" } });
    }
    if (u.includes("upload.wikimedia.org") || u.includes("maps.wikimedia.org")) {
      return new Response(TINY_SVG, { status: 200, headers: { "content-type": "image/svg+xml" } });
    }
    if (u.includes("/w/load.php")) {
      return new Response(".mw-parser-output .mock{background:url(//upload.wikimedia.org/mock.png)}", { status: 200, headers: { "content-type": "text/css" } });
    }
    return new Response("mock upstream: not found", { status: 404 });
  };
}

async function serveStatic(pathname) {
  const rel = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(publicDir, rel);
  if (!filePath.startsWith(publicDir)) return null;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return null;
    const data = await readFile(filePath);
    return new Response(data, {
      status: 200,
      headers: { "content-type": MIME[extname(filePath)] || "application/octet-stream", "cache-control": "no-cache" },
    });
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    let response = null;
    if (url.pathname.startsWith("/assets/")) {
      response = await serveStatic(url.pathname);
    }
    if (!response) {
      const request = new Request(url.toString(), { method: req.method, headers: req.headers });
      const ctx = { waitUntil: () => {} };
      response = await handleRequest(request, { MIRROR_LANG: process.env.MIRROR_LANG || "zh" }, ctx);
    }
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const buffer = Buffer.from(await response.arrayBuffer());
    res.end(buffer);
  } catch (err) {
    res.statusCode = 500;
    res.end(`dev server error: ${err?.stack || err}`);
  }
});

if (MOCK) {
  installMockUpstream();
  console.log("[dev] 已启用 mock 上游（离线预览）");
}

server.listen(PORT, () => {
  console.log(`[dev] 本地预览： http://localhost:${PORT}/`);
  console.log(`[dev] 条目页示例： http://localhost:${PORT}/wiki/Python`);
});
