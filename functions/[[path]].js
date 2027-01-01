/**
 * Cloudflare Pages Functions 入口：捕获所有路径，先经过可选访问密码门禁，再交给 src/app.js 处理。
 */
import { handleRequestWithAuth } from "../src/auth.js";

export const onRequest = async (context) => {
  return handleRequestWithAuth(context.request, context.env || {}, context);
};
