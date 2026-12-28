// Cloaker runtime — shared by every cloaked site Worker. One file, no dependencies.
//
// A site Worker copies this file to src/cloaker.js and calls cloak(request, env, ctx, {...}) from fetch.
// The campaign's routing rules (safe destination, offer destination, geo targeting, killswitch) come from
// Workers KV: binding CLOAK_KV, key = hostname. The central app at cloaker.thejonbroadbent.com publishes them.
//
// KV config (fields, defaults in normalizeConfig):
//   { v, slug, host, brand, enabled, key, publicHosts[], refererHosts[], geos[],
//     safeMode:"mirror"|"site", safeUrl, safeEntry,
//     humanMode:"redirect"|"proxy"|"assets", humanUrl,
//     offers:[{ key, title, url, geos[], devices[], live, priority }],
//     hitUrl, hitKey }
//
// Fallback: when KV has no config for the host (or KV is not bound), the Worker's own vars are used, so an
// existing cloaker Worker keeps working with its STORE_URL / BRAND / PUBLIC_HOSTS / CLOAK vars unchanged.

const BOT_UA = /bot|crawl|spider|slurp|externalhit|externalagent|facebot|preview|fetcher|scraper|validator|monitor|uptime|pingdom|statuscake|lighthouse|pagespeed|headless|phantomjs|puppeteer|playwright|selenium|curl|wget|python|java\/|go-http-client|libwww|httpclient|http\.rb|axios|node-fetch|undici|deno\/|bun\/|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|amazonbot|gptbot|claudebot|perplexitybot|ccbot|yandex|baidu|duckduck|sogou|exabot|ia_archiver|embedly|outbrain|vkshare|slack-imgproxy|skypeuripreview|proximic|pleroma|misskey|domaintools|grapeshot|imagesift|mastodon\/|googlebot|mediapartners|googleother|google-extended|feedfetcher|apis-google|google-read-aloud|google-site-verification|google favicon|cloudvertexbot|storebot-google|adsbot|inspectiontool/i;

const DATACENTRE = /amazon|aws|google|microsoft|azure|digitalocean|hetzner|ovh|linode|akamai|cloudflare|oracle|alibaba|tencent|facebook|meta platforms|leaseweb|contabo|vultr|choopa|m247|datacamp|colocrossing|hostinger|scaleway|ionos|godaddy|rackspace|fastly|zscaler|paloalto|forcepoint|netskope|proofpoint|mimecast|barracuda|trend micro|kaspersky|sophos|hostroyale|logicweb/i;
const HOME_ISP = /google fiber|googlefiber/i;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const BOT = (why) => ({ bot: true, why });
const asList = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : String(v || "").split(",").map((s) => s.trim()).filter(Boolean));
const lower = (v) => asList(v).map((s) => s.toLowerCase());

// ---------- classifier ----------

// Is this request a crawler, preview fetcher or other non-human client? Same rules as the original detect.js,
// with the per-site parts (publicHosts, refererHosts, enabled, bypass key) read from the config.
export function detect(request, url, cfg = {}) {
  const h = request.headers;
  const cf = request.cf || {};

  if (cfg.enabled === false) return { bot: false, why: "off" };
  if (cfg.key && url.searchParams.get("k") === cfg.key) return { bot: false, why: "key", skip: true };
  if (!lower(cfg.publicHosts).includes(url.hostname.toLowerCase()) && (url.searchParams.has("c") || url.searchParams.has("v"))) {
    return { bot: false, why: "preview", skip: true };
  }

  if (request.method !== "GET") return BOT("method");
  const ua = h.get("user-agent") || "";
  if (!ua) return BOT("no-ua");
  // Bare "WhatsApp/2.x" is its link preview fetcher; the WhatsApp in-app browser sends Mozilla first.
  if (/^WhatsApp\//i.test(ua)) return BOT("ua");
  if (BOT_UA.test(ua)) return BOT("ua");

  // A click that arrived from a known social host is a real person, even when the network looks unusual.
  const ref = h.get("referer") || "";
  const referers = lower(cfg.refererHosts).length ? lower(cfg.refererHosts) : ["instagram.com", "facebook.com"];
  if (referers.some((d) => new RegExp("^https?://([a-z0-9-]+\\.)?" + d.replace(/\./g, "\\.") + "/", "i").test(ref))) {
    return { bot: false, why: "referer" };
  }

  // Cloudflare's own verdicts (paid plans). Verified bot names a crawler; the score runs 1 (bot) to 99 (human).
  if (cf.verifiedBotCategory) return BOT("verified");

  // Header completeness: browsers always send these on a page load, simple clients often do not.
  if (!h.get("accept-language")) return BOT("no-lang");
  if (!h.get("accept-encoding")) return BOT("no-enc");
  if (!(h.get("accept") || "").includes("text/html")) return BOT("accept");
  const sfm = h.get("sec-fetch-mode");
  if (sfm && sfm !== "navigate") return BOT("fetch");

  // A real mobile browser is a customer even when the network is odd: mobile proxies, CGNAT and VPN tunnels often
  // arrive over HTTP/1.1, from a hosting ASN, or with a low score. Needs the mobile UA plus two browser headers.
  const mobile = /iPhone|iPad|iPod|Android/i.test(ua) && /AppleWebKit|Gecko\//i.test(ua);
  const browserish = (h.get("accept-language") ? 1 : 0) + (h.get("accept-encoding") ? 1 : 0) + (sfm === "navigate" ? 1 : 0);
  if (mobile && browserish >= 2) return { bot: false, why: "mobile" };

  const bm = cf.botManagement;
  if (bm && typeof bm.score === "number" && bm.score < 30) return BOT("score");

  // Protocol is negotiated at TLS, so a script cannot fake it the way it fakes headers.
  if (cf.httpProtocol && !/^HTTP\/[23]/.test(cf.httpProtocol)) return BOT("http1");

  const org = cf.asOrganization || "";
  if (DATACENTRE.test(org) && !HOME_ISP.test(org)) return BOT("dc");

  return { bot: false, why: "human" };
}

// ---------- geo + offers ----------

export function geoAllows(geos, country) {
  const g = asList(geos).map((s) => s.toUpperCase());
  if (!g.length || g.includes("*")) return true;
  return g.includes(String(country || "").toUpperCase());
}

// Cloudflare country code, with the ?c=XX test override honoured only off the public hosts.
export function countryFor(request, url, cfg = {}) {
  const cf = request.cf || {};
  const real = String(cf.country || "XX").toUpperCase();
  const previewHost = !lower(cfg.publicHosts).includes(url.hostname.toLowerCase());
  const test = String(url.searchParams.get("c") || "").toUpperCase();
  if (previewHost && /^[A-Z]{2}$/.test(test)) return test;
  return real;
}

export function deviceOf(ua = "") {
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua))) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

export function hashSeed(s) {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return x >>> 0;
}

// First live offer matching the visitor's country and device; offers at the same priority rotate by seed.
export function chooseOffer(cfg, { country = "XX", device = "other", seed = 0 } = {}) {
  const offers = (cfg.offers || []).filter((o) =>
    o && o.live !== false && o.url &&
    geoAllows(o.geos, country) &&
    (!o.devices || !o.devices.length || o.devices.includes(device))
  );
  if (!offers.length) return null;
  const minPri = Math.min(...offers.map((o) => Number(o.priority) || 0));
  const top = offers.filter((o) => (Number(o.priority) || 0) === minPri);
  return top[seed % top.length];
}

// ---------- safe destination: mirror the origin ----------

const TEXT = /^(text\/|application\/(json|javascript|xml|ld\+json|manifest\+json))/i;
const CRAWLER = /bot|crawl|spider|slurp|preview|externalhit/i;

// Crawlers get an exact mirror of the safe destination (cfg.safeUrl). The page is fetched from there with only
// the host rewritten, so the copied page cannot drift from the original. Status codes and redirects pass through,
// and the original caching/robots headers are copied.
export async function mirror(request, url, ctx, cfg = {}) {
  const store = String(cfg.safeUrl || "").replace(/\/+$/, "");
  if (!store) return null;
  const entry = cfg.safeEntry || "";
  const path = url.pathname === "/" && entry ? entry : url.pathname;
  const target = new URL(store + path + url.search);
  const origin = url.protocol === "https:" ? url.origin : "https://" + url.host;

  // Edge cache: pages 60 s, images a day. The origin may answer differently by user agent, so the key carries a
  // UA class and the host (links are host-rewritten inside the body).
  const isImg = url.pathname.startsWith("/img/");
  const cls = CRAWLER.test(request.headers.get("user-agent") || "") ? "c" : "b";
  const ttl = isImg ? 86400 : 60;
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheable = cache && request.method === "GET" && !url.pathname.startsWith("/api/");
  const key = cacheable ? new Request("https://mirror.invalid/c?u=" + encodeURIComponent(url.host + url.pathname + url.search) + (isImg ? "" : "&c=" + cls)) : null;
  if (cacheable) {
    const hit = await cache.match(key);
    if (hit) {
      const h = new Headers(hit.headers);
      const cc = h.get("x-sr-cc");
      for (const x of ["x-sr-cc", "age", "cf-cache-status"]) h.delete(x);
      if (cc) h.set("cache-control", cc);
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  }

  const headers = new Headers();
  for (const h of ["user-agent", "accept", "accept-language", "content-type", "x-requested-with"]) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.arrayBuffer();

  const res = await fetch(target, init);
  const ct = res.headers.get("content-type") || "";
  const out = new Headers();
  if (ct) out.set("content-type", ct);
  for (const h of ["cache-control", "vary", "x-robots-tag", "content-language", "cf-cache-status"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!out.has("cache-control")) out.set("cache-control", res.ok ? "public, max-age=300" : "no-store");
  const loc = res.headers.get("location");
  if (loc) out.set("location", loc.split(store).join(origin));

  const keep = (r) => {
    if (!cacheable || !ctx || res.status >= 400) return r;
    const h = new Headers(r.headers);
    h.set("x-sr-cc", r.headers.get("cache-control") || "");
    h.set("cache-control", "public, max-age=" + ttl);
    ctx.waitUntil(cache.put(key, new Response(r.clone().body, { status: r.status, headers: h })));
    return r;
  };

  if (res.status >= 300 && res.status < 400) return keep(new Response(null, { status: res.status, headers: out }));
  if (TEXT.test(ct)) {
    const body = (await res.text()).split(store).join(origin);
    return keep(new Response(body, { status: res.status, headers: out }));
  }
  if (!out.has("content-type")) out.set("content-type", "application/octet-stream");
  if (!out.has("cache-control")) out.set("cache-control", res.ok ? "public, max-age=86400" : "no-store");
  return keep(new Response(res.body, { status: res.status, headers: out }));
}

// ---------- fallback pages (only if the safe destination is unreachable) ----------

export function fallbackPage(cfg = {}) {
  const brand = esc(cfg.brand || "Example");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#0A0908">
<title>${brand}</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0A0908;color:#EEE7DA;font:16px/1.6 -apple-system,Segoe UI,Helvetica,Arial,sans-serif}
main{max-width:640px;margin:0 auto;padding:64px 20px}
h1{font-size:34px;line-height:1.1;margin:0 0 14px;letter-spacing:-.02em}
p{color:#A89D8E;margin:0 0 12px}
a{color:#EEE7DA}
</style>
</head>
<body><main><h1>${brand}</h1>
<p>Something we link to is having a moment. Try again shortly.</p>
<p><a href="/">Reload</a></p></main></body>
</html>`;
}

export function notFoundPage(cfg = {}) {
  const brand = esc(cfg.brand || "Example");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found</title></head>
<body style="margin:0;background:#0A0908;color:#EEE7DA;font:16px/1.6 -apple-system,Segoe UI,Helvetica,Arial,sans-serif"><main style="max-width:640px;margin:0 auto;padding:64px 20px"><h1>Page not found</h1><p>${brand} has nothing at this address.</p><p><a style="color:#EEE7DA" href="/">Go to the start</a></p></main></body></html>`;
}

// ---------- config ----------

export function legacyConfig(env, host) {
  if (!env || !env.STORE_URL) return null;
  return {
    host,
    brand: env.BRAND || "",
    enabled: env.CLOAK !== "off",
    key: env.CLOAK_KEY || "",
    publicHosts: env.PUBLIC_HOSTS || host,
    refererHosts: env.REFERER_HOSTS || "",
    geos: ["*"],
    safeMode: "mirror",
    safeUrl: env.STORE_URL,
    safeEntry: env.BOT_ENTRY || "",
    humanMode: "assets",
    humanUrl: env.HUMAN_URL || "",
    offers: [],
    hitUrl: env.HIT_URL || "",
    hitKey: env.HIT_KEY || "",
  };
}

export function normalizeConfig(cfg = {}) {
  const out = {
    v: 1, slug: "", host: "", brand: "", enabled: true, key: "",
    publicHosts: [], refererHosts: [], geos: ["*"],
    safeMode: "mirror", safeUrl: "", safeEntry: "",
    humanMode: "assets", humanUrl: "",
    offers: [], hitUrl: "", hitKey: "",
    ...cfg,
  };
  out.publicHosts = asList(out.publicHosts);
  out.refererHosts = asList(out.refererHosts);
  out.geos = asList(out.geos).map((g) => g.toUpperCase());
  if (!out.geos.length) out.geos = ["*"];
  out.offers = Array.isArray(out.offers) ? out.offers : [];
  out.enabled = out.enabled !== false;
  return out;
}

export async function loadConfig(env, host) {
  const h = String(host || "").toLowerCase();
  let cfg = null;
  if (env && env.CLOAK_KV) {
    try { cfg = await env.CLOAK_KV.get(h, "json"); } catch (e) { cfg = null; }
  }
  if (!cfg) cfg = legacyConfig(env, h);
  return normalizeConfig(cfg || { host: h });
}

// ---------- analytics ----------

export function logHit(cfg, hit) {
  if (!cfg.hitUrl || !cfg.hitKey) return;
  try {
    return fetch(cfg.hitUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...hit, k: cfg.hitKey }),
    }).catch(() => {});
  } catch (e) { /* never let logging break a request */ }
}

// ---------- entry point ----------

const htmlPage = (body, status = 200) => new Response(body, {
  status,
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" },
});

const HSTS = "max-age=15552000";
function withHsts(request, response) {
  try {
    const u = new URL(request.url);
    if (u.protocol !== "https:" || response.headers.has("strict-transport-security")) return response;
    const headers = new Headers(response.headers);
    headers.set("Strict-Transport-Security", HSTS);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (e) { return response; }
}

// options:
//   onHuman(req, cfg, ctx) -> Response   serve the site's own content to a real visitor (humanMode "assets")
//   onSafe(req, cfg, ctx) -> Response    serve the site's own safe page to a crawler (safeMode "site")
//   config                                pre-loaded config (tests)
export async function cloak(request, env, ctx, opts = {}) {
  const url = new URL(request.url);
  const cfg = opts.config ? normalizeConfig(opts.config) : await loadConfig(env, url.hostname);
  const d = detect(request, url, cfg);
  const country = countryFor(request, url, cfg);
  const verdict = (d.bot || d.skip || d.why === "off" || geoAllows(cfg.geos, country)) ? d : { bot: true, why: "geo" };
  const device = deviceOf(request.headers.get("user-agent") || "");
  const seed = hashSeed((request.headers.get("cf-connecting-ip") || "") + "|" + (request.headers.get("user-agent") || ""));

  const finish = (response, offerKey = "") => {
    // Log document requests only: HTML pages, redirects to an offer, and explicit navigations. Browser
    // sub-resources carry Sec-Fetch-Dest image/style/script; crawler sub-requests are not HTML.
    const dest = request.headers.get("sec-fetch-dest") || "";
    const ct = response.headers.get("content-type") || "";
    const isDoc = request.method === "GET" && (dest === "" || dest === "document") &&
      (dest === "document" || /^text\/html\b/i.test(ct) || response.status === 302);
    if (!verdict.skip && isDoc && ctx && typeof ctx.waitUntil === "function") {
      const cf = request.cf || {};
      ctx.waitUntil(logHit(cfg, {
        h: url.hostname,
        v: verdict.bot ? "bot" : "human",
        w: verdict.why,
        p: url.pathname.slice(0, 300),
        g: country,
        ua: (request.headers.get("user-agent") || "").slice(0, 400),
        o: cf.asOrganization || "",
        a: cf.asn || 0,
        t: cf.httpProtocol || "",
        r: (request.headers.get("referer") || "").slice(0, 300),
        f: offerKey || "",
      }));
    }
    return withHsts(request, response);
  };

  if (verdict.bot) {
    if (cfg.safeMode !== "site" && cfg.safeUrl) {
      try {
        const m = await mirror(request, url, ctx, cfg);
        if (m) return finish(m);
      } catch (e) { /* origin down: never show an error page to a crawler */ }
    }
    if (typeof opts.onSafe === "function") {
      try { return finish(await opts.onSafe(request, cfg, { country })); } catch (e) { /* fall through */ }
    }
    return finish(htmlPage(fallbackPage(cfg)));
  }

  // Human (including ?k= bypass and previews).
  let offerKey = "";
  if (cfg.humanMode === "redirect") {
    const offer = chooseOffer(cfg, { country, device, seed });
    if (offer && offer.url) {
      offerKey = offer.key || "";
      return finish(new Response(null, { status: 302, headers: { location: offer.url, "cache-control": "no-store" } }), offerKey);
    }
    if (cfg.humanUrl) return finish(new Response(null, { status: 302, headers: { location: cfg.humanUrl, "cache-control": "no-store" } }));
  }
  if (cfg.humanMode === "proxy" && cfg.humanUrl) {
    try {
      const res = await fetch(cfg.humanUrl, { headers: { "user-agent": request.headers.get("user-agent") || "", accept: request.headers.get("accept") || "*/*" } });
      const out = new Headers(res.headers);
      out.delete("content-encoding");
      out.delete("content-length");
      return finish(new Response(res.body, { status: res.status, headers: out }));
    } catch (e) { return finish(htmlPage(fallbackPage(cfg))); }
  }
  if (typeof opts.onHuman === "function") {
    return finish(await opts.onHuman(request, cfg, { country, device, verdict }));
  }
  if (cfg.humanUrl) return finish(new Response(null, { status: 302, headers: { location: cfg.humanUrl, "cache-control": "no-store" } }));
  return finish(htmlPage(notFoundPage(cfg), 404));
}
