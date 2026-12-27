# Site Worker template (cloaker runtime)

A thin Cloudflare Worker that gets all cloaking rules from the central app at
`cloaker.thejonbroadbent.com`. Nothing calls the central app at request time: the campaign config is
published to Workers KV (`CLOAK_KV`, key = hostname) and read at the edge.

## Add a new website

1. In `cloaker.thejonbroadbent.com`, create a campaign: domains, safe destination (origin to mirror),
   geo targeting and offers. Saving publishes the config to KV under every hostname.
2. In the site's repo, copy this template and set:
   - `wrangler.jsonc`: `name`, `routes` (one `custom_domain` per hostname), and if the human side is
     static files, `assets.directory`.
   - `src/cloaker.js`: copy of `runtime/cloaker.js` from the cloaker repo (or run
     `tools/sync-runtime.sh <site>/src`).
3. `npx wrangler deploy`.

## Request flow

```
bot / preview / blocked geo  -> mirror of safe destination (safeUrl)  [or the site's own safe page]
real visitor (humanMode):
  redirect -> 302 to the first eligible offer (country, device, priority)
  proxy    -> reverse-proxy humanUrl
  assets   -> the Worker's own files (onHuman -> ASSETS)
```

Every classified document request posts one hit to `https://cloaker.thejonbroadbent.com/api/hit`
(analytics only, sent with `ctx.waitUntil`, never blocking the response). `?k=<bypass key>` shows the
real page and is not logged.

## Fallback

If a host has no KV entry (or KV is unbound), the runtime falls back to the Worker's own vars
(`STORE_URL`, `BRAND`, `PUBLIC_HOSTS`, `BOT_ENTRY`, `CLOAK`, `CLOAK_KEY`) so existing cloaker Workers keep
working unchanged.

## Killswitch

Uncheck "Cloaker active" on the campaign in the central app (published to KV) or set the `CLOAK` var/secret
to `off` on the site Worker.
