import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { VERSION } from "../src/config.js";
import { fixture, makeFetch, installMemoryCache, uninstallCache, makeCtx, withFetch } from "./helpers.mjs";

const ORIGIN = "https://mirror.example.com";
const PARSOID = fixture("parsoid-python.html");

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
      match: (u) => u.startsWith("https://zh.wikipedia.org/wiki/Special:Random"),
      respond: () => ({ status: 302, headers: { location: "https://zh.wikipedia.org/wiki/Python" } }),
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

test("/wiki/Python 渲染条目页：正文链接与图片全部走镜像路由", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.match(res.headers.get("content-security-policy") || "", /script-src 'none'/);
    const html = await res.text();

    assert.ok(html.includes('<h1 class="firstHeading">Python</h1>'));
    assert.ok(html.includes('href="/wiki/吉多·范罗苏姆"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg"'));
    assert.ok(html.includes('srcset="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/330px-Example.jpg 1.5x'));
    assert.ok(html.includes('href="/assets/mirror.css'));
    assert.ok(html.includes('action="/search"'));
    assert.ok(!html.includes("<script"));
    assert.ok(!html.includes("//upload.wikimedia.org"));

    // 校验请求了正确的上游端点，并带上了合规的 User-Agent
    const call = mock.calls.find((c) => c.url.includes("/api/rest_v1/page/html/Python"));
    assert.ok(call);
    assert.match(call.init.headers["User-Agent"], /WikipediaLiveMirror/);
  });
});

test("不存在的条目返回 404 友好页", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/wiki/Missing`), {}, makeCtx());
    assert.equal(res.status, 404);
    const html = await res.text();
    assert.ok(html.includes("条目不存在"));
    assert.ok(!html.includes("mirror-article"));
  });
});

test("REST 端点失败时自动回退到 /w/rest.php 与 action=parse", async () => {
  const nativeHtml = "<!DOCTYPE html><html><head><title>Fallback - 维基百科，自由的百科全书</title></head><body><section><p>来自原生 Parsoid，<a href=\"./目标\">链接</a></p></section></body></html>";

  const routesA = [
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
    assert.ok(html.includes('src="/media/upload.wikimedia.org/a/b.png"'));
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

test("其他特殊页面给出说明页", async () => {
  const res = await handleRequest(new Request(`${ORIGIN}/wiki/Special:RecentChanges`), {}, makeCtx());
  assert.equal(res.status, 404);
  assert.ok((await res.text()).includes("暂不支持特殊页面"));
});

test("其他语言：/lang/en/wiki/Python 使用 en.wikipedia.org 并保留 /lang/en 前缀", async () => {
  const enHtml = "<!DOCTYPE html><html><head><title>Python - Wikipedia</title></head><body><section><p><a href=\"./Guido_van_Rossum\">Guido</a></p><img src=\"//upload.wikimedia.org/wikipedia/commons/a.png\"></section></body></html>";
  const routes = [
    {
      match: (u) => u.startsWith("https://en.wikipedia.org/api/rest_v1/page/html/Python"),
      respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: enHtml }),
    },
  ];
  const mock = makeFetch(routes);
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/lang/en/wiki/Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/lang/en/wiki/Guido_van_Rossum"'));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/a.png"'));
    assert.ok(html.includes('action="/lang/en/search"'));
    assert.ok(html.includes('<html lang="en"'));
    assert.ok(mock.calls.some((c) => c.url.startsWith("https://en.wikipedia.org/api/rest_v1/page/html/Python")));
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
    assert.ok(css.includes('url("/media/upload.wikimedia.org/wikipedia/commons/a.png")'));
    assert.ok(mock.calls.some((c) => c.url.startsWith("https://zh.wikipedia.org/w/load.php?lang=zh&modules=a")));

    const denied = await handleRequest(new Request(`${ORIGIN}/w/api.php?action=query`), {}, makeCtx());
    assert.equal(denied.status, 404);
  });
});

test("搜索页：渲染结果并链接到镜像条目", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/search?q=Python`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/wiki/Python"'));
    assert.ok(html.includes("Python 编程语言"));
    assert.ok(mock.calls.some((c) => c.url.includes("srsearch=Python")));
  });
});

test("首页：聚合 feed 并把缩略图重写到 /media", async () => {
  const mock = makeFetch(standardRoutes());
  await withFetch(mock, async () => {
    const res = await handleRequest(new Request(`${ORIGIN}/`), {}, makeCtx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("今日特色条目"));
    assert.ok(html.includes("每日图片"));
    assert.ok(html.includes("今日热门条目"));
    assert.ok(html.includes("历史上的今天"));
    assert.ok(html.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/320px-Example.jpg"'));
    assert.ok(!html.includes('src="https://upload.wikimedia.org'));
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
      assert.equal(mock.calls.filter((c) => c.url.includes("/page/html/Python")).length, 1);

      const ctx3 = makeCtx();
      const r3 = await handleRequest(new Request(`${ORIGIN}/wiki/Python?refresh=1`), {}, ctx3);
      await ctx3.flush();
      assert.equal(r3.headers.get("x-mirror-cache"), "BYPASS");
      await r3.text();
      assert.equal(mock.calls.filter((c) => c.url.includes("/page/html/Python")).length, 2);
    });
  } finally {
    uninstallCache();
  }
});
