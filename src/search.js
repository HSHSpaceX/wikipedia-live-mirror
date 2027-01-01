/**
 * 搜索：代理 MediaWiki 的 list=search API，返回精简后的结果列表。
 */
import { hostForLang } from "./config.js";
import { upstreamHeaders, timedFetch } from "./upstream.js";
import { stripTags } from "./urls.js";

export async function fetchSearchResults({ lang, query, env = {}, fetchImpl = fetch, limit = 20 }) {
  const host = hostForLang(lang);
  const timeout = Number(env.UPSTREAM_TIMEOUT_MS) || 9000;
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: query,
    srlimit: String(limit),
    srprop: "snippet|timestamp",
    format: "json",
    formatversion: "2",
    utf8: "1",
  });
  const res = await timedFetch(
    `https://${host}/w/api.php?${params.toString()}`,
    { headers: upstreamHeaders(env, { Accept: "application/json" }) },
    timeout,
    fetchImpl,
  );
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.query?.search) ? data.query.search : [];
  return list.map((item) => ({
    title: String(item.title || ""),
    snippet: stripTags(item.snippet || ""),
    timestamp: item.timestamp || "",
    size: Number(item.size) || 0,
  }));
}
