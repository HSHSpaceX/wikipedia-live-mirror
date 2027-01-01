import test from "node:test";
import assert from "node:assert/strict";
import { rewriteNativePage } from "../src/native.js";
import { fetchNativePage } from "../src/upstream.js";
import { handleWikiAsset } from "../src/proxy.js";
import { fixture, makeFetch } from "./helpers.mjs";

const zhCtx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };
const enCtx = { lang: "en", host: "en.wikipedia.org", defaultLang: "zh" };

test("原生页面：保留 Vector 2022 外壳与样式表，移除脚本和跳转元信息", () => {
  const out = rewriteNativePage(fixture("native-vector.html"), zhCtx).html;
  assert.ok(out.startsWith("<!DOCTYPE html>"));
  assert.ok(out.includes('<html class="client-nojs vector-feature-language-in-header-enabled'));
  assert.ok(out.includes('<body class="skin-vector skin-vector-search-vue mediawiki'));
  assert.ok(out.includes('href="/w/load.php?lang=zh&amp;modules=startup&amp;only=styles&amp;skin=vector-2022"'));
  assert.ok(!out.includes("<script"));
  assert.ok(!out.includes("http-equiv=\"refresh\""));
  assert.ok(!out.includes("<base"));
  assert.ok(out.includes('name="viewport" content="width=device-width, initial-scale=1"'));
  assert.ok(!out.includes("width=1125"));
});

test("原生页面：英文站点样式与链接带 /lang/en 前缀", () => {
  const source = `<!DOCTYPE html><html lang="en"><head><title>Test</title><link rel="stylesheet" href="/w/load.php?lang=en&modules=skins.vector.styles&only=styles&skin=vector-2022"><script>x()</script></head><body class="skin-vector"><form action="/w/index.php"><input type="hidden" name="title" value="Special:Search"><input type="search" name="search"></form><a href="/wiki/Foo">Foo</a><a href="/w/index.php?title=Bar&action=history">Bar</a><img src="/static/images/x.png"><img src="//upload.wikimedia.org/a.png"></body></html>`;
  const out = rewriteNativePage(source, enCtx).html;
  assert.ok(out.includes('href="/lang/en/w/load.php?lang=en&amp;modules=skins.vector.styles&amp;only=styles&amp;skin=vector-2022"'));
  assert.ok(out.includes('href="/lang/en/wiki/Foo"'));
  assert.ok(out.includes('href="/lang/en/wiki/Bar"'));
  assert.ok(out.includes('src="/lang/en/w/static/images/x.png"'));
  assert.ok(out.includes('src="/media/upload.wikimedia.org/a.png"'));
  assert.ok(out.includes('action="/lang/en/search"'));
  assert.ok(out.includes('name="q"'));
  assert.ok(!out.includes("<script"));
});

test("fetchNativePage：正常返回原生 HTML，404 视为不存在，缺 <html> 报错", async () => {
  const native = await fetchNativePage({
    lang: "zh",
    title: "Python",
    fetchImpl: makeFetch([
      {
        match: (u) => u === "https://zh.wikipedia.org/wiki/Python",
        respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: fixture("native-vector.html") }),
      },
    ]),
  });
  assert.equal(native.ok, true);
  assert.equal(native.native, true);
  assert.equal(native.host, "zh.wikipedia.org");

  const missing = await fetchNativePage({
    lang: "zh",
    title: "Missing",
    fetchImpl: makeFetch([{ match: (u) => u === "https://zh.wikipedia.org/wiki/Missing", respond: () => ({ status: 404 }) }]),
  });
  assert.equal(missing.notFound, true);

  const bad = await fetchNativePage({
    lang: "zh",
    title: "Bad",
    fetchImpl: makeFetch([
      { match: (u) => u === "https://zh.wikipedia.org/wiki/Bad", respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: "plain" }) },
    ]),
  });
  assert.ok(bad.error);
});

test("/w/ 代理：static/ 资源还原到上游 /static/ 路径，/w/ 资源走 /w/ 路径", async () => {
  const mock = makeFetch([
    {
      match: (u) => u === "https://zh.wikipedia.org/static/images/icons/wikipedia.png",
      respond: () => ({ status: 200, headers: { "content-type": "image/png" }, body: "PNG" }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/w/skins/"),
      respond: () => ({ status: 200, headers: { "content-type": "image/svg+xml" }, body: "<svg/>" }),
    },
  ]);
  const a = await handleWikiAsset(new Request("http://localhost/w/static/images/icons/wikipedia.png"), {}, "zh", "static/images/icons/wikipedia.png", "", mock);
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("content-type"), "image/png");
  const b = await handleWikiAsset(new Request("http://localhost/w/skins/Vector/logo.svg"), {}, "zh", "skins/Vector/logo.svg", "", mock);
  assert.equal(b.status, 200);
  assert.ok(mock.calls.some((c) => c.url === "https://zh.wikipedia.org/static/images/icons/wikipedia.png"));
  assert.ok(mock.calls.some((c) => c.url === "https://zh.wikipedia.org/w/skins/Vector/logo.svg"));
});

test("CSS 重写：/static/ 与 /resources/ 走 /w/ 代理", async () => {
  const { rewriteCss } = await import("../src/css.js");
  assert.equal(rewriteCss(".a{background:url(/static/images/a.png)}", zhCtx), '.a{background:url("/w/static/images/a.png")}');
  assert.equal(rewriteCss(".a{background:url(/resources/a.svg)}", enCtx), '.a{background:url("/lang/en/w/resources/a.svg")}');
});
