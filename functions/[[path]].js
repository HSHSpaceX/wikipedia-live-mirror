/**
 * Cloudflare Pages Functions 入口：捕获所有路径，交给 src/app.js 处理。
 */
import { handleRequest } from "../src/app.js";

export const onRequest = async (context) => {
  return handleRequest(context.request, context.env || {}, context);
};
