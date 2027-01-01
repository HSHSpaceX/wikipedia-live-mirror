import test from "node:test";
import assert from "node:assert/strict";
import { parseUpstreamHtml, rewriteHtmlFragment, cleanTitle } from "../src/html.js";
import { fixture } from "./helpers.mjs";

const zhCtx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };
const enCtx = { lang: "en", host: "en.wikipedia.org", defaultLang: "zh" };

test("解析 Parsoid 文档：标题、描述与样式表", () => {
  const doc = parseUpstreamHtml(fixture("parsoid-python.html"));
  assert.equal(doc.title, "Python");
  assert.equal(doc.description, "Python，一种广泛使用的高级编程语言。");
  assert.equal(doc.stylesheets.length, 1);
  assert.ok(doc.stylesheets[0].includes("/w/load.php?lang=zh"));
  assert.ok(doc.body.includes("mw-parser-output") || doc.body.includes("<section"));
  assert.equal(doc.hasDocument, true);
});

test("标题清洗：多语言后缀", () => {
  assert.equal(cleanTitle("Python - 维基百科，自由的百科全书"), "Python");
  assert.equal(cleanTitle("Python - Wikipedia"), "Python");
  assert.equal(cleanTitle("A - B - 维基百科，自由的百科全书"), "A - B");
  assert.equal(cleanTitle("普通标题"), "普通标题");
});

test("重写正文：链接、图片、srcset、音视频、样式全部走镜像路由", () => {
  const doc = parseUpstreamHtml(fixture("parsoid-python.html"));
  const out = rewriteHtmlFragment(doc.body, zhCtx);

  // 安全清理
  assert.ok(!/<script/i.test(out));
  assert.ok(!/onclick/i.test(out));
  assert.ok(!/<base/i.test(out));

  // 链接
  assert.ok(out.includes('href="/wiki/吉多·范罗苏姆"'));
  assert.ok(out.includes('href="/wiki/Python#cite_note-1"'));
  assert.ok(out.includes('href="/wiki/编程语言"'));
  assert.ok(out.includes('href="/wiki/Guido_van_Rossum"'));
  assert.ok(out.includes('href="/lang/en/wiki/Python_(programming_language)"'));
  assert.ok(out.includes('href="/lang/commons/wiki/File:Python_logo.svg"'));
  assert.ok(out.includes('href="https://www.python.org/"'));
  assert.ok(out.includes('class="new"'));

  // 图片与 srcset
  assert.ok(out.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg?mwv=2"'));
  assert.ok(!out.includes("src=\"//upload.wikimedia.org"));
  assert.ok(
    out.includes(
      'srcset="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/330px-Example.jpg?mwv=2 1.5x, /media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/440px-Example.jpg?mwv=2 2x"',
    ),
  );
  assert.ok(out.includes("srcset=\"/media/upload.wikimedia.org/wikipedia/commons/thumb/c/c3/Python-logo-notext.svg/180px-Python-logo-notext.svg.png?mwv=2 1.5x"));
  assert.ok(!/srcset="\/\/upload/.test(out));

  // 内联样式与 <style> 块
  assert.ok(out.includes("url(&quot;/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/100px-Example.jpg?mwv=2&quot;)"));
  assert.ok(out.includes('data-mw-deduplicate="TemplateStyles:r12345"'));
  assert.ok(out.includes('url("/media/upload.wikimedia.org/wikipedia/commons/thumb/f/fa/Flag.png/20px-Flag.png?mwv=2")'));
  assert.ok(out.includes("url(/w/resources/src/mediawiki/images/bg.png)"));

  // 音视频
  assert.ok(out.includes('src="/media/upload.wikimedia.org/wikipedia/commons/transcoded/x/x1/Sample.webm/Sample.webm.480p.vp9.webm?mwv=2"'));
  assert.ok(out.includes('src="/media/upload.wikimedia.org/wikipedia/commons/x/x1/Sample.vtt?mwv=2"'));

  // 数学公式 MathML 原样保留
  assert.ok(out.includes("<math display=\"block\">"));
});

test("非默认语言页面：相对链接与 /w 资源都带 /lang 前缀", () => {
  const doc = parseUpstreamHtml(fixture("parsoid-python.html"));
  const out = rewriteHtmlFragment(doc.body, enCtx);
  assert.ok(out.includes('href="/lang/en/wiki/吉多·范罗苏姆"'));
  assert.ok(out.includes('src="/media/upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/220px-Example.jpg?mwv=2"'));
  assert.ok(out.includes('url(&quot;/lang/en/w/resources/src/mediawiki/images/bg.png&quot;)'));
});
