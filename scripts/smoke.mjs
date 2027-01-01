#!/usr/bin/env node
/**
 * 冒烟测试脚本：
 *   1) 直连模式（默认）：从本机访问真实的维基百科，验证 REST 端点、HTML 重写与媒体地址可用。
 *   2) 线上模式：设置 BASE_URL=https://你的镜像域名 后运行，验证已部署站点的健康检查、
 *      条目页、媒体代理与样式资源。
 *
 * 用法：
 *   npm run smoke
 *   BASE_URL=https://wikipedia-live-mirror.pages.dev npm run smoke
 */
import { handleRequest } from "../src/app.js";
import { fetchArticleHtml, upstreamHeaders } from "../src/upstream.js";
import { parseUpstreamHtml, rewriteHtmlFragment } from "../src/html.js";

const BASE_URL = process.env.BASE_URL;

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function smokeLive() {
  console.log("[smoke] 直连维基百科检查…");
  const article = await fetchArticleHtml({ lang: "zh", title: "Python" });
  assert(article.ok, `获取条目失败：${article.error || article.status}`);
  const doc = parseUpstreamHtml(article.html);
  assert(doc.body && doc.body.length > 200, "正文为空");
  const out = rewriteHtmlFragment(doc.body, { lang: "zh", host: article.host, defaultLang: "zh" });
  const mediaUrls = [...out.matchAll(/(?:src|srcset)="\/media\/([^"\s]+)/g)].map((m) => "/media/" + m[1]);
  assert(mediaUrls.length > 0, "重写后的正文里没有发现 /media 图片地址");
  console.log(`[smoke] 条目正文 OK，重写出 ${mediaUrls.length} 个媒体地址，例如：${mediaUrls[0].slice(0, 90)}`);

  const upstreamMedia = "https://" + mediaUrls[0].slice("/media/".length);
  const res = await fetch(upstreamMedia, { headers: upstreamHeaders() });
  assert(res.ok, `媒体上游返回 ${res.status}（${upstreamMedia}）`);
  const type = res.headers.get("content-type") || "";
  assert(/^image\/|^video\/|^audio\//.test(type), `媒体类型异常：${type}`);
  console.log(`[smoke] 媒体上游 OK：${res.status} ${type}`);
}

async function smokeBase(baseUrl) {
  console.log(`[smoke] 线上站点检查：${baseUrl}`);
  const health = await fetch(`${baseUrl}/healthz`);
  assert(health.ok, `/healthz 返回 ${health.status}`);
  console.log("[smoke] /healthz:", await health.text());

  const page = await fetch(`${baseUrl}/wiki/Python`);
  assert(page.ok, `/wiki/Python 返回 ${page.status}`);
  const html = await page.text();
  assert(/<h1[^>]*class="[^"]*firstHeading[^"]*"/.test(html), "条目页缺少标题");
  const m = html.match(/(?:src|srcset)="(\/media\/[^"\s]+)/);
  assert(m, "条目页里没有 /media 图片地址");
  console.log("[smoke] 条目页 OK，首个媒体地址：", m[1].slice(0, 100));

  const media = await fetch(`${baseUrl}${m[1]}`);
  assert(media.ok, `媒体代理返回 ${media.status}`);
  const type = media.headers.get("content-type") || "";
  assert(/^image\/|^video\/|^audio\//.test(type), `媒体代理 content-type 异常：${type}`);
  console.log(`[smoke] 媒体代理 OK：${media.status} ${type}`);

  const css = await fetch(`${baseUrl}/assets/mirror.css`);
  assert(css.ok, `/assets/mirror.css 返回 ${css.status}`);
  console.log("[smoke] 静态样式 OK");
}

async function smokeLocal() {
  // 不联网也能验证路由层本身（用假上游）
  const res = await handleRequest(new Request("http://localhost/does-not-exist"));
  assert(res.status === 404, `未知路径应返回 404，实际 ${res.status}`);
  console.log("[smoke] 本地路由自检 OK");
}

try {
  if (BASE_URL) {
    await smokeBase(BASE_URL.replace(/\/$/, ""));
  } else {
    await smokeLive();
    await smokeLocal();
  }
  console.log("[smoke] 全部通过 ✅");
} catch (err) {
  console.error("[smoke] 失败 ❌", err?.message || err);
  process.exitCode = 1;
}
