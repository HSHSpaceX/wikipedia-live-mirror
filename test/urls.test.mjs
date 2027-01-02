import test from "node:test";

const WIKI = "wikipedia.org" + "/wiki/";
import assert from "node:assert/strict";
import { mapUrl, rewriteSrcset, decodeEntities, escapeHtml, stripTags } from "../src/urls.js";

const zhCtx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };
const enCtx = { lang: "en", host: "en.wikipedia.org", defaultLang: "zh" };

test("站内相对链接映射到 /wiki", () => {
  assert.equal(mapUrl("./吉多·范罗苏姆", zhCtx), "/wiki/吉多·范罗苏姆");
  assert.equal(mapUrl("./Python#cite_note-1", zhCtx), "/wiki/Python#cite_note-1");
  assert.equal(mapUrl("./File:Example.jpg", zhCtx), "/wiki/File:Example.jpg");
});

test("非默认语言加 /lang 前缀", () => {
  assert.equal(mapUrl("./Foo", enCtx), "/lang/en/wiki/Foo");
  assert.equal(mapUrl("/wiki/Foo", enCtx), "/lang/en/wiki/Foo");
  assert.equal(mapUrl("/w/load.php?modules=a", enCtx), "/lang/en/w/load.php?modules=a");
  assert.equal(mapUrl(`//en.${WIKI}Foo`, enCtx), "/lang/en/wiki/Foo");
});

test("媒体 URL 映射到 /media 代理", () => {
  const thumb = "//upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg";
  assert.equal(mapUrl(thumb, zhCtx), "/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg?mwv=2");
  assert.equal(
    mapUrl("https://upload.wikimedia.org/wikipedia/commons/a/b.svg?download=1", zhCtx),
    "/media/upload.wikimedia.org/wikipedia/commons/a/b.svg?download=1&mwv=2",
  );
  assert.equal(mapUrl("//maps.wikimedia.org/img/osm.png", zhCtx), "/media/maps.wikimedia.org/img/osm.png?mwv=2");
  assert.equal(
    mapUrl("https://wikimedia.org/api/rest_v1/media/math/render/svg/abc123", zhCtx),
    "/media/wikimedia.org/api/rest_v1/media/math/render/svg/abc123?mwv=2",
  );
});

test("当前站点与跨语言/姐妹项目链接", () => {
  assert.equal(mapUrl(`//zh.${WIKI}Python`, zhCtx), "/wiki/Python");
  assert.equal(mapUrl(`https://zh.${WIKI}Python`, zhCtx), "/wiki/Python");
  assert.equal(mapUrl("https://zh.wikipedia.org/w/index.php?title=Python&action=edit", zhCtx), "https://zh.wikipedia.org/w/index.php?title=Python&action=edit");
  assert.equal(mapUrl(`//en.${WIKI}China`, zhCtx), "/lang/en/wiki/China");
  assert.equal(mapUrl("https://commons.wikimedia.org/wiki/File:Example.jpg", zhCtx), "/lang/commons/wiki/File:Example.jpg");
});

test("原生页面根相对路径：/w/index.php 与 /static/ 资源", () => {
  assert.equal(mapUrl("/w/index.php?title=Python&action=history", zhCtx), "https://zh.wikipedia.org/w/index.php?title=Python&action=history");
  assert.equal(mapUrl("/w/index.php?title=Python&action=edit", enCtx), "https://en.wikipedia.org/w/index.php?title=Python&action=edit");
  assert.equal(mapUrl("/static/images/icons/wikipedia.png", zhCtx), "/w/static/images/icons/wikipedia.png");
  assert.equal(mapUrl("/static/images/icons/wikipedia.png", enCtx), "/lang/en/w/static/images/icons/wikipedia.png");
  assert.equal(mapUrl("/resources/assets/a.svg", zhCtx), "/w/resources/assets/a.svg");
});

test("锚点、特殊协议与外部链接保持不变", () => {
  assert.equal(mapUrl("#cite_note-1", zhCtx), "#cite_note-1");
  assert.equal(mapUrl("mailto:someone@example.com", zhCtx), "mailto:someone@example.com");
  assert.equal(mapUrl("javascript:alert(1)", zhCtx), "javascript:alert(1)");
  assert.equal(mapUrl("data:image/png;base64,AAAA", zhCtx), "data:image/png;base64,AAAA");
  assert.equal(mapUrl("https://www.python.org/", zhCtx), "https://www.python.org/");
  assert.equal(mapUrl("", zhCtx), "");
});

test("HTML 实体在映射前被解码并保留查询参数", () => {
  assert.equal(
    mapUrl("//upload.wikimedia.org/a.png?x=1&amp;y=2", zhCtx),
    "/media/upload.wikimedia.org/a.png?x=1&y=2&mwv=2",
  );
});

test("新版缩略图域名 thumb.wikimedia.org 统一代理到 /media/upload.wikimedia.org", () => {
  assert.equal(
    mapUrl(
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e4/Map.png/250px-Map.png?utm_source=zh.wikipedia.org&utm_campaign=parser&utm_content=thumbnail",
      zhCtx,
    ),
    "/media/upload.wikimedia.org/wikipedia/commons/thumb/e/e4/Map.png/250px-Map.png?utm_source=zh.wikipedia.org&utm_campaign=parser&utm_content=thumbnail&mwv=2",
  );
});

test("srcset 重写：多候选 + 文件名带逗号不误切", () => {
  const srcset =
    "//upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/330px-Example.jpg 1.5x, //upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/440px-Example.jpg 2x";
  assert.equal(
    rewriteSrcset(srcset, zhCtx),
    "/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/330px-Example.jpg?mwv=2 1.5x, /media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/440px-Example.jpg?mwv=2 2x",
  );

  const comma =
    "//upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Foo,_bar.jpg/220px-Foo,_bar.jpg 1.5x, //upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Foo,_bar.jpg/330px-Foo,_bar.jpg 2x";
  const out = rewriteSrcset(comma, zhCtx);
  assert.equal(out.split(", ").length, 2);
  assert.ok(out.startsWith("/media/upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Foo,_bar.jpg/220px-Foo,_bar.jpg?mwv=2 1.5x"));
  assert.ok(out.endsWith("/media/upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Foo,_bar.jpg/330px-Foo,_bar.jpg?mwv=2 2x"));
});

test("实体编解码与去标签", () => {
  assert.equal(decodeEntities("a &amp; b &#x4e2d;"), "a & b 中");
  assert.equal(escapeHtml(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  assert.equal(stripTags("<span class=\"searchmatch\">Python</span> &amp; 编程"), "Python & 编程");
});

test("手机版域名与视图切换链接", () => {
  assert.equal(
    mapUrl("//zh.m.wikipedia.org/w/index.php?title=Python&mobileaction=toggle_view_mobile", zhCtx),
    "/wiki/Python?view=mobile",
  );
  assert.equal(
    mapUrl("//zh.m.wikipedia.org/w/index.php?title=Python&mobileaction=toggle_view_desktop", zhCtx),
    "/wiki/Python?view=desktop",
  );
  assert.equal(mapUrl(`https://en.m.${WIKI}Foo`, enCtx), "/lang/en/wiki/Foo?view=mobile");
  // 手机上切换桌面版链接（mobileaction 在 m 域名上）
  assert.equal(
    mapUrl("//zh.m.wikipedia.org/w/index.php?title=Red&mobileaction=toggle_view_desktop", zhCtx),
    "/wiki/Red?view=desktop",
  );
});

test("中文语言变体路径与变体传播", () => {
  assert.equal(mapUrl("/zh-hans/Python", zhCtx), "/wiki/Python?variant=zh-hans");
  assert.equal(mapUrl("/zh-hant/%E4%B8%AD%E5%9B%BD", zhCtx), "/wiki/%E4%B8%AD%E5%9B%BD?variant=zh-hant");
  assert.equal(mapUrl("//zh.wikipedia.org/zh-cn/Python", zhCtx), "/wiki/Python?variant=zh-cn");
  assert.equal(mapUrl("/zh-hans/", zhCtx), "/?variant=zh-hans");
  // 当前已处于变体时，站内链接自动带上 variant
  const hans = { ...zhCtx, variant: "zh-hans" };
  assert.equal(mapUrl("/wiki/Python", hans), "/wiki/Python?variant=zh-hans");
  assert.equal(mapUrl("./Python#x", hans), "/wiki/Python?variant=zh-hans#x");
  assert.equal(mapUrl("/w/load.php?modules=a", hans), "/w/load.php?modules=a");
});

test("粤语等姊妹项目与基础基金会站点映射到 /lang", () => {
  assert.equal(mapUrl(`https://zh-yue.${WIKI}Python`, zhCtx), "/lang/zh-yue/wiki/Python");
  assert.equal(mapUrl("https://wikimediafoundation.org/wiki/Home", zhCtx), "/lang/wikimediafoundation/wiki/Home");
  assert.equal(mapUrl("https://www.wikifunctions.org/wiki/Wikifunctions:Main_Page", zhCtx), "/lang/wikifunctions/wiki/Wikifunctions:Main_Page");
});
