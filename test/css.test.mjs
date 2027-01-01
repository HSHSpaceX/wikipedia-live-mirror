import test from "node:test";
import assert from "node:assert/strict";
import { rewriteCss } from "../src/css.js";

const zhCtx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };
const enCtx = { lang: "en", host: "en.wikipedia.org", defaultLang: "zh" };

test("CSS url() 指向的上传媒体改写到 /media", () => {
  assert.equal(
    rewriteCss(".a{background:url(//upload.wikimedia.org/wikipedia/commons/a.png)}", zhCtx),
    '.a{background:url("/media/upload.wikimedia.org/wikipedia/commons/a.png?mwv=2")}',
  );
  assert.equal(
    rewriteCss(".a{background:url('https://upload.wikimedia.org/x/y.png')}", zhCtx),
    '.a{background:url("/media/upload.wikimedia.org/x/y.png?mwv=2")}',
  );
});

test("根相对路径按语言补前缀，/media 不重复加前缀", () => {
  // 默认语言下 /w 路径本来就是镜像自己的路由，保持原样
  assert.equal(rewriteCss(".a{background:url(/w/resources/x.svg)}", zhCtx), ".a{background:url(/w/resources/x.svg)}");
  assert.equal(rewriteCss(".a{background:url(/w/resources/x.svg)}", enCtx), '.a{background:url("/lang/en/w/resources/x.svg")}');
  // 已经是 /media 路由的不再重复改写
  assert.equal(rewriteCss(".a{background:url(/media/upload.wikimedia.org/x.png)}", enCtx), ".a{background:url(/media/upload.wikimedia.org/x.png)}");
});

test("data URI 与相对路径保持不变", () => {
  const data = ".a{background:url(data:image/svg+xml;base64,AAAA)}";
  assert.equal(rewriteCss(data, zhCtx), data);
  const rel = ".a{background:url(images/foo.png)}";
  assert.equal(rewriteCss(rel, zhCtx), rel);
});

test("@import 重写", () => {
  assert.equal(
    rewriteCss('@import "//zh.wikipedia.org/w/load.php?modules=a&only=styles";', zhCtx),
    '@import "/w/load.php?modules=a&only=styles";',
  );
  assert.equal(
    rewriteCss("@import '//en.wikipedia.org/w/load.php?modules=a';", enCtx),
    '@import "/lang/en/w/load.php?modules=a";',
  );
  // 明确指向默认语言（zh）站点的资源：走默认语言路径
  assert.equal(
    rewriteCss("@import '//zh.wikipedia.org/w/load.php?modules=a';", enCtx),
    '@import "/w/load.php?modules=a";',
  );
});

test("/static/ 与 /skins/ 资源统一走 /w/ 代理", () => {
  assert.equal(rewriteCss(".a{background:url(/static/images/a.png)}", zhCtx), '.a{background:url("/w/static/images/a.png")}');
  assert.equal(rewriteCss(".a{background:url(/skins/Vector/a.svg)}", enCtx), '.a{background:url("/lang/en/w/skins/Vector/a.svg")}');
});

test("字体等 /w/ 资源走镜像路径", () => {
  assert.equal(
    rewriteCss("@font-face{src:url(//zh.wikipedia.org/w/resources/fonts/a.woff2)}", zhCtx),
    '@font-face{src:url("/w/resources/fonts/a.woff2")}',
  );
});
