import test from "node:test";

const WIKI = "wikipedia.org" + "/wiki/";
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
  assert.ok(out.includes('href="https://en.wikipedia.org/w/index.php?title=Bar&amp;action=history"'));
  assert.ok(out.includes('src="/lang/en/w/static/images/x.png"'));
  assert.ok(out.includes('src="/media/upload.wikimedia.org/a.png?mwv=2"'));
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
        match: (u) => u === `https://zh.${WIKI}Python`,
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
    fetchImpl: makeFetch([{ match: (u) => u === `https://zh.${WIKI}Missing`, respond: () => ({ status: 404 }) }]),
  });
  assert.equal(missing.notFound, true);

  const bad = await fetchNativePage({
    lang: "zh",
    title: "Bad",
    fetchImpl: makeFetch([
      { match: (u) => u === `https://zh.${WIKI}Bad`, respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: "plain" }) },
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

test("原生页面：去除 CentralAutoLogin 跟踪像素，手机版切换链接改写正确", () => {
  const source = `<!DOCTYPE html><html><head><title>T</title></head><body class="skin-vector"><noscript><img src="https://login.wikimedia.org/wiki/Special:CentralAutoLogin/start?useformat=desktop&amp;type=1x1"></noscript><a href="//zh.m.wikipedia.org/w/index.php?title=Python&amp;mobileaction=toggle_view_mobile">移动版视图</a></body></html>`;
  const out = rewriteNativePage(source, zhCtx).html;
  assert.ok(!out.includes("CentralAutoLogin"));
  assert.ok(out.includes('href="/wiki/Python?view=mobile"'));
});

test("原生页面：中文变体链接改写到镜像并显示 GitHub 仓库徽标", () => {
  const source = `<!DOCTYPE html><html lang="zh"><head><title>Python - 维基百科</title></head><body class="skin-vector"><a href="/zh-hans/Python">简体</a><a href="/zh-hant/Python">繁體</a><a href="/wiki/Python">条目</a></body></html>`;
  const out = rewriteNativePage(source, { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" }, { base: "", title: "Python" }).html;
  assert.ok(out.includes('href="/wiki/Python?variant=zh-hans"'));
  assert.ok(out.includes('href="/wiki/Python?variant=zh-hant"'));
  assert.ok(out.includes('href="/wiki/Python?variant=zh-hans"') && out.includes(">简体</a>"));
  assert.ok(!out.includes("mirror-variant-switch"));
  assert.ok(!out.includes('href="/lang/zh-yue/wiki/Python"'));
  assert.ok(out.includes('class="mirror-repo-badge"'));
  assert.ok(out.includes('href="https://github.com/HSHSpaceX/wikipedia-live-mirror"'));
  assert.match(out, /mirror-repo-version">v\d+\.\d+\.\d+</);
});

test("fetchNativePage：变体与手机版会带上对应路径、Accept-Language 与 Cookie", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return new Response(fixture("native-vector.html"), { status: 200, headers: { "content-type": "text/html" } });
  };
  await fetchNativePage({ lang: "zh", title: "Python", variant: "zh-hans", mobile: true, fetchImpl });
  const call = calls[0];
  assert.equal(call.url, "https://zh.wikipedia.org/zh-hans/Python");
  assert.match(call.headers["Accept-Language"], /^zh-hans/);
  assert.match(call.headers.Cookie, /mf_useformat=true/);
  assert.equal(call.headers.Referer, "https://zh.wikipedia.org/");
});

test("媒体代理：Referer 使用上游维基域名，遇到 429 会换 Referer 重试且不缓存失败", async () => {
  const { handleMedia } = await import("../src/proxy.js");
  let n = 0;
  const mock = makeFetch([
    {
      match: (u) => u.startsWith("https://upload.wikimedia.org/"),
      respond: () => {
        n += 1;
        if (n === 1) return { status: 429, headers: { "content-type": "text/plain" }, body: "Too Many Requests" };
        return { status: 200, headers: { "content-type": "image/png", "content-length": "4" }, body: "PNG!" };
      },
    },
  ]);
  const res2 = await handleMedia(
    new Request("http://localhost/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a.png/220px-a.png", { headers: { accept: "image/png" } }),
    {},
    "upload.wikimedia.org/wikipedia/commons/thumb/a/a.png/220px-a.png",
    "",
    mock,
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get("content-type"), "image/png");
  assert.equal(await res2.text(), "PNG!");
  assert.equal(mock.calls.length, 2);
  assert.equal(mock.calls[0].init.headers.Referer, "https://commons.wikimedia.org/");
  assert.notEqual(mock.calls[1].init.headers.Referer, mock.calls[0].init.headers.Referer);

  let m = 0;
  const failMock = makeFetch([
    {
      match: (u) => u.startsWith("https://upload.wikimedia.org/"),
      respond: () => {
        m += 1;
        return { status: 429, headers: { "content-type": "text/plain" }, body: "rate limited" };
      },
    },
  ]);
  const failed = await handleMedia(
    new Request("http://localhost/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a.png/220px-a.png"),
    {},
    "upload.wikimedia.org/wikipedia/commons/thumb/a/a.png/220px-a.png",
    "",
    failMock,
  );
  assert.equal(failed.status, 429);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.equal(failMock.calls.length, 2);
});
