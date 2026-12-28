import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { workerModule, scriptNameFor, zoneForHost, deployCampaign } from "../src/deploy.js";

const RUNTIME = readFileSync(new URL("../runtime/cloaker.js", import.meta.url), "utf8");
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const GUEST_HEADERS = { accept: "text/html", "accept-language": "en-US", "accept-encoding": "gzip", "sec-fetch-mode": "navigate" };

test("scriptNameFor builds a valid Worker name", () => {
  assert.equal(scriptNameFor("onwardhealth"), "cloak-onwardhealth");
  assert.equal(scriptNameFor("My Shop!"), "cloak-my-shop-");
});

test("zoneForHost picks the longest matching zone", () => {
  const zones = [{ id: "1", name: "shop.com" }, { id: "2", name: "usamembers.shop" }, { id: "3", name: "thejonbroadbent.com" }];
  assert.equal(zoneForHost(zones, "usamembers.shop").id, "2");
  assert.equal(zoneForHost(zones, "www.usamembers.shop").id, "2");
  assert.equal(zoneForHost(zones, "cloaker.thejonbroadbent.com").id, "3");
  assert.equal(zoneForHost(zones, "notshop.com"), null);
  assert.equal(zoneForHost(zones, "other.org"), null);
});

test("workerModule: the generated Worker mirrors for bots and redirects humans to humanUrl (no ASSETS)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cloak-"));
  const file = join(dir, "worker.mjs");
  writeFileSync(file, workerModule(RUNTIME));
  const mod = await import(pathToFileURL(file).href);
  assert.equal(typeof mod.default.fetch, "function");

  const env = { STORE_URL: "https://origin.test", BRAND: "T", HUMAN_URL: "https://real.test/landing" };
  const human = new Request("https://site.test/", { headers: { "user-agent": IPHONE, ...GUEST_HEADERS } });
  human.cf = { country: "US", asOrganization: "Comcast", httpProtocol: "HTTP/2" };
  const res = await mod.default.fetch(human, env, null);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://real.test/landing");

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(`<html><a href="https://origin.test/x">x</a></html>`, { headers: { "content-type": "text/html" } });
  try {
    const bot = new Request("https://site.test/", { headers: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" } });
    bot.cf = { country: "US" };
    const r = await mod.default.fetch(bot, env, null);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /https:\/\/site\.test\/x/);
  } finally { globalThis.fetch = origFetch; rmSync(dir, { recursive: true, force: true }); }
});

function cfMock({ zones = [{ id: "z1", name: "example.com" }], existing = [] } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    const method = init.method || "GET";
    calls.push({ url: u, method, body: init.body });
    const ok = (result, extra = {}) => new Response(JSON.stringify({ success: true, result, ...extra }), { status: 200 });
    if (u.includes("/zones?")) return ok(zones, { result_info: { total_pages: 1 } });
    if (u.endsWith("/workers/domains") && method === "GET") return ok(existing);
    if (u.endsWith("/workers/domains") && method === "PUT") return ok({});
    if (u.endsWith("/workers/domains") && method === "DELETE") return ok({});
    if (u.includes("/workers/scripts/") && method === "PUT") return ok({});
    if (u.includes("/workers/scripts/") && method === "DELETE") return ok({});
    return new Response(JSON.stringify({ success: false, errors: [{ message: "unexpected " + method + " " + u }] }), { status: 500 });
  };
  return { fn, calls };
}

test("deployCampaign uploads a Worker with the KV binding and attaches every host", async () => {
  const mock = cfMock({ existing: [{ id: "d1", hostname: "example.com", service: "old-site", environment: "production" }] });
  const orig = globalThis.fetch;
  globalThis.fetch = mock.fn;
  try {
    const env = { CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc", CLOAK_KV_ID: "kv1" };
    const r = await deployCampaign(env, { slug: "example", hosts: ["example.com", "www.example.com"], safeUrl: "https://origin.example.com", brand: "Example" }, RUNTIME);
    assert.equal(r.ok, true);
    assert.equal(r.script, "cloak-example");
    assert.equal(r.hosts.length, 2);
    assert.equal(r.hosts[0].replaced, "old-site");
    assert.equal(r.hosts[1].replaced, undefined);

    const put = mock.calls.find((c) => c.method === "PUT" && c.url.includes("/workers/scripts/cloak-example"));
    assert.ok(put && put.body instanceof FormData);
    const meta = JSON.parse(put.body.get("metadata"));
    assert.equal(meta.main_module, "worker.js");
    assert.deepEqual(meta.bindings.find((b) => b.type === "kv_namespace"), { type: "kv_namespace", name: "CLOAK_KV", namespace_id: "kv1" });
    assert.equal(meta.bindings.find((b) => b.name === "PUBLIC_HOSTS").text, "example.com,www.example.com");

    const attaches = mock.calls.filter((c) => c.method === "PUT" && c.url.endsWith("/workers/domains"));
    assert.equal(attaches.length, 2);
    const body = JSON.parse(attaches[0].body);
    assert.equal(body.service, "cloak-example");
    assert.equal(body.zone_id, "z1");
    assert.equal(body.hostname, "example.com");
  } finally { globalThis.fetch = orig; }
});

test("deployCampaign refuses hosts that are not in a Cloudflare zone, without uploading", async () => {
  const mock = cfMock({ zones: [{ id: "z1", name: "example.com" }] });
  const orig = globalThis.fetch;
  globalThis.fetch = mock.fn;
  try {
    const env = { CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc", CLOAK_KV_ID: "kv1" };
    const r = await deployCampaign(env, { slug: "other", hosts: ["example.com", "other.org"], safeUrl: "https://origin.example.com", brand: "X" }, RUNTIME);
    assert.match(r.error, /Cloudflare zone/);
    assert.ok(mock.calls.every((c) => c.method === "GET"));
  } finally { globalThis.fetch = orig; }
});

test("deployCampaign needs CF_API_TOKEN", async () => {
  const r = await deployCampaign({}, { slug: "x", hosts: ["x.com"] });
  assert.match(r.error, /CF_API_TOKEN/);
});

test("runtime/cloaker.txt matches runtime/cloaker.js (run tools/sync-runtime.sh after editing the runtime)", () => {
  const txt = readFileSync(new URL("../runtime/cloaker.txt", import.meta.url), "utf8");
  assert.equal(txt, RUNTIME);
});

test("attachedHosts maps hosts to the Worker currently serving them", async () => {
  const mock = cfMock({ existing: [{ id: "d1", hostname: "example.com", service: "old-site", environment: "production" }] });
  const orig = globalThis.fetch;
  globalThis.fetch = mock.fn;
  try {
    const { attachedHosts } = await import("../src/deploy.js");
    const r = await attachedHosts({ CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc" }, ["example.com", "www.example.com"]);
    assert.deepEqual(r, [{ host: "example.com", service: "old-site" }, { host: "www.example.com", service: "" }]);
    assert.equal(await attachedHosts({}, ["example.com"]), null);
  } finally { globalThis.fetch = orig; }
});
