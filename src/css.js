/**
 * CSS 重写：把样式表里 url(...) 与 @import 指向的维基媒体资源改写到镜像路由。
 * 覆盖 inline <style>（Parsoid 的 TemplateStyles）、style="" 属性、以及 /w/ 代理的 load.php 样式。
 */
import { mapUrl } from "./urls.js";
import { DEFAULT_LANG } from "./config.js";

export function rewriteCss(css, ctx = {}) {
  if (!css) return css;
  const defaultLang = ctx.defaultLang || DEFAULT_LANG;
  const base = ctx.lang && ctx.lang !== defaultLang ? `/lang/${ctx.lang}` : "";

  let out = String(css).replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*?))\s*\)/gi,
    (whole, dq, sq, bare) => {
      const raw = (dq ?? sq ?? bare ?? "").trim();
      const mapped = mapCssUrl(raw, ctx, base);
      if (mapped === raw) return whole;
      return `url("${mapped.replace(/"/g, "%22")}")`;
    },
  );

  out = out.replace(/@import\s+(?:"([^"]+)"|'([^']+)')/gi, (whole, dq, sq) => {
    const raw = (dq ?? sq ?? "").trim();
    const mapped = mapCssUrl(raw, ctx, base);
    return mapped === raw ? whole : `@import "${mapped}"`;
  });

  return out;
}

function mapCssUrl(raw, ctx, base) {
  if (!raw) return raw;
  if (/^(data:|blob:|about:|#)/i.test(raw)) return raw;

  if (raw.startsWith("//") || /^https?:\/\//i.test(raw)) {
    const mapped = mapUrl(raw, ctx);
    // mapUrl 对未知外部站点会补全为 https://…，这种也算重写
    return mapped;
  }
  if (raw.startsWith("/")) {
    if (raw.startsWith("/media/")) return raw;
    // 上游 /static/、/resources/、/skins/、/extensions/ 统一走镜像的 /w/ 代理
    if (
      raw.startsWith("/static/") ||
      raw.startsWith("/resources/") ||
      raw.startsWith("/skins/") ||
      raw.startsWith("/extensions/")
    ) {
      return `${base}/w/${raw.slice(1)}`;
    }
    return base + raw;
  }
  // 相对路径（如 images/xxx.png）：保持原样，浏览器会相对当前样式表地址解析，
  // 而样式表本身已经在镜像的 /w/ 路径下。
  return raw;
}
