/**
 * 首页：拉取维基百科「今日特色内容」feed（特色条目 / 每日图片 / 最受关注 / 历史上的今天），
 * 并把缩略图地址重写到 /media 代理上。feed 不可用时退化为静态欢迎页。
 */
import { mapUrl, escapeHtml, stripTags } from "./urls.js";
import { hostForLang, DEFAULT_LANG } from "./config.js";
import { upstreamHeaders, timedFetch } from "./upstream.js";
import { langBase, renderShell } from "./ui.js";

function utcDateParts(date) {
  return {
    y: date.getUTCFullYear(),
    m: String(date.getUTCMonth() + 1).padStart(2, "0"),
    d: String(date.getUTCDate()).padStart(2, "0"),
  };
}

/** 获取某天（UTC）的特色内容 feed；当天还没发布（404）就回退到昨天。网络异常直接返回 null */
export async function fetchFeaturedFeed(lang, env = {}, fetchImpl = fetch, now = new Date()) {
  const host = hostForLang(lang);
  const timeout = Number(env.FEED_TIMEOUT_MS) || Math.min(Number(env.UPSTREAM_TIMEOUT_MS) || 6000, 6000);
  for (const offset of [0, 1]) {
    const day = new Date(now.getTime() - offset * 86400000);
    const { y, m, d } = utcDateParts(day);
    try {
      const res = await timedFetch(
        `https://${host}/api/rest_v1/feed/featured/${y}/${m}/${d}`,
        { headers: upstreamHeaders(env, { Accept: "application/json" }) },
        timeout,
        fetchImpl,
      );
      if (res.ok) {
        const feed = await res.json();
        if (feed && typeof feed === "object") return { feed, date: `${y}-${m}-${d}` };
        return null;
      }
      if (res.status !== 404) return null;
      // 404：当天 feed 可能尚未发布，继续尝试昨天
    } catch {
      return null;
    }
  }
  return null;
}

function pageTitle(obj) {
  return stripTags(
    obj?.titles?.normalized || obj?.titles?.display || obj?.displaytitle || obj?.title || obj?.titles?.canonical || "",
  );
}

function pageHref(lang, defaultLang, title) {
  const base = langBase(lang, defaultLang);
  return `${base}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

function mediaSrc(src, ctx) {
  if (!src) return "";
  return mapUrl(src, ctx);
}

function renderCard({ className = "", kicker = "", title = "", inner = "", href = "" }) {
  const heading = href
    ? `<a class="home-card-title" href="${escapeHtml(href)}">${escapeHtml(title)}</a>`
    : `<h2 class="home-card-title">${escapeHtml(title)}</h2>`;
  const head = title
    ? `<div class="home-card-head">${kicker ? `<span class="home-card-kicker">${escapeHtml(kicker)}</span>` : ""}${heading}</div>`
    : "";
  return `<section class="home-card ${className}">${head}${inner}</section>`;
}

function buildFeedSections(feed, { lang, defaultLang, ctx }) {
  const base = langBase(lang, defaultLang);
  const cards = [];

  // 1) 今日特色条目
  const tfa = feed?.tfa;
  const tfaTitle = pageTitle(tfa);
  if (tfaTitle) {
    const thumb = mediaSrc(tfa?.thumbnail?.source || tfa?.originalimage?.source, ctx);
    const extract = stripTags(tfa?.extract || "");
    const img = thumb
      ? `<a class="home-tfa-thumb" href="${escapeHtml(pageHref(lang, defaultLang, tfaTitle))}"><img src="${escapeHtml(thumb)}" alt="${escapeHtml(tfaTitle)}" loading="lazy" decoding="async"></a>`
      : "";
    const inner = `<div class="home-tfa ${thumb ? "has-thumb" : ""}">${img}<div class="home-tfa-text"><p>${escapeHtml(extract)}</p><a class="home-more" href="${escapeHtml(pageHref(lang, defaultLang, tfaTitle))}">阅读条目 →</a></div></div>`;
    cards.push(renderCard({ className: "home-card-tfa", kicker: "今日特色条目", title: tfaTitle, inner, href: pageHref(lang, defaultLang, tfaTitle) }));
  }

  // 2) 每日图片
  const image = feed?.image;
  const imgSrc = mediaSrc(image?.thumbnail?.source || image?.image?.source, ctx);
  if (imgSrc) {
    const caption = stripTags(image?.description?.text || "");
    const title = pageTitle(image) || "每日图片";
    const inner = `<figure class="home-pod"><a href="${escapeHtml(base)}/wiki/${encodeURIComponent((image?.title || title).replace(/ /g, "_"))}"><img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(caption || title)}" loading="lazy" decoding="async"></a>${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""}</figure>`;
    cards.push(renderCard({ className: "home-card-pod", kicker: "每日图片", title: "今日图片", inner }));
  }

  // 3) 最受关注
  const mostreadPages = feed?.mostread?.pages || feed?.mostread?.articles || [];
  if (Array.isArray(mostreadPages) && mostreadPages.length) {
    const items = mostreadPages
      .slice(0, 6)
      .map((p, i) => {
        const title = pageTitle(p);
        if (!title) return "";
        const views = typeof p?.views === "number" ? `<span class="home-views">${p.views.toLocaleString("en-US")} 次浏览</span>` : "";
        return `<li><span class="home-rank">${i + 1}</span><div><a href="${escapeHtml(pageHref(lang, defaultLang, title))}">${escapeHtml(title)}</a>${views}</div></li>`;
      })
      .join("");
    cards.push(renderCard({ className: "home-card-mostread", kicker: "最受关注", title: "今日热门条目", inner: `<ol class="home-mostread">${items}</ol>` }));
  }

  // 4) 历史上的今天
  const events = Array.isArray(feed?.onthisday) ? feed.onthisday.slice(0, 4) : [];
  if (events.length) {
    const items = events
      .map((ev) => {
        const text = stripTags(ev?.text || "");
        const first = Array.isArray(ev?.pages) ? ev.pages[0] : null;
        const t = first ? pageTitle(first) : "";
        const link = t ? ` <a class="home-otd-link" href="${escapeHtml(pageHref(lang, defaultLang, t))}">${escapeHtml(t)} →</a>` : "";
        return `<li><span class="home-otd-year">${escapeHtml(String(ev?.year ?? ""))}</span><span>${escapeHtml(text)}${link}</span></li>`;
      })
      .join("");
    cards.push(renderCard({ className: "home-card-otd", kicker: "历史上的今天", title: "这一天", inner: `<ul class="home-otd">${items}</ul>` }));
  }

  return cards.join("\n");
}

export function renderHomePage({ lang, defaultLang = DEFAULT_LANG, feedData = null }) {
  const base = langBase(lang, defaultLang);
  const host = hostForLang(lang);
  const ctx = { lang, host, defaultLang };
  const sections = feedData?.feed ? buildFeedSections(feedData.feed, { lang, defaultLang, ctx }) : "";

  const mainPage = lang === "zh" ? "Wikipedia:首页" : "Wikipedia:Main Page";
  const hero = `<section class="home-hero">
    <h1>维基百科 · 实时镜像</h1>
    <p class="home-sub">本站在 Cloudflare 边缘节点实时获取维基百科内容并代理全部图片与媒体，无需直连维基媒体服务器。</p>
    <form class="home-search" action="${base}/search" method="get" role="search">
      <input type="search" name="q" placeholder="搜索维基百科，例如：太阳系、长城、Python" aria-label="搜索维基百科" autocomplete="off" required>
      <button type="submit">搜索</button>
    </form>
    <div class="home-quick">
      <a href="${base}/wiki/Special:Random">随机条目</a>
      <a href="${base}/wiki/${encodeURIComponent(mainPage)}">维基百科首页</a>
      <a href="${escapeHtml(`https://${host}/`)}" target="_blank" rel="noopener noreferrer">访问维基官网</a>
    </div>
  </section>`;

  const fallback = `<section class="home-card home-fallback">
    <h2 class="home-card-title">开始阅读</h2>
    <p>首页聚合内容暂时没有加载出来（可能是上游限流或网络波动），但条目镜像依然可用：在上方搜索，或直接打开一个随机条目。</p>
    <p><a class="btn btn-primary" href="${base}/wiki/Special:Random">打开随机条目</a></p>
  </section>`;

  const dateLine = feedData?.date ? `<p class="home-date">精选内容日期：${escapeHtml(feedData.date)}（UTC）</p>` : "";
  const content = `<main class="mirror-main home-main">
    ${hero}
    ${dateLine}
    ${sections ? `<div class="home-grid">${sections}</div>` : fallback}
  </main>`;

  return renderShell({
    lang,
    defaultLang,
    title: "维基百科，自由的百科全书（实时镜像）",
    description: "可部署在 Cloudflare Pages 的维基百科实时只读镜像：条目内容实时抓取，图片、音视频等媒体全部代理加载。",
    content,
    bodyClass: "page-home",
  });
}
