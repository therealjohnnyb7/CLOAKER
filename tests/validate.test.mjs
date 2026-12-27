import test from "node:test";
import assert from "node:assert/strict";
import { validateCampaign, normalizeHost, slugify, parseList } from "../src/validate.js";

const base = {
  name: "Onward Health", slug: "onwardhealth", hosts: "onwardhealth.shop\nwww.onwardhealth.shop",
  brand: "Onward", safeMode: "mirror", safeUrl: "https://origin.onwardhealth.shop/", humanMode: "assets",
  geos: "US, GB", refererHosts: "", offers: [],
};

test("validateCampaign: accepts a normal campaign and normalizes fields", () => {
  const r = validateCampaign(base);
  assert.ok(!r.error, r.error);
  const c = r.value.campaign;
  assert.deepEqual(c.hosts, ["onwardhealth.shop", "www.onwardhealth.shop"]);
  assert.equal(c.safeUrl, "https://origin.onwardhealth.shop");
  assert.deepEqual(c.geos, ["US", "GB"]);
  assert.deepEqual(c.refererHosts, ["instagram.com", "facebook.com"]);
  assert.match(c.bypassKey, /^[0-9a-f]{20}$/);
});

test("validateCampaign: rejects bad domains, URLs, geos and offers", () => {
  assert.match(validateCampaign({ ...base, hosts: "not a host" }).error, /valid domain/);
  assert.match(validateCampaign({ ...base, hosts: "" }).error, /at least one domain/);
  assert.match(validateCampaign({ ...base, safeUrl: "ftp://x" }).error, /Safe destination/);
  assert.match(validateCampaign({ ...base, safeUrl: "" }).error, /Safe destination/);
  assert.match(validateCampaign({ ...base, safeMode: "site", safeUrl: "" }).error ?? "", /^$/);
  assert.match(validateCampaign({ ...base, geos: "GBR" }).error, /two-letter/);
  assert.match(validateCampaign({ ...base, humanMode: "proxy", humanUrl: "" }).error, /proxy/);
  assert.match(validateCampaign({ ...base, offers: [{ key: "a", url: "notaurl" }] }).error, /URL/);
  assert.match(validateCampaign({ ...base, offers: [{ key: "a", url: "https://x.test" }, { key: "a", url: "https://y.test" }] }).error, /twice/);
  assert.match(validateCampaign({ ...base, offers: [{ key: "a", url: "https://x.test", devices: "blackberry" }] }).error, /device/);
});

test("validateCampaign: offers keep priority, live, devices and geos", () => {
  const r = validateCampaign({ ...base, offers: [
    { key: "us-ios", title: "T", url: "https://o.test/a", geos: "US", devices: "ios", live: true, priority: 5 },
    { key: "world", url: "https://o.test/b", geos: "*", devices: "", live: false, priority: 0 },
  ] });
  assert.ok(!r.error, r.error);
  assert.deepEqual(r.value.offers, [
    { key: "us-ios", title: "T", url: "https://o.test/a", geos: ["US"], devices: ["ios"], live: true, priority: 5 },
    { key: "world", title: "", url: "https://o.test/b", geos: ["*"], devices: [], live: false, priority: 0 },
  ]);
});

test("helpers", () => {
  assert.equal(normalizeHost(" HTTPS://WWW.Example.com/path?x=1 "), "www.example.com");
  assert.equal(slugify("Onward Health!"), "onward-health");
  assert.deepEqual(parseList("a, b\nc"), ["a", "b", "c"]);
});
