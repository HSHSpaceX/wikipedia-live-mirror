import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { makeFetch, makeCtx, withFetch } from "./helpers.mjs";

const ORIGIN = "https://mirror.example.com";

test("v1.2.3 媒体代理：thumb.wikimedia.org 别名回源到 upload.wikimedia.org", async () => {
  const mock = makeFetch([
    {
      match: (u) => u === "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/250px-Example.jpg?utm_source=zh.wikipedia.org",
      respond: () => ({ status: 200, headers: { "content-type": "image/jpeg", "content-length": "4" }, body: "JPEG" }),
    },
  ]);
  await withFetch(mock, async () => {
    const res = await handleRequest(
      new Request(`${ORIGIN}/media/thumb.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/250px-Example.jpg?utm_source=zh.wikipedia.org&mwv=2`),
      {},
      makeCtx(),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    const call = mock.calls.find((c) => c.url === "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/250px-Example.jpg?utm_source=zh.wikipedia.org");
    assert.ok(call, "thumb 主机应回源到 upload.wikimedia.org 并剥离 mwv");
  });
});
