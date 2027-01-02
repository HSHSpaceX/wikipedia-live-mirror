import test from "node:test";

const WIKI = "wikipedia.org" + "/wiki/";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { VERSION } from "../src/config.js";
import { fixture, makeFetch, installMemoryCache, uninstallCache, makeCtx, withFetch } from "./helpers.mjs";

const ORIGIN = "https://mirror.example.com";
const PARSOID = fixture("parsoid-python.html");
const NATIVE = fixture("native-vector.html");
const NATIVE_HOME = fixture("native-home.html");
const NATIVE_SEARCH = fixture("native-search.html");

const FEED = {
  tfa: {
    titles: { normalized: "Python" },
    extract: "Python 是一种高级编程语言。",
    thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/320px-Example.jpg" },
  },
  image: {
    title: "File:Example.jpg",
    thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/640px-Example.jpg" },
    description: { text: "一张示例图片" },
  },
  mostread: { pages: [{ titles: { normalized: "Python" }, views: 12345 }] },
  onthisday: [{ year: 1991, text: "Python 首次发布", pages: [{ titles: { normalized: "Python" } }] }],
};

function standardRoutes(extra = []) {
  return [
    ...extra,
    {
      match: (u) => u === `https://zh.${WIKI}Python`,
      respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: NATIVE }),
    },
    {
      match: (u) => u === `https://zh.${WIKI}Missing`,
      respond: () => ({ status: 404, headers: { "content-type": "text/html; charset=utf-8" }, body: "<html><body>not found</body></html>" }),
    },
    {
      match: (u) => u === "https://zh.wikipedia.org/",
      respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: NATIVE_HOME }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/w/index.php?title=Special:Search"),
      respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: NATIVE_SEARCH }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/api/rest_v1/page/html/Python"),
      respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: PARSOID }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/api/rest_v1/page/html/Missing"),
      respond: () => ({ status: 404, headers: { "content-type": "application/json" }, body: '{"title":"Not found."}' }),
    },
    {
      match: (u) => u.includes("/api/rest_v1/feed/featured/"),
      respond: () => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(FEED) }),
    },
    {
      match: (u) => u.startsWith(`https://zh.${WIKI}Special:Random`),
      respond: () => ({ status: 302, headers: { location: `https://zh.${WIKI}Python` } }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/w/api.php?action=query&list=search"),
      respond: () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: { search: [{ title: "Python", snippet: '<span class="searchmatch">Python</span> 编程语言', timestamp: "2027-01-01T00:00:00Z" }] } }),
      }),
    },
    {
      match: (u) => u.startsWith("https://upload.wikimedia.org/"),
      respond: () => ({ status: 200, headers: { "content-type": "image/jpeg", "content-length": "4", etag: '"abc"' }, body: "JPEG" }),
    },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/w/load.php"),
      respond: () => ({
        status: 200,
        headers: { "content-type": "text/css; charset=utf-8" },
        body: ".mw-parser-output .a{background:url(//upload.wikimedia.org/wikipedia/commons/a.png)}",
      }),
    },
  ];
}

test("GET /healthz 返回版本信息", async () => {
  const res = await handleRequest(new Request(`${ORIGIN}/healthz`), {}, makeCtx());
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, "ok");
  assert.equal(data.version, VERSION);
});

test("GET /robots.txt 与非法方法", async () => {
  const robots = await handleRequest(new Request(`${ORIGIN}/robots.txt`), {}, makeCtx());
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /User-agent/);

  const post = await handleRequest(new Request(`${ORIGIN}/`, { method: "POST" }), {}, makeCtx());
  assert.equal(post.status, 405);
});

test("/wiki/Python 直出维基百科原生 Vector 2022 界面", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.match(res.headers.get("content-security-policy") || "", /script-src 'none'/);
    const html = await res.text();

    // 原生外壳与 class 保留
    assert.ok(html.includes('<html class="client-nojs vector-feature-language-in-header-enabled'));
    assert.ok(html.includes('<body class="skin-vector skin-vector-search-vue mediawiki'));
    assert.ok(html.includes('<h1 class="firstHeading mw-first-heading"><span class="mw-page-title-main">Python</span></h1>'));
    assert.ok(html.includes("<title>Python - 维基百科，自由的百科全书</title>"));

    // 原生样式表走 /w/ 代理，内联样式里的资源也重写
    assert.ok(html.includes('href="/w/load.php?lang=zh&amp;modules=startup&amp;only=styles&amp;skin=vector-2022"'));
    assert.ok(html.includes('href="/w/load.php?lang=zh&amp;modules=skins.vector.styles&amp;only=styles&amp;skin=vector-2022"'));
    assert.ok(html.includes('url("/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/320px-Example.jpg?mwv=2")'));
    assert.ok(html.includes('url("/w/static/images/bg.png")'));

    // 链接、图片、srcset、音视频、静态资源
    assert.ok(html.includes('href="/wiki/吉多·范罗苏姆"'));
    assert.ok(html.includes('href="/lang/en/wiki/Python_(programming_language)"'));
    assert.ok(html.includes('href="https://zh.wikipedia.org/w/index.php?title=Python&amp;action=history"'));
    assert.ok(html.includes('href="https://www.python.org/"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg?mwv=2"'));
    assert.ok(html.includes('srcset="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/330px-Example.jpg?mwv=2 1.5x, /media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/440px-Example.jpg?mwv=2 2x"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/transcoded/x/x1/Sample.webm/Sample.webm.480p.vp9.webm?mwv=2"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/x/x1/Sample.vtt?mwv=2"'));
    assert.ok(html.includes("url(&quot;/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/100px-Example.jpg?mwv=2&quot;)"));
    assert.ok(html.includes('url("/media/upload.wikimedia.org/wikipedia/commons/thumb/f/fa/Flag.png/20px-Flag.png?mwv=2")'));
    assert.ok(html.includes('src="/w/static/images/icons/wikipedia.png"'));
    assert.ok(html.includes('src="/w/static/images/icons/info.svg"'));
    assert.ok(html.includes('src="/media/wikimedia.org/api/rest_v1/media/math/render/svg/abc123?mwv=2"'));

    // 搜索表单改到镜像 /search
    assert.ok(html.includes('action="/search"'));
    assert.ok(html.includes('name="q"'));
    assert.ok(!html.includes('name="search"'));
    assert.ok(!/name="title"/.test(html.split('<body')[1] || ""));

    // 安全与清理
    assert.ok(!html.includes("<script"));
    assert.ok(!html.includes("onclick"));
    assert.ok(!html.includes('http-equiv="refresh"'));
    assert.ok(!html.includes("width=1125"));
    assert.ok(html.includes('name="viewport" content="width=device-width, initial-scale=1"'));
    assert.ok(!html.includes("//upload.wikimedia.org"));
    assert.ok(!/(?:href|src|srcset|action)="\/\//.test(html));

    // 校验请求了原生页面端点，并带上了合规的 User-Agent
    const call = mock.calls.find((c) => c.url === `https://zh.${WIKI}Python`);
    assert.ok(call);
    assert.match(call.init.headers["User-Agent"], /WikipediaLiveMirror/);
  });
});

test("经典模式（MIRROR_UI=classic）仍可走 Parsoid 精简读页", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Python`), { MIRROR_UI: "classic" }, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('<h1 class="firstHeading">Python</h1>'));
    assert.ok(html.includes(`href="/assets/mirror.css?v=${VERSION}"`));
  });
});

test("不存在的条目返回极简 404 页（维基图标 + 404 + 原站链接）", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Missing`), {}, makeCtx());
    assert.equal(res.status, 404);
    const html = await res.text();
    assert.ok(html.includes("<title>404 - 维基百科</title>"));
    assert.ok(html.includes("/assets/wikipedia-icon.svg"));
    assert.ok(html.includes("<h1>404</h1>"));
    assert.ok(html.includes("在原站访问"));
    assert.ok(html.includes("https://zh.wikipedia.org" + "/wiki/Missing"));
    assert.ok(!html.includes("mirror-article"));
    assert.ok(!html.includes("mirror-header"));
    assert.ok(!html.includes("维基百科实时镜像"));
  });
});

test("REST 端点失败时自动回退到 /w/rest.php 与 action=parse", async () => {
  const nativeHtml = "<!DOCTYPE html><html><head><title>Fallback - 维基百科，自由的百科全书</title></head><body><section><p>来自原生 Parsoid，<a href=\"./目标\">链接</a></p></section></body></html>";

  const routesA = [
    {
      match: (u) => u === `https://zh.${WIKI}Fallback`,
      respond: () => ({ status: 503, body: "down" }),
    },
    {
      match: (u) => u.includes("/api/rest_v1/page/html/Fallback"),
      respond: () => ({ status: 503, body: "down" }),
    },
    {
      match: (u) => u.includes("/w/rest.php/v1/page/Fallback/html"),
      respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: nativeHtml }),
    },
  ];
  await withFetch(makeFetch(routesA), async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Fallback`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/wiki/目标"'));
    assert.ok(html.includes('<h1 class="firstHeading">Fallback</h1>'));
  });

  const routesB = [
    {
      match: (u) => u === `https://zh.${WIKI}ParseFallback`,
      respond: () => ({ status: 503, body: "down" }),
    },
    {
      match: (u) => u.includes("/api/rest_v1/page/html/") || u.includes("/w/rest.php/"),
      respond: () => ({ status: 503, body: "down" }),
    },
    {
      match: (u) => u.includes("action=parse"),
      respond: () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          parse: {
            title: "ParseFallback",
            displaytitle: "<b>ParseFallback</b>",
            text: '<div class="mw-parser-output"><p>传统解析结果，<a href="/wiki/目标">链接</a><img src="//upload.wikimedia.org/a/b.png"></p></div>',
          },
        }),
      }),
    },
  ];
  await withFetch(makeFetch(routesB), async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/ParseFallback`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/wiki/目标"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/a/b.png?mwv=2"'));
    assert.ok(html.includes('<h1 class="firstHeading">ParseFallback</h1>'));
  });
});

test("上游 5xx 全部失败时返回 502 错误页", async () => {
  const routes = [{ match: () => true, respond: () => ({ status: 500, body: "boom" }) }];
  await withFetch(makeFetch(routes), async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Any`), {}, makeCtx());
    assert.equal(res.status, 502);
    const html = await res.text();
    assert.ok(html.includes("上游暂时不可用"));
  });
});

test("Special:Random 跟随上游 302 重定向", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Special:Random`), {}, makeCtx());
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), `${ORIGIN}/wiki/Python`);
    const call = mock.calls.find((c) => c.url.includes("Special:Random"));
    assert.equal(call.init.redirect, "manual");
  });
});

test("其他特殊页面（含登录）返回极简 404 页并保留原站链接", async () => {
  for (const title of ["Special:RecentChanges", "Special:UserLogin", "Special:%E7%94%A8%E6%88%B7%E7%99%BB%E5%BD%95"]) {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/${title}`), {}, makeCtx());
    assert.equal(res.status, 404);
    const html = await res.text();
    assert.ok(html.includes("<h1>404</h1>"));
    assert.ok(html.includes("/assets/wikipedia-icon.svg"));
    const decoded = decodeURIComponent(title).replace(/ /g, "_");
    assert.ok(html.includes("https://zh.wikipedia.org" + "/wiki/" + encodeURIComponent(decoded)));
    assert.ok(!html.includes("mirror-header"));
  }
});

test("其他语言：/lang/en/wiki/Python 使用 en.wikipedia.org 并保留 /lang/en 前缀", async () => {
  const enHtml = `<!DOCTYPE html><html class="client-nojs skin-vector-2022" lang="en" dir="ltr"><head><title>Python - Wikipedia</title><link rel="stylesheet" href="/w/load.php?lang=en&modules=skins.vector.styles&only=styles&skin=vector-2022"></head><body class="skin-vector skin-vector-2022"><header><form id="searchform" action="/w/index.php" method="get"><input type="hidden" name="title" value="Special:Search"><input type="search" name="search"></form></header><h1 class="firstHeading">Python</h1><div class="mw-parser-output"><p><a href="./Guido_van_Rossum">Guido</a></p><img src="//upload.wikimedia.org/wikipedia/commons/a.png"></div></body></html>`;
  const routes = [
    {
      match: (u) => u === `https://en.${WIKI}Python`,
      respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: enHtml }),
    },
  ];
  const mock = makeFetch(routes);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/lang/en/wiki/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/lang/en/wiki/Guido_van_Rossum"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/a.png?mwv=2"'));
    assert.ok(html.includes('action="/lang/en/search"'));
    assert.ok(html.includes('href="/lang/en/w/load.php?lang=en&amp;modules=skins.vector.styles&amp;only=styles&amp;skin=vector-2022"'));
    assert.ok(html.includes('<html class="client-nojs skin-vector-2022" lang="en"'));
    assert.ok(mock.calls.some((c) => c.url === `https://en.${WIKI}Python`));
  });
});

test("静态资源通过 ASSETS 绑定返回；缺少绑定时 404", async () => {
  const fakeAssets = {
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === "/assets/mirror.css") {
        return new Response(".mirror-body{}", { status: 200, headers: { "content-type": "text/css; charset=utf-8" } });
      }
      return new Response("not found", { status: 404 });
    },
  };
  const ok = await handleRequest(new Request(`${ORIGIN}/assets/mirror.css`), { ASSETS: fakeAssets }, makeCtx());
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /text\/css/);
  assert.equal(await ok.text(), ".mirror-body{}");

  const missing = await handleRequest(new Request(`${ORIGIN}/assets/nope.css`), { ASSETS: fakeAssets }, makeCtx());
  assert.equal(missing.status, 404);

  const noBinding = await handleRequest(new Request(`${ORIGIN}/assets/mirror.css`), {}, makeCtx());
  assert.equal(noBinding.status, 404);
});

test("媒体代理：透传类型、支持 Range、拒绝非白名单主机", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const target = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg";
    const res = await handleRequest(new Request(`${ORIGIN}/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg`, { headers: { Range: "bytes=0-3" } }), {}, makeCtx());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.equal(res.headers.get("x-mirror-cache"), "MEDIA");
    assert.match(res.headers.get("cache-control") || "", /s-maxage=2592000/);
    assert.equal(await res.text(), "JPEG");

    const call = mock.calls.find((c) => c.url === target);
    assert.ok(call, "应向上游请求完全一致的媒体地址");
    assert.equal(call.init.headers.Range, "bytes=0-3");
    assert.match(call.init.headers["User-Agent"], /WikipediaLiveMirror/);

    // 数学公式等 wikimedia.org REST 媒体走代理；非媒体路径被拒绝
    const mathCallBefore = mock.calls.length;
    const mathBlocked = await handleRequest(new Request(`${ORIGIN}/media/wikimedia.org/wiki/Python`), {}, makeCtx());
    assert.equal(mathBlocked.status, 404);
    assert.equal(mock.calls.length, mathCallBefore, "wikimedia.org 非 REST 媒体路径不应发起上游请求");

    const before = mock.calls.length;
    const blocked = await handleRequest(new Request(`${ORIGIN}/media/evil.example.com/a.png`), {}, makeCtx());
    assert.equal(blocked.status, 404);
    assert.equal(mock.calls.length, before, "非白名单主机不应发起上游请求");

    const badPath = await handleRequest(new Request(`${ORIGIN}/media/upload.wikimedia.org/wikipedia//etc`), {}, makeCtx());
    assert.equal(badPath.status, 400);
  });
});

test("/w/ 资源代理：CSS 会重写 url()", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/w/load.php?lang=zh&modules=a`), {}, makeCtx());
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/css/);
    const css = await res.text();
    assert.ok(css.includes('url("/media/upload.wikimedia.org/wikipedia/commons/a.png?mwv=2")'));
    assert.ok(mock.calls.some((c) => c.url.startsWith("https://zh.wikipedia.org/w/load.php?lang=zh&modules=a")));

    const denied = await handleRequest(new Request(`${ORIGIN}/w/api.php?action=query`), {}, makeCtx());
    assert.equal(denied.status, 404);
  });
});

test("搜索页：直出原生搜索结果并链接到镜像条目", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/search?q=Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('class="skin-vector skin-vector-2022 mediawiki special-search"'));
    assert.ok(html.includes('href="/wiki/Python"'));
    assert.ok(html.includes("Python 编程语言"));
    assert.ok(html.includes('action="/search"'));
    assert.ok(html.includes('name="q" value="Python"'));
    assert.ok(mock.calls.some((c) => c.url.includes("title=Special:Search") && c.url.includes("search=Python")));
  });
});

test("搜索上游不可用时回退到内置搜索页", async () => {
  const mock = makeFetch([
    { match: (u) => u.includes("Special:Search"), respond: () => ({ status: 500, body: "down" }) },
    {
      match: (u) => u.startsWith("https://zh.wikipedia.org/w/api.php?action=query&list=search"),
      respond: () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: { search: [{ title: "Python", snippet: "Python 编程语言", timestamp: "2027-01-01T00:00:00Z" }] } }),
      }),
    },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/search?q=Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('page-search'));
    assert.ok(html.includes('href="/wiki/Python"'));
  });
});

test("首页：直出维基百科原生首页并把图片重写到 /media", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('class="skin-vector skin-vector-2022 mediawiki page-Main_Page"'));
    assert.ok(html.includes("<h1 class=\"firstHeading\">维基百科</h1>"));
    assert.ok(html.includes("今日特色条目"));
    assert.ok(html.includes('href="/wiki/Python"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/320px-Example.jpg?mwv=2"'));
    assert.ok(!html.includes('src="https://upload.wikimedia.org'));
    assert.ok(mock.calls.some((c) => c.url === "https://zh.wikipedia.org/"));
  });
});

test("feed 不可用时首页退化为静态欢迎页", async () => {
  const mock = makeFetch([{ match: () => true, respond: () => ({ status: 500, body: "down" }) }]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("维基百科 · 实时镜像"));
    assert.ok(html.includes("打开随机条目"));
  });
});

test("边缘缓存：二次请求命中缓存，?refresh=1 绕过缓存", async () => {
  installMemoryCache();
  try {
    const mock = makeFetch(standardRoutes());
    await withFetch(mock, async () => {
      const ctx1 = makeCtx();
      const r1 = await handleRequest(new Request(`${ORIGIN}/wiki/Python`), {}, ctx1);
      await ctx1.flush();
      assert.equal(r1.headers.get("x-mirror-cache"), "MISS");
      assert.match(r1.headers.get("cache-control"), /s-maxage=300/);
      await r1.text();

      const r2 = await handleRequest(new Request(`${ORIGIN}/wiki/Python`), {}, makeCtx());
      assert.equal(r2.headers.get("x-mirror-cache"), "HIT");
      await r2.text();
      assert.equal(mock.calls.filter((c) => c.url === `https://zh.${WIKI}Python`).length, 1);

      const ctx3 = makeCtx();
      const r3 = await handleRequest(new Request(`${ORIGIN}/wiki/Python?refresh=1`), {}, ctx3);
      await ctx3.flush();
      assert.equal(r3.headers.get("x-mirror-cache"), "BYPASS");
      await r3.text();
      assert.equal(mock.calls.filter((c) => c.url === `https://zh.${WIKI}Python`).length, 2);
    });
  } finally {
    uninstallCache();
  }
});


const ZH = "https://zh.wikipedia.org";

test("语言变体：?variant=zh-hans 请求上游 /zh-hans/ 页面并在站内链接保留变体", async () => {
  const variantHtml = `<!DOCTYPE html><html class="client-nojs skin-vector-2022" lang="zh-Hans"><head><title>Python - 维基百科</title><link rel="stylesheet" href="/w/load.php?lang=zh&amp;modules=skins.vector.styles&amp;only=styles&amp;skin=vector-2022"></head><body class="skin-vector skin-vector-2022"><header><form id="searchform" action="/w/index.php" method="get"><input type="hidden" name="title" value="Special:Search"><input type="search" name="search" value="Python"></form></header><h1 class="firstHeading">Python</h1><div class="mw-parser-output"><p><a href="/wiki/%E7%BC%96%E7%A8%8B%E8%AF%AD%E8%A8%80">编程语言</a><a href="/zh-hant/Python">繁體</a></p><img src="//upload.wikimedia.org/wikipedia/commons/a.png"></div></body></html>`;
  const routes = [
    {
      match: (u) => u === `${ZH}/zh-hans/Python`,
      respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: variantHtml }),
    },
  ];
  const mock = makeFetch(routes);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Python?variant=zh-hans`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/wiki/%E7%BC%96%E7%A8%8B%E8%AF%AD%E8%A8%80?variant=zh-hans"'));
    assert.ok(html.includes('href="/wiki/Python?variant=zh-hant"'));
    assert.ok(html.includes('name="variant" value="zh-hans"'));
    assert.ok(!html.includes("mirror-variant-switch"));
    assert.ok(html.includes('class="mirror-repo-badge"'));
    assert.ok(html.includes('href="https://github.com/HSHSpaceX/wikipedia-live-mirror"'));
    assert.ok(!html.includes('href="/lang/zh-yue/wiki/Python"'));
    const call = mock.calls.find((c) => c.url === `${ZH}/zh-hans/Python`);
    assert.ok(call, "应向上游请求 /zh-hans/ 变体路径");
    assert.match(call.init.headers["Accept-Language"], /^zh-hans/);
    assert.ok(call.init.headers.Referer === `${ZH}/`);
  });
});

test("语言变体路径别名：/zh-hant/Python 直接按繁体渲染", async () => {
  const variantHtml = `<!DOCTYPE html><html lang="zh-Hant"><head><title>Python - 維基百科</title></head><body class="skin-vector"><h1 class="firstHeading">Python</h1><p><a href="./X">連結</a></p></body></html>`;
  const mock = makeFetch([
    { match: (u) => u === `${ZH}/zh-hant/Python`, respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: variantHtml }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/zh-hant/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("/wiki/X?variant=zh-hant"));
    assert.ok(!html.includes("mirror-variant-switch"));
    assert.ok(html.includes('class="mirror-repo-badge"'));
    assert.ok(!html.includes('href="/lang/zh-yue/wiki/Python"'));
  });
});

test("语言变体：粤语页面保留站内链接并显示 GitHub 仓库徽标", async () => {
  const yueHtml = `<!DOCTYPE html><html lang="zh-yue"><head><title>Python - 維基百科</title></head><body class="skin-vector"><h1 class="firstHeading">Python</h1><p><a href="/wiki/Y">Y</a></p></body></html>`;
  const mock = makeFetch([
    { match: (u) => u === `https://zh-yue.wikipedia.org` + "/wiki/Python", respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: yueHtml }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/lang/zh-yue/wiki/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(!html.includes("mirror-variant-switch"));
    assert.ok(html.includes('class="mirror-repo-badge"'));
    assert.ok(html.includes('href="https://github.com/HSHSpaceX/wikipedia-live-mirror"'));
    assert.ok(html.includes('href="/lang/zh-yue/wiki/Y"'));
  });
});

test("手机版视图：?view=mobile 写入 cookie 并 302 回去；携带 cookie 时上游请求带 mf_useformat", async () => {
  const nativeHtml = `<!DOCTYPE html><html class="client-nojs skin-minerva" lang="zh"><head><title>Python - 维基百科</title><link rel="stylesheet" href="/w/load.php?lang=zh&amp;modules=skins.minerva.styles&amp;only=styles&amp;skin=minerva"></head><body class="skin-minerva"><h1 class="firstHeading">Python</h1><p><a href="/wiki/Y">Y</a></p><a href="//zh.m.wikipedia.org/w/index.php?title=Python&amp;mobileaction=toggle_view_desktop">桌面版视图</a></body></html>`;
  const mock = makeFetch([
    { match: (u) => u === `${ZH}` + "/wiki/Python", respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: nativeHtml }) },
  ]);
  await withFetch(mock, async () => {
    const r1 = await handleRequest(new Request(`${ORIGIN}/wiki/Python?view=mobile`), {}, makeCtx());
    assert.equal(r1.status, 302);
    assert.equal(r1.headers.get("location"), "/wiki/Python");
    assert.match(r1.headers.get("set-cookie"), /mirror_view=mobile/);

    const r2 = await handleRequest(new Request(`${ORIGIN}/wiki/Python`, { headers: { cookie: "mirror_view=mobile" } }), {}, makeCtx());
    assert.equal(r2.status, 200);
    const html = await r2.text();
    assert.ok(html.includes('class="skin-minerva"'));
    assert.ok(html.includes('href="/wiki/Python?view=desktop"'));
    const call = mock.calls.find((c) => c.url === `${ZH}` + "/wiki/Python");
    assert.match(call.init.headers.Cookie, /mf_useformat=true/);

    const r3 = await handleRequest(new Request(`${ORIGIN}/wiki/Python?view=desktop`), {}, makeCtx());
    assert.equal(r3.status, 302);
    assert.match(r3.headers.get("set-cookie"), /mirror_view=desktop/);
    assert.equal(r3.headers.get("location"), "/wiki/Python");
  });
});

test("原生页面里的手机版切换链接（m.wikipedia.org + mobileaction）改写到镜像", async () => {
  const html = `<!DOCTYPE html><html><head><title>T</title></head><body class="skin-vector"><p><a href="//zh.m.wikipedia.org/w/index.php?title=Python&amp;mobileaction=toggle_view_mobile" class="noprint stopMobileRedirectToggle">移动版视图</a></p></body></html>`;
  const mock = makeFetch([
    { match: (u) => u === `${ZH}` + "/wiki/T", respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: html }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/T`), {}, makeCtx());
    const out = await res.text();
    assert.ok(out.includes('href="/wiki/Python?view=mobile"'));
  });
});

test("搜索页保留中文变体", async () => {
  const searchHtml = `<!DOCTYPE html><html lang="zh-Hans"><head><title>搜索结果</title></head><body class="skin-vector"><form id="searchform" action="/w/index.php" method="get"><input type="hidden" name="title" value="Special:Search"><input type="search" name="search" value="Python"></form><ul class="mw-search-results"><li><a href="/wiki/Python">Python</a></li></ul></body></html>`;
  const mock = makeFetch([
    { match: (u) => u.startsWith(`${ZH}/w/index.php?title=Special:Search`), respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: searchHtml }) },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/search?q=Python&variant=zh-hans`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/wiki/Python?variant=zh-hans"'));
    assert.ok(html.includes('name="variant" value="zh-hans"'));
    assert.ok(html.includes('name="q" value="Python"'));
    const call = mock.calls.find((c) => c.url.includes("Special:Search"));
    assert.ok(call.url.includes("variant=zh-hans"));
  });
});

test("未知路径返回极简 404 页", async () => {
  const res = await handleRequest(new Request(`${ORIGIN}/not/a/page`), {}, makeCtx());
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.ok(html.includes("<h1>404</h1>"));
  assert.ok(html.includes("/assets/wikipedia-icon.svg"));
  assert.ok(html.includes("https://zh.wikipedia.org" + "/"));
});
