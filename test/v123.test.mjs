import test from "node:test";
import assert from "node:assert/strict";
import { mapUrl } from "../src/urls.js";

const ctx = { lang: "zh", host: "zh.wikipedia.org", defaultLang: "zh" };

test("v1.2.3：页面中的 thumb.wikimedia.org 缩略图改写为镜像媒体代理地址", () => {
  const src =
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e4/Map.png/250px-Map.png?utm_source=zh.wikipedia.org&utm_campaign=parser&utm_content=thumbnail";
  const mapped = mapUrl(src, ctx);
  assert.equal(
    mapped,
    "/media/upload.wikimedia.org/wikipedia/commons/thumb/e/e4/Map.png/250px-Map.png?utm_source=zh.wikipedia.org&utm_campaign=parser&utm_content=thumbnail&mwv=2",
  );
  assert.ok(!mapped.includes("thumb.wikimedia.org"), "不应再把缩略图直连到 thumb.wikimedia.org");
});
