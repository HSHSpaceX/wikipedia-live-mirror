# Wikipedia Live Mirror

[![CI](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml/badge.svg)](https://github.com/HSHSpaceX/wikipedia-live-mirror/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

A zero-dependency, zero-storage, real-time **read-only Wikipedia mirror** that deploys straight to **Cloudflare Pages**.

Article HTML is fetched at the edge from Wikipedia, rewritten on the fly, and every image, SVG, audio/video file and inline style URL is routed through the mirror's own `/media` proxy — so media renders correctly even when `upload.wikimedia.org` is unreachable from the client.

> Not affiliated with the Wikimedia Foundation. Content is licensed under CC BY-SA 4.0.

## Features

- Real-time article fetching with a 5-minute edge cache (set `MIRROR_TTL_ARTICLE=0` for per-request freshness).
- Full media rewriting: `src`, `srcset`, `poster`, `<source>`, `<track>`, inline `style="background:url(...)"` and TemplateStyles `<style>` blocks — all proxied with Range support and long-lived caching.
- Multi-endpoint fallback: `api/rest_v1/page/html` → `w/rest.php/v1/page/<title>/html` → `action=parse`.
- Multi-language and sister projects via `/lang/<code>/...` (e.g. `/lang/en/wiki/Python`, `/lang/commons/wiki/File:Example.jpg`).
- Home page with featured article, picture of the day, most-read and on-this-day from the Wikimedia feed API.
- Hardened output: upstream scripts, event handlers, `<base>` and `<link>` are stripped; no client-side JS; strict CSP (`script-src 'none'`).
- Built-in Vector-2022-inspired stylesheet, responsive on mobile.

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
| `MIRROR_TTL_ARTICLE` | `300` | Article edge-cache TTL in seconds (`0` = no cache) |
| `MIRROR_TTL_HOME` | `600` | Home page TTL |
| `MIRROR_TTL_SEARCH` | `120` | Search page TTL |
| `MIRROR_REMOTE_CSS` | `0` | `1` = also proxy Wikipedia's original `load.php` stylesheets |
| `MIRROR_UA` | project UA | Override the User-Agent sent to Wikipedia (please include your contact info) |
| `MIRROR_ACCEPT_LANGUAGE` | `zh-CN,zh;q=0.9,en;q=0.8` | Upstream `Accept-Language` |
| `UPSTREAM_TIMEOUT_MS` | `9000` | Upstream request timeout |
| `MIRROR_DEBUG` | `0` | `1` = show error details on error pages |

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Home |
| `/lang/:lang` | Home for another language |
| `/wiki/:title` | Article / file page |
| `/lang/:lang/wiki/:title` | Article / file page in another language |
| `/wiki/Special:Random` | Redirect to a random article |
| `/search?q=` | Search results |
| `/media/:host/*` | Media proxy (`upload.wikimedia.org`, `maps.wikimedia.org` only) |
| `/w/*` | Wiki static assets / stylesheet proxy (CSS `url()` rewritten) |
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

The media proxy is allow-listed to Wikimedia media hosts, forwards `Content-Type` / `ETag` / `Content-Range` and supports Range requests for video seeking.

## License

Code: [MIT](./LICENSE). Wikipedia content: CC BY-SA 4.0.
