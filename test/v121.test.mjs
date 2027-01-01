import test from "node:test";
import assert from "node:assert/strict";
import { mapUrl } from "../src/urls.js";
import { handleRequest } from "../src/app.js";
import { handleMedia, normalizeMediaType } from "../src/proxy.js";
import { makeFetch, makeCtx, withFetch } from "./helpers.mjs";

const ORIGIN = "https://mirror.example.com";
const ZH = "https://zh.wikipedia.org";
const zhCtx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };

test("搜索入口映射：Special:Search 与旧 /w/index.php 搜索链接改到镜像 /search", () => {
  assert.equal(mapUrl("/wiki/Special:Search", zhCtx), "/search");
  assert.equal(mapUrl("/wiki/Special:Search?search=Python", zhCtx), "/search?q=Python");
  assert.equal(mapUrl(`${ZH}/wiki/Special:Search`, zhCtx), "/search");
  assert.equal(mapUrl("/w/index.php?title=Special:Search&search=Python&fulltext=1", zhCtx), "/search?q=Python");
  assert.equal(mapUrl("/w/index.php?search=Python", zhCtx), "/search?q=Python");
  assert.equal(mapUrl("/wiki/Special:Search?search=Python", { ...zhCtx, variant: "zh-hans" }), "/search?q=Python&variant=zh-hans");
});

test("搜索按钮：/wiki/Special:Search 直出原生搜索页（空查询也能输入关键词）", async () => {
  const searchHtml = `<!DOCTYPE html><html lang="zh"><head><title>搜索 - 维基百科</title></head><body class="skin-vector"><form id="searchform" action="/w/index.php" method="get"><input type="search" name="search"><input type="hidden" name="title" value="Special:搜索"><input type="submit" name="fulltext" value="搜索"></form><div class="mw-search-results"><a href="/wiki/Python">Python</a></div></body></html>`;
  const mock = makeFetch([
    { match: (u) => u.startsWith(`${ZH}/w/index.php?title=Special:Search`), respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: searchHtml }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Special:Search`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('action="/search"'));
    assert.ok(html.includes('name="q"'));
    assert.ok(html.includes('href="/wiki/Python"'));
    const call = mock.calls.find((c) => c.url.startsWith(`${ZH}/w/index.php?title=Special:Search`));
    assert.ok(call);
    assert.ok(!call.url.includes("&search="));

    const res2 = await handleRequest(new Request(`${ORIGIN}/wiki/Special:Search?search=Python`), {}, makeCtx());
    assert.equal(res2.status, 200);
    const call2 = mock.calls.find((c) => c.url.includes("search=Python"));
    assert.ok(call2, "带 search 参数的搜索链接应把关键词传给上游");
  });
});

test("搜索页空查询：/search 也直出原生搜索页", async () => {
  const searchHtml = `<!DOCTYPE html><html><head><title>Search</title></head><body class="skin-vector"><form action="/w/index.php"><input type="search" name="search"><input type="hidden" name="title" value="Special:Search"></form></body></html>`;
  const mock = makeFetch([
    { match: (u) => u.startsWith(`${ZH}/w/index.php?title=Special:Search`), respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: searchHtml }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/search`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('action="/search"'));
    assert.ok(html.includes('name="q"'));
  });
});

test("媒体代理：规范化 Content-Type 与 Content-Length，兼容 Safari", async () => {
  assert.equal(normalizeMediaType("image/jpeg; charset=binary", "/a/b.jpg"), "image/jpeg");
  assert.equal(normalizeMediaType("application/octet-stream", "/a/b.png"), "image/png");
  assert.equal(normalizeMediaType("", "/a/b.svg"), "image/svg+xml");

  const routes = [
    {
      match: (u) => u.includes("/wikipedia/commons/a/a.png"),
      respond: () => ({
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": "999" },
        body: "PNG!",
      }),
    },
  ];
  const res = await handleMedia(
    new Request(`${ORIGIN}/media/upload.wikimedia.org/wikipedia/commons/a/a.png`),
    {},
    "upload.wikimedia.org/wikipedia/commons/a/a.png",
    "",
    makeFetch(routes),
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("content-length"), "4");
  assert.equal(await res.text(), "PNG!");
});

test("媒体代理：不把客户端 Accept（含 avif）转发给上游，统一使用通用 Accept", async () => {
  const mock = makeFetch([
    {
      match: (u) => u.includes("/wikipedia/commons/a/a.jpg"),
      respond: () => ({ status: 200, headers: { "content-type": "image/jpeg" }, body: "JPEG" }),
    },
  ]);
  const res = await handleMedia(
    new Request(`${ORIGIN}/media/upload.wikimedia.org/wikipedia/commons/a/a.jpg`, {
      headers: { accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8" },
    }),
    {},
    "upload.wikimedia.org/wikipedia/commons/a/a.jpg",
    "",
    mock,
  );
  assert.equal(res.status, 200);
  assert.ok(mock.calls[0].init.headers.Accept.includes("image/avif;q=0"));
  assert.ok(mock.calls[0].init.headers.Accept.includes("image/webp;q=0"));
  assert.equal(res.headers.get("content-length"), "4");
});

test("媒体代理：剥离内部 mwv 缓存参数，并在上游协商成 WebP 时改用严格 Accept 重试", async () => {
  let n = 0;
  const mock = makeFetch([
    {
      match: (u) => u.includes("/wikipedia/commons/thumb/a/a/a.jpg/220px-a.jpg"),
      respond: (u, init) => {
        n += 1;
        if (n === 1) {
          return { status: 200, headers: { "content-type": "image/webp" }, body: "WEBP" };
        }
        return { status: 200, headers: { "content-type": "image/jpeg" }, body: "JPEG" };
      },
    },
  ]);
  const res = await handleMedia(
    new Request(`${ORIGIN}/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a/a.jpg/220px-a.jpg?mwv=2`),
    {},
    "upload.wikimedia.org/wikipedia/commons/thumb/a/a/a.jpg/220px-a.jpg",
    "?mwv=2",
    mock,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal(await res.text(), "JPEG");
  assert.equal(mock.calls.length, 2);
  assert.ok(mock.calls.every((c) => !c.url.includes("mwv=")));
  assert.equal(mock.calls[1].init.headers.Accept, "image/jpeg,image/png,image/gif,image/svg+xml");
});
