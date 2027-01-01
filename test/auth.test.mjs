import test from "node:test";
import assert from "node:assert/strict";
import { handleRequestWithAuth } from "../src/auth.js";
import { makeFetch, makeCtx, withFetch } from "./helpers.mjs";

const ORIGIN = "https://mirror.example.com";
const ENV = { MIRROR_PASSWORD: "secret-pass" };

test("未设置 MIRROR_PASSWORD 时保持公开", async () => {
  const mock = makeFetch([{ match: () => true, respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html><body>ok</body></html>" }) }]);
  await withFetch(mock, async () => {
    const res = await handleRequestWithAuth(new Request(`${ORIGIN}/`), {}, makeCtx());
    assert.equal(res.status, 200);
  });
});

test("设置密码后未登录显示登录页，登录成功写入 Cookie 并可访问", async () => {
  const mock = makeFetch([{ match: () => true, respond: () => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: "<html><body>ok</body></html>" }) }]);
  await withFetch(mock, async () => {
    const r1 = await handleRequestWithAuth(new Request(`${ORIGIN}/wiki/Python`), ENV, makeCtx());
    assert.equal(r1.status, 200);
    assert.match(await r1.text(), /需要访问密码/);

    const form = new URLSearchParams({ password: "wrong", next: "/wiki/Python" });
    const bad = await handleRequestWithAuth(new Request(`${ORIGIN}/__auth`, { method: "POST", body: form }), ENV, makeCtx());
    assert.equal(bad.status, 401);

    const goodForm = new URLSearchParams({ password: "secret-pass", next: "/wiki/Python" });
    const good = await handleRequestWithAuth(new Request(`${ORIGIN}/__auth`, { method: "POST", body: goodForm }), ENV, makeCtx());
    assert.equal(good.status, 303);
    assert.equal(good.headers.get("location"), "/wiki/Python");
    const cookie = good.headers.get("set-cookie");
    assert.match(cookie, /mirror_auth=v1\./);
    const value = cookie.split(";")[0];

    const ok = await handleRequestWithAuth(new Request(`${ORIGIN}/wiki/Python`, { headers: { cookie: value } }), ENV, makeCtx());
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /ok<\/body>/);
  });
});

test("未登录访问媒体代理返回 401", async () => {
  const res = await handleRequestWithAuth(new Request(`${ORIGIN}/media/upload.wikimedia.org/a.png`), ENV, makeCtx());
  assert.equal(res.status, 401);
});

test("登录跳转只允许站内路径", async () => {
  const mock = makeFetch([{ match: () => true, respond: () => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html><body>ok</body></html>" }) }]);
  await withFetch(mock, async () => {
    const form = new URLSearchParams({ password: "secret-pass", next: "https://evil.example/" });
    const res = await handleRequestWithAuth(new Request(`${ORIGIN}/__auth`, { method: "POST", body: form }), ENV, makeCtx());
    assert.equal(res.headers.get("location"), "/");
  });
});
