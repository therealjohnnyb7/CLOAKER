import test from "node:test";
import assert from "node:assert/strict";
import { detect, geoAllows, countryFor, deviceOf, chooseOffer, cloak, mirror, normalizeConfig, logHit } from "./cloaker.js";

const CHROME_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const HEADERS = { accept: "text/html,application/xhtml+xml", "accept-language": "en-US,en;q=0.9", "accept-encoding": "gzip, br", "sec-fetch-mode": "navigate" };

function req(url, { ua, headers = {}, cf = {}, method = "GET" } = {}) {
  const h = new Headers(headers);
  if (ua) h.set("user-agent", ua);
  const r = new Request(url, { method, headers: h });
  r.cf = cf;
  return r;
}
const u = (s) => new URL(s);
const G = { key: "k3y", publicHosts: ["site.test", "www.site.test"], refererHosts: [], geos: ["*"] };

test("detect: crawler UAs and clients are bots", () => {
  assert.equal(detect(req("https://site.test/", { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", headers: HEADERS }), u("https://site.test/"), G).bot, true);
  assert.equal(detect(req("https://site.test/", { ua: "curl/8.0", headers: HEADERS }), u("https://site.test/"), G).bot, true);
  assert.equal(detect(req("https://site.test/", { ua: "WhatsApp/2.23.4", headers: HEADERS }), u("https://site.test/"), G).why, "ua");
  assert.equal(detect(req("https://site.test/", { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 WhatsApp/2.23.4", headers: HEADERS }), u("https://site.test/"), G).bot, false);
});

test("detect: a real browser with full headers from a residential ISP is human", () => {
  const d = detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Comcast Cable", asn: 7922, httpProtocol: "HTTP/2" } }), u("https://site.test/"), G);
  assert.deepEqual(d, { bot: false, why: "human" });
});

test("detect: incomplete headers, HTTP/1.1, datacentre networks and verified bots are caught", () => {
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: { ...HEADERS, "accept-language": "" }, cf: { country: "US", asOrganization: "Comcast" } }), u("https://site.test/"), G).why, "no-lang");
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/1.1" } }), u("https://site.test/"), G).why, "http1");
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Hetzner Online GmbH", httpProtocol: "HTTP/2" } }), u("https://site.test/"), G).why, "dc");
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2", verifiedBotCategory: "search" } }), u("https://site.test/"), G).why, "verified");
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: { ...HEADERS, accept: "application/json" }, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2" } }), u("https://site.test/"), G).why, "accept");
  assert.equal(detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: { ...HEADERS, "sec-fetch-mode": "cors" }, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2" } }), u("https://site.test/"), G).why, "fetch");
  assert.equal(detect(req("https://site.test/", { method: "POST", ua: CHROME_DESKTOP, headers: HEADERS }), u("https://site.test/"), G).why, "method");
});

test("detect: mobile browser passes even on a hosting ASN or HTTP/1.1", () => {
  const d = detect(req("https://site.test/", { ua: IPHONE, headers: { accept: "text/html", "accept-language": "en-US", "accept-encoding": "gzip", "sec-fetch-mode": "navigate" }, cf: { country: "US", asOrganization: "Amazon", httpProtocol: "HTTP/1.1", botManagement: { score: 5 } } }), u("https://site.test/"), G);
  assert.deepEqual(d, { bot: false, why: "mobile" });
});

test("detect: social referer rescues a human on a datacentre network", () => {
  const d = detect(req("https://site.test/", { ua: CHROME_DESKTOP, headers: { ...HEADERS, referer: "https://instagram.com/" }, cf: { country: "US", asOrganization: "Amazon", httpProtocol: "HTTP/1.1" } }), u("https://site.test/"), G);
  assert.deepEqual(d, { bot: false, why: "referer" });
});

test("detect: bypass key, previews and killswitch", () => {
  assert.deepEqual(detect(req("https://site.test/?k=k3y", { ua: "curl/8.0" }), u("https://site.test/?k=k3y"), G), { bot: false, why: "key", skip: true });
  assert.equal(detect(req("https://site.test/?k=wrong", { ua: "curl/8.0" }), u("https://site.test/?k=wrong"), G).bot, true);
  // ?c= preview works only off the public hosts
  assert.equal(detect(req("https://staging.site.test/?c=PH", { ua: "curl/8.0" }), u("https://staging.site.test/?c=PH"), G).skip, true);
  assert.equal(detect(req("https://site.test/?c=PH", { ua: "curl/8.0" }), u("https://site.test/?c=PH"), G).bot, true);
  assert.deepEqual(detect(req("https://site.test/", { ua: "curl/8.0" }), u("https://site.test/"), { ...G, enabled: false }), { bot: false, why: "off" });
});

test("geo: allow-lists and the ?c= override", () => {
  assert.equal(geoAllows(["US", "GB"], "US"), true);
  assert.equal(geoAllows(["US", "GB"], "fr"), false);
  assert.equal(geoAllows(["*"], "FR"), true);
  assert.equal(geoAllows([], "FR"), true);
  const r = req("https://staging.site.test/?c=PH", { ua: "curl/8.0", cf: { country: "US" } });
  assert.equal(countryFor(r, u("https://staging.site.test/?c=PH"), G), "PH");
  const r2 = req("https://site.test/?c=PH", { ua: "curl/8.0", cf: { country: "US" } });
  assert.equal(countryFor(r2, u("https://site.test/?c=PH"), G), "US");
});

test("deviceOf", () => {
  assert.equal(deviceOf(IPHONE), "ios");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36"), "android");
  assert.equal(deviceOf(CHROME_DESKTOP), "other");
});

test("chooseOffer: geo, device, live and priority", () => {
  const cfg = {
    offers: [
      { key: "us-ios", url: "https://o.test/us-ios", geos: ["US"], devices: ["ios"], live: true, priority: 0 },
      { key: "us-all", url: "https://o.test/us-all", geos: ["US"], devices: [], live: true, priority: 1 },
      { key: "off", url: "https://o.test/off", geos: ["*"], devices: [], live: false, priority: 0 },
      { key: "world", url: "https://o.test/world", geos: ["*"], devices: [], live: true, priority: 2 },
    ],
  };
  assert.equal(chooseOffer(cfg, { country: "US", device: "ios" }).key, "us-ios");
  assert.equal(chooseOffer(cfg, { country: "US", device: "android" }).key, "us-all");
  assert.equal(chooseOffer(cfg, { country: "FR", device: "ios" }).key, "world");
  assert.equal(chooseOffer({ offers: [] }, { country: "US", device: "ios" }), null);
});

test("chooseOffer: same-priority offers rotate stably per seed", () => {
  const cfg = { offers: [
    { key: "a", url: "https://o.test/a", geos: ["*"], live: true, priority: 0 },
    { key: "b", url: "https://o.test/b", geos: ["*"], live: true, priority: 0 },
  ] };
  const first = chooseOffer(cfg, { country: "US", seed: 7 }).key;
  assert.equal(chooseOffer(cfg, { country: "US", seed: 7 }).key, first);
  const seen = new Set([0, 1, 2, 3].map((s) => chooseOffer(cfg, { country: "US", seed: s }).key));
  assert.deepEqual([...seen].sort(), ["a", "b"]);
});

test("mirror: fetches the safe destination and rewrites the host", async () => {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (target, init) => {
    calls.push({ url: String(target), init });
    return new Response(`<html><a href="https://origin.site.test/book">x</a></html>`, { status: 200, headers: { "content-type": "text/html", "cache-control": "public, max-age=60" } });
  };
  try {
    const cfg = { ...G, safeUrl: "https://origin.site.test", safeEntry: "/book" };
    const r = await mirror(req("https://site.test/", { ua: "Googlebot/2.1", headers: HEADERS }), u("https://site.test/"), null, cfg);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(body.includes('href="https://site.test/book"'));
    assert.equal(calls[0].url, "https://origin.site.test/book");
  } finally { globalThis.fetch = orig; }
});

test("cloak: crawler gets the mirror; ?k= bypass and ?c= preview skip logging", async () => {
  const orig = globalThis.fetch;
  const hits = [];
  globalThis.fetch = async (target, init) => {
    if (String(target).includes("/api/hit")) { hits.push(JSON.parse(init.body)); return new Response("{}"); }
    return new Response("<html>safe page</html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  try {
    const cfg = { ...G, slug: "site", safeMode: "mirror", safeUrl: "https://origin.site.test", humanMode: "assets", hitUrl: "https://cloaker.test/api/hit", hitKey: "hk" };
    const r = await cloak(req("https://site.test/", { ua: "Googlebot/2.1", headers: HEADERS, cf: { country: "US" } }), {}, ctx, { config: cfg });
    assert.equal(r.status, 200);
    assert.ok((await r.text()).includes("safe page"));
    await Promise.all(waits);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].v, "bot");
    assert.equal(hits[0].h, "site.test");
    assert.equal(hits[0].k, "hk");

    // bypass shows the site's own content and is not logged
    hits.length = 0; waits.length = 0;
    const r2 = await cloak(req("https://site.test/?k=k3y", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US" } }), {}, ctx, { config: cfg, onHuman: async () => new Response("real page", { headers: { "content-type": "text/html" } }) });
    assert.equal(await r2.text(), "real page");
    await Promise.all(waits);
    assert.equal(hits.length, 0);
  } finally { globalThis.fetch = orig; }
});

test("cloak: geo block sends a human to the safe page and logs why=geo", async () => {
  const orig = globalThis.fetch;
  const hits = [];
  globalThis.fetch = async (target, init) => {
    if (String(target).includes("/api/hit")) { hits.push(JSON.parse(init.body)); return new Response("{}"); }
    throw new Error("unexpected " + target);
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  try {
    const cfg = { ...G, slug: "site", geos: ["GB"], safeMode: "site", humanMode: "assets", hitUrl: "https://cloaker.test/api/hit", hitKey: "hk" };
    const r = await cloak(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2" } }), {}, ctx, { config: cfg, onSafe: async () => new Response("safe", { headers: { "content-type": "text/html" } }), onHuman: async () => new Response("real", { headers: { "content-type": "text/html" } }) });
    assert.equal(await r.text(), "safe");
    await Promise.all(waits);
    assert.equal(hits[0].v, "bot");
    assert.equal(hits[0].w, "geo");
    // allowed country gets the real page
    const r2 = await cloak(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "GB", asOrganization: "BT", httpProtocol: "HTTP/2" } }), {}, ctx, { config: cfg, onSafe: async () => new Response("safe"), onHuman: async () => new Response("real", { headers: { "content-type": "text/html" } }) });
    assert.equal(await r2.text(), "real");
  } finally { globalThis.fetch = orig; }
});

test("cloak: redirect mode sends a human to the eligible offer and logs the offer", async () => {
  const orig = globalThis.fetch;
  const hits = [];
  globalThis.fetch = async (target, init) => {
    if (String(target).includes("/api/hit")) { hits.push(JSON.parse(init.body)); return new Response("{}"); }
    return new Response("safe", { headers: { "content-type": "text/html" } });
  };
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  try {
    const cfg = { ...G, slug: "r", safeUrl: "https://origin.site.test", humanMode: "redirect", hitUrl: "https://cloaker.test/api/hit", hitKey: "hk", offers: [
      { key: "es", url: "https://o.test/es", geos: ["ES"], live: true, priority: 0 },
      { key: "us", url: "https://o.test/us", geos: ["US"], live: true, priority: 0 },
    ] };
    const r = await cloak(req("https://site.test/", { ua: CHROME_DESKTOP, headers: HEADERS, cf: { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2" } }), {}, ctx, { config: cfg });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://o.test/us");
    await Promise.all(waits);
    assert.equal(hits[0].v, "human");
    assert.equal(hits[0].f, "us");
  } finally { globalThis.fetch = orig; }
});

test("cloak: killswitch shows the human page to a crawler", async () => {
  const cfg = { ...G, enabled: false, safeMode: "site", humanMode: "assets" };
  const r = await cloak(req("https://site.test/", { ua: "Googlebot/2.1", headers: HEADERS }), {}, null, { config: cfg, onHuman: async () => new Response("real", { headers: { "content-type": "text/html" } }) });
  assert.equal(await r.text(), "real");
});

test("normalizeConfig parses list fields and defaults", () => {
  const c = normalizeConfig({ publicHosts: "a.test, b.test", geos: "gb, us", hitKey: "x" });
  assert.deepEqual(c.publicHosts, ["a.test", "b.test"]);
  assert.deepEqual(c.geos, ["GB", "US"]);
  assert.equal(c.enabled, true);
  assert.deepEqual(c.offers, []);
  assert.deepEqual(normalizeConfig({ geos: [] }).geos, ["*"]);
});
