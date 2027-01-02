# Wikipedia Live Mirror

[![CI](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml/badge.svg)](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

A zero-dependency, zero-storage, real-time **read-only Wikipedia mirror** that deploys straight to **Cloudflare Pages**.

By default it serves **Wikipedia's native Vector 2022 interface**: the full Wikipedia page HTML (header, search box, sidebar, table of contents, footer and original `load.php` stylesheets) is fetched at the edge, rewritten on the fly, and every image, SVG, audio/video file and inline style URL is routed through the mirror's own `/media` proxy — so media renders correctly even when `upload.wikimedia.org` is unreachable from the client.

> **Read the [Legal Notice / Disclaimer](./DISCLAIMER.md) before use.** This is an unofficial open-source project, not affiliated with the Wikimedia Foundation. Wikipedia content remains subject to its own licenses (including CC BY-SA 4.0). Do not use this project for infringement, impersonation, high-frequency abuse, or bypassing access controls.

## Features

- Real-time article fetching with a 5-minute edge cache (set `MIRROR_TTL_ARTICLE=0` for per-request freshness).
- Full media rewriting: `src`, `srcset`, `poster`, `<source>`, `<track>`, inline `style="background:url(...)"` and TemplateStyles `<style>` blocks — all proxied with Range support and long-lived caching.
- Multi-endpoint fallback: `api/rest_v1/page/html` → `w/rest.php/v1/page/<title>/html` → `action=parse`.
- Multi-language and sister projects via `/lang/<code>/...` (e.g. `/lang/en/wiki/Python`, `/lang/commons/wiki/File:Example.jpg`).
- Native interface (default): article, home and search pages use Wikipedia's real Vector 2022 HTML and stylesheets (proxied through `/w/load.php`), including native fonts, icons and background images.
- Classic fallback: if the native page cannot be fetched, a built-in Parsoid reader is used; set `MIRROR_UI=classic` to force it.
- Hardened output: upstream scripts, event handlers, `<base>` and `<meta http-equiv="refresh">` are stripped; no client-side JS; strict CSP (`script-src 'none'`).
- Chinese variant switch: Simplified / Traditional / Cantonese switching via native language links plus a fixed on-page switcher; variant is preserved across links and search.
- Mobile / desktop view toggle: footer links are rewritten to `?view=mobile|desktop` and remembered with a cookie.
- Minimal 404: missing articles and unsupported `Special:` pages (including login) show the Wikipedia icon, `404`, and a link to open the page on Wikipedia itself.

## Deploy to Cloudflare Pages

### Git integration (recommended)

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → pick this repository.
2. Settings: Framework preset `None`, **Build command empty**, **Build output directory** `public` (`wrangler.toml` already sets `pages_build_output_dir = "public"` and default vars).
3. **Save and Deploy**. Your mirror is live at `https://<project>.pages.dev`.
4. Optional: override variables in **Settings → Environment variables**, bind a custom domain in **Custom domains**.

### CLI

```bash
npm install -g wrangler
wrangler login
wrangler pages deploy
```

Also works as a standalone Worker: `wrangler deploy --config wrangler.worker.toml`.

### Verify

```bash
curl https://<your-domain>/healthz
curl -s https://<your-domain>/wiki/Python | grep -o 'src="/media/[^"]*' | head
BASE_URL=https://<your-domain> npm run smoke
```

## Environment variables

| Name | Default | Description |
| --- | --- | --- |
| `MIRROR_LANG` | `zh` | Default wiki language (`zh`, `en`, … or `commons`, `wiktionary`, …) |
| `MIRROR_UI` | `native` | `native` = serve Wikipedia's native Vector 2022 UI; `classic` = built-in minimal reader |
| `MIRROR_TTL_ARTICLE` | `300` | Article edge-cache TTL in seconds (`0` = no cache) |
| `MIRROR_TTL_HOME` | `600` | Home page TTL |
| `MIRROR_TTL_SEARCH` | `120` | Search page TTL |
| `MIRROR_REMOTE_CSS` | `0` | Only for `MIRROR_UI=classic`: `1` = also proxy Wikipedia's original `load.php` stylesheets |
| `MIRROR_UA` | project UA | Override the User-Agent sent to Wikipedia (please include your contact info) |
| `MIRROR_ACCEPT_LANGUAGE` | `zh-CN,zh;q=0.9,en;q=0.8` | Upstream `Accept-Language` |
| `UPSTREAM_TIMEOUT_MS` | `9000` | Upstream request timeout |
| `MIRROR_DEBUG` | `0` | `1` = show error details on error pages |

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Home |
| `/lang/:lang` | Home for another language |
| `/wiki/:title` | Article / file page; `?variant=zh-hans\|zh-hant\|zh-cn…` selects a Chinese variant; `?view=mobile\|desktop` toggles mobile/desktop view |
| `/zh-hans/:title` etc. | Chinese variant path aliases (`zh-hans`, `zh-hant`, `zh-cn`, `zh-hk`, `zh-tw`, `zh-mo`, `zh-sg`, `zh-my`) |
| `/lang/:lang/wiki/:title` | Article / file page in another language |
| `/wiki/Special:Random` | Redirect to a random article |
| `/search?q=` | Search results |
| `/media/:host/*` | Media proxy (`upload.wikimedia.org`, `maps.wikimedia.org`, and `/api/rest_v1/media/` on `wikimedia.org`) |
| `/w/*` | Wiki static assets / stylesheet proxy (`load.php`, `resources/`, `skins/`, `static/`; CSS `url()` rewritten) |
| `/healthz` | Health check (version JSON) |

Add `?refresh=1` to bypass the edge cache.

## Local development

```bash
npm test                                  # unit + integration tests (mock upstream, no network)
node scripts/dev-server.mjs --mock        # offline preview with built-in fixtures
node scripts/dev-server.mjs               # preview against real Wikipedia
npx wrangler pages dev                    # preview in workerd (same runtime as Pages)
npm run smoke                             # live smoke test against Wikipedia
BASE_URL=https://xxx.pages.dev npm run smoke
```

Requires Node.js ≥ 20. No runtime dependencies.

## How media proxying works

| Location | Original | Rewritten |
| --- | --- | --- |
| `<img src>` | `//upload.wikimedia.org/.../220px-a.jpg` | `/media/upload.wikimedia.org/.../220px-a.jpg` |
| `srcset` | `//upload.wikimedia.org/... 1.5x, ... 2x` | every candidate via `/media/...`, descriptors preserved |
| `<video poster>`, `<source src>`, `<track src>` | `//upload.wikimedia.org/...` | `/media/...` |
| inline `style="...url(...)"` | `url(//upload.wikimedia.org/...)` | `url("/media/...")` |
| TemplateStyles `<style>` | `url(//upload.wikimedia.org/...)` | `url("/media/...")` |

The media proxy is allow-listed to `upload.wikimedia.org`, `maps.wikimedia.org` and the `/api/rest_v1/media/` paths on `wikimedia.org` (math SVG etc.), forwards `Content-Type` / `ETag` / `Content-Range` and supports Range requests for video seeking. It sends a browser-like User-Agent with a project identifier and an upstream Wikipedia `Referer`; rate-limited responses (403/429/5xx) are retried once with an alternate Referer and never cached.

## Legal Notice

This project is for lawful, read-only access, learning, and research only. It is not affiliated with or endorsed by the Wikimedia Foundation. Deployers are responsible for complying with applicable laws, the Wikimedia Terms of Use, and the User-Agent Policy. See the full [DISCLAIMER.md](./DISCLAIMER.md).

## License

Code: [MIT](./LICENSE). Wikipedia content: CC BY-SA 4.0.
