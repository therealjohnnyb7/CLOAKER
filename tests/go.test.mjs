import test from "node:test";
import assert from "node:assert/strict";
import { goRedirect } from "../src/go.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const HEADERS = { accept: "text/html", "accept-language": "en-US", "accept-encoding": "gzip", "sec-fetch-mode": "navigate" };

const baseCampaign = () => ({
  slug: "demo", brand: "Demo", enabled: true, hosts: ["demo.test"], bypassKey: "bykey1234",
  safeMode: "mirror", safeUrl: "https://origin.demo.test", safeEntry: "/safe",
  humanMode: "redirect", humanUrl: "", geos: ["US", "GB"], refererHosts: ["instagram.com"],
  hitKey: "hk123", offers: [
    { key: "us-ios", title: "US iOS", url: "https://offer.test/us-ios", geos: ["US"], devices: ["ios"], live: true, priority: 0 },
    { key: "us-all", title: "US all", url: "https://offer.test/us-all", geos: ["US"], devices: [], live: true, priority: 1 },
    { key: "gb", title: "GB", url: "https://offer.test/gb", geos: ["GB"], devices: [], live: true, priority: 0 },
  ],
});
const env = { PUBLIC_ORIGIN: "https://cloaker.test" };
const storeFor = (c) => ({ getCampaign: async () => c });
const url = (q = "") => new URL("https://cloaker.test/go/demo" + q);
function req(q = "", { ua = DESKTOP, cf = {}, method = "GET", headers = HEADERS } = {}) {
  const r = new Request(url(q).href, { method, headers: { ...(ua ? { "user-agent": ua } : {}), ...headers } });
  r.cf = { asOrganization: "Comcast", httpProtocol: "HTTP/2", country: "US", ...cf };
  return r;
}

test("go: unknown slug returns null", async () => {
  const r = await goRedirect(storeFor(null), env, "demo", req(), url());
  assert.equal(r, null);
});

test("go: crawler is sent to the safe destination and logged as a bot", async () => {
  const r = await goRedirect(storeFor(baseCampaign()), env, "demo", req("", { ua: GOOGLEBOT, headers: {} }), url());
  assert.equal(r.status, 302);
  assert.equal(r.location, "https://origin.demo.test/safe");
  assert.equal(r.verdict.bot, true);
  assert.equal(r.hit.v, "bot");
  assert.equal(r.hit.w, "ua");
  assert.equal(r.hit.k, "hk123");
  assert.equal(r.hit.p, "/go/demo");
});

test("go: a phone gets the offer for its country and device", async () => {
  const r = await goRedirect(storeFor(baseCampaign()), env, "demo", req("", { ua: IPHONE }), url());
  assert.equal(r.location, "https://offer.test/us-ios");
  assert.equal(r.hit.v, "human");
  assert.equal(r.hit.f, "us-ios");
  assert.equal(r.hit.w, "mobile");
});

test("go: device filter skips an iOS-only offer for Android, priority picks the next", async () => {
  const r = await goRedirect(storeFor(baseCampaign()), env, "demo", req("", { ua: ANDROID }), url());
  assert.equal(r.location, "https://offer.test/us-all");
  assert.equal(r.hit.f, "us-all");
});

test("go: country picks a different offer; blocked country gets the safe destination with why=geo", async () => {
  const gb = await goRedirect(storeFor(baseCampaign()), env, "demo", req("", { ua: DESKTOP, cf: { country: "GB" } }), url());
  assert.equal(gb.location, "https://offer.test/gb");
  const fr = await goRedirect(storeFor(baseCampaign()), env, "demo", req("", { ua: IPHONE, cf: { country: "FR" } }), url());
  assert.equal(fr.location, "https://origin.demo.test/safe");
  assert.equal(fr.verdict.bot, true);
  assert.equal(fr.hit.w, "geo");
  assert.equal(fr.hit.v, "bot");
});

test("go: ?c=XX previews another country and is not logged; ?k= bypass is human and not logged", async () => {
  const fr = await goRedirect(storeFor(baseCampaign()), env, "demo", req("?c=FR", { ua: IPHONE }), url("?c=FR"));
  assert.equal(fr.location, "https://origin.demo.test/safe");
  assert.equal(fr.hit, null);
  const us = await goRedirect(storeFor(baseCampaign()), env, "demo", req("?c=US", { ua: IPHONE, headers: {} }), url("?c=US"));
  assert.equal(us.location, "https://offer.test/us-ios");
  assert.equal(us.hit, null);
  const byKey = await goRedirect(storeFor(baseCampaign()), env, "demo", req("?k=bykey1234", { ua: IPHONE, headers: {} }), url("?k=bykey1234"));
  assert.equal(byKey.location, "https://offer.test/us-ios");
  assert.equal(byKey.hit, null);
});

test("go: assets mode falls back to humanUrl for humans, safe URL for bots", async () => {
  const c = { ...baseCampaign(), humanMode: "assets", humanUrl: "https://real.test/quiz" };
  const human = await goRedirect(storeFor(c), env, "demo", req("", { ua: IPHONE }), url());
  assert.equal(human.location, "https://real.test/quiz");
  const bot = await goRedirect(storeFor(c), env, "demo", req("", { ua: GOOGLEBOT, headers: {} }), url());
  assert.equal(bot.location, "https://origin.demo.test/safe");
});

test("go: assets mode with no humanUrl sends humans to the site's first host, not the safe origin", async () => {
  const c = { ...baseCampaign(), humanMode: "assets", humanUrl: "" };
  const human = await goRedirect(storeFor(c), env, "demo", req("", { ua: IPHONE }), url());
  assert.equal(human.location, "https://demo.test/");
  const bot = await goRedirect(storeFor(c), env, "demo", req("", { ua: GOOGLEBOT, headers: {} }), url());
  assert.equal(bot.location, "https://origin.demo.test/safe");
});

test("go: killswitch off sends everyone to the human destination", async () => {
  const c = { ...baseCampaign(), enabled: false };
  const r = await goRedirect(storeFor(c), env, "demo", req("", { ua: "curl/8.0", headers: {} }), url());
  assert.equal(r.location, "https://offer.test/us-all");
  assert.equal(r.hit.w, "off");
  assert.equal(r.hit.v, "human");
});

test("go: safeMode site with no safeUrl falls back to the first host for bots", async () => {
  const c = { ...baseCampaign(), safeUrl: "", safeEntry: "" };
  const r = await goRedirect(storeFor(c), env, "demo", req("", { ua: GOOGLEBOT, headers: {} }), url());
  assert.equal(r.location, "https://demo.test/");
});
