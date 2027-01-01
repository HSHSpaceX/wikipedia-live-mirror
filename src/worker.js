/**
 * Cloudflare Workers 入口（可选）：wrangler deploy --config wrangler.worker.toml
 * Cloudflare Pages 部署时实际使用的是 functions/[[path]].js。
 */
import { handleRequest } from "./app.js";

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
