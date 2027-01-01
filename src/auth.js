/**
 * 可选的全站访问密码门禁：
 *   - 在 Cloudflare Pages / Workers 环境变量中设置 MIRROR_PASSWORD 后生效；不设置则完全公开。
 *   - 验证通过写入 HMAC 签名的 HttpOnly Cookie（默认 30 天），密码本身不落盘。
 *   - /healthz、/robots.txt 保持公开，方便监控与搜索引擎。
 */
import { handleRequest } from "./app.js";

const COOKIE_NAME = "mirror_auth";
const SESSION_SECONDS = 30 * 86400;
const encoder = new TextEncoder();

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function makeToken(password) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `v1.${exp}`;
  return `${payload}.${await hmacHex(password, payload)}`;
}

async function verifyToken(token, password) {
  if (!token) return false;
  const idx = token.lastIndexOf(".");
  if (idx === -1) return false;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const m = /^v1\.(\d+)$/.exec(payload);
  if (!m) return false;
  if (Number(m[1]) < Math.floor(Date.now() / 1000)) return false;
  const expected = await hmacHex(password, payload);
  return timingSafeEqual(sig, expected);
}

function getCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function safeNext(next) {
  const n = String(next || "/");
  if (!n.startsWith("/") || n.startsWith("//") || n.includes("\\")) return "/";
  return n;
}

function loginPage({ error = "", next = "/" } = {}) {
  const err = error ? `<p class="err">${escapeHtml(error)}</p>` : "";
  return `<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>需要访问密码 - 维基百科镜像</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8f9fa;color:#202122;font:14px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:min(92vw,380px);background:#fff;border:1px solid #a2a9b1;border-radius:8px;padding:28px 24px;box-shadow:0 2px 8px rgba(0,0,0,.06)}
.logo{display:flex;align-items:center;gap:10px;margin-bottom:16px}.logo span{font-size:20px;font-weight:600}
h1{font-size:18px;margin:0 0 6px}p{margin:0 0 16px;color:#54595d}
input[type=password]{width:100%;padding:10px 12px;border:1px solid #a2a9b1;border-radius:4px;font-size:15px;margin-bottom:12px}
button{width:100%;padding:10px;border:0;border-radius:4px;background:#3366cc;color:#fff;font-size:15px;cursor:pointer}
button:hover{background:#2a4b8d}.err{color:#d33;margin:0 0 12px}
</style></head>
<body><div class="card">
<div class="logo"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 24 24' fill='none' stroke='%2354595d' stroke-width='1.8'%3E%3Crect x='4' y='10' width='16' height='11' rx='2'/%3E%3Cpath d='M8 10V7a4 4 0 0 1 8 0v3'/%3E%3C/svg%3E" alt=""><span>维基百科镜像</span></div>
<h1>需要访问密码</h1><p>请输入访问密码后继续浏览。</p>${err}
<form method="post" action="/__auth"><input type="hidden" name="next" value="${escapeHtml(safeNext(next))}">
<input type="password" name="password" placeholder="访问密码" autofocus required><button type="submit">进入</button></form>
</div></body></html>`;
}

function loginResponse(next, error = "", status = 200) {
  return new Response(loginPage({ error, next }), {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    },
  });
}

/**
 * 带访问密码门禁的统一入口。
 */
export async function handleRequestWithAuth(request, env = {}, ctx = {}) {
  const password = String(env.MIRROR_PASSWORD || "");
  if (!password) return handleRequest(request, env, ctx);

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // 公开端点：健康检查与 robots
  if (path === "/healthz" || path === "/robots.txt") {
    return handleRequest(request, env, ctx);
  }

  if (path === "/__auth") {
    if (method === "POST") {
      let form;
      try {
        form = await request.formData();
      } catch {
        return loginResponse("/", "请求格式错误", 400);
      }
      const input = String(form.get("password") || "");
      const next = safeNext(form.get("next") || "/");
      if (timingSafeEqual(input, password)) {
        const token = await makeToken(password);
        return new Response(null, {
          status: 303,
          headers: {
            location: next,
            "set-cookie": `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`,
            "cache-control": "no-store",
          },
        });
      }
      return loginResponse(next, "密码不正确，请重试。", 401);
    }
    if (method === "GET" || method === "HEAD") {
      const next = safeNext(url.searchParams.get("next") || "/");
      if (await verifyToken(getCookie(request, COOKIE_NAME), password)) {
        return new Response(null, { status: 302, headers: { location: next, "cache-control": "no-store" } });
      }
      const res = loginResponse(next);
      return method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
    }
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD, POST", "content-type": "text/plain; charset=utf-8" } });
  }

  if (path === "/__logout") {
    return new Response(null, {
      status: 303,
      headers: {
        location: "/__auth",
        "set-cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        "cache-control": "no-store",
      },
    });
  }

  if (await verifyToken(getCookie(request, COOKIE_NAME), password)) {
    return handleRequest(request, env, ctx);
  }

  // 未登录：页面请求给登录页；媒体/资源请求给 401
  if (path.startsWith("/media/") || path.startsWith("/w/") || path.startsWith("/assets/")) {
    return new Response("Authentication required", { status: 401, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return loginResponse(url.pathname + url.search);
}
