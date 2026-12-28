# Cloaker

Central control panel for every cloaked site: `cloaker.thejonbroadbent.com`.

- **Campaigns** — one per website (one or more hostnames): safe destination for crawlers, offer destination
  for visitors, geo targeting, referer hosts, killswitch.
- **Offers** — per campaign: key, title, URL, countries, devices, live flag, priority.
- **Config** — every save publishes the campaign as one KV entry per hostname
  (`CLOAK_KV`, namespace `7e9c086219ef4a46bc525c517653fac5`). Site Workers read it at the edge; the central
  app is never in the visitor's request path.
- **Analytics** — every classified document request from a site Worker is posted to
  `POST /api/hit` (D1 `hits`) and shown per campaign: bots vs humans per day, bot families, detection
  reasons, networks, countries, offers sent, recent requests.

## Layout

```
wrangler.jsonc          central Worker (cloaker) — D1 `cloaker`, KV `CLOAK_KV`
migrations/0001_init.sql campaigns, offers, hits
src/index.js            routes: SSO gate, UI, /api/campaigns*, /api/hit (public), /api/publish-all
src/store.js            D1 CRUD, KV publish, hit ingest, analytics queries
src/deploy.js           one-click deploy: upload the templated Worker + attach custom domains (Cloudflare API)
src/validate.js         campaign + offer validation
src/via.js              crawler UA -> family name
src/ui.html             admin UI (vanilla JS, house style)
src/sso.js              copy of JB_SSO/src/sso.js (thejonbroadbent.com single sign-on)
runtime/cloaker.js      shared runtime copied into each site Worker (detect, mirror, geo, offers, logging)
runtime/cloaker.test.mjs
template/               thin site Worker template + README (how to add a website)
tools/seed.sql          the three existing sites (onwardhealth, usamembers, shadowrewards)
tools/sync-runtime.sh   copy runtime/cloaker.js into a site's src/
```

## Secrets and vars

- `SSO_SECRET` — shared with `auth.thejonbroadbent.com` (see `JB_SSO`).
- `CF_API_TOKEN` — Cloudflare API token for the Deploy button: Account → Workers Scripts → Edit; Zone → Workers Routes → Edit, DNS → Edit, Zone → Read (all zones). Without it the rest of the app still works; deploy returns a clear error.
- Vars: `PUBLIC_ORIGIN`, `CLOAK_KV_ID`, `CF_ACCOUNT_ID`.

## Deploy site (one click)

Setup tab → **Deploy Worker to Cloudflare**. It publishes the campaign config to KV, uploads a Worker `cloak-<slug>`
(shared runtime + thin entry, bound to `CLOAK_KV`) and attaches every hostname as a custom domain through the
Workers Domains API. Redirect and proxy campaigns are served directly by that Worker; `humanMode: "assets"` without
its own Worker falls back to `humanUrl` (redirect) or 404.

- A domain's existing Worker attachment is shown on the card before deploying; attaching replaces it, and the
  deploy result records `replaced: "<old worker>"` per host.
- Deleting a campaign that was deployed from here removes its custom domains and Worker script (best effort).
- Sites that keep their own Worker (quiz assets, the Shadow Rewards router) should not be deployed from here;
  their config edits still arrive via KV.

## Develop / deploy

```
npm test                      # node --test runtime + validate
npx wrangler d1 migrations apply cloaker --remote
npx wrangler deploy
```

## Adding a website

1. Create the campaign in the UI (domains, safe destination, geo, offers). Saving publishes config to KV.
2. Deploy a thin Worker on the site's hostnames using `template/` — see `template/README.md`.
   Existing cloaker Workers keep working unchanged; to move one over, copy `runtime/cloaker.js` into its
   `src/cloaker.js`, swap its entry to `cloak(request, env, ctx, { onHuman })`, and add the `CLOAK_KV`
   binding + route hostnames already configured in its `wrangler` file.

## Runtime behaviour

- Crawlers (UA, headers, HTTP/1.x, datacentre network, Cloudflare verified bot) get `safeUrl` mirrored with
  host rewrite (`safeMode: "mirror"`), or the site's own safe page (`safeMode: "site"`).
- Humans get the offer destination: `redirect` (first live offer matching country + device; same-priority
  offers rotate per visitor), `proxy` (`humanUrl`), or `assets` (the site's own content).
- Geo targeting: a visitor from a country outside `geos` is treated as a bot and gets the safe destination.
- Killswitch: `enabled: false` (published to KV) or `CLOAK=off` on the Worker shows the real page to everyone.
- `?k=<bypass key>` shows the real page and skips geo and logging.
- Hits are posted asynchronously (`ctx.waitUntil`) with the campaign's `hitKey`; `/api/hit` rejects unknown keys.
