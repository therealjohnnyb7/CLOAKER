// Hosted redirect link: https://cloaker.thejonbroadbent.com/go/<slug>
//
// For sites that have no cloaker Worker (no Cloudflare access needed): the same classifier, geo allow-list,
// device filter and offer pick as the edge runtime, run on this Worker's edge. Bots, preview fetchers and
// blocked countries are sent to the safe destination; real visitors to the eligible offer (or humanUrl).
// Decisions are written to the same hits table as the edge hits.

import { detect, countryFor, geoAllows, deviceOf, chooseOffer, hashSeed, normalizeConfig } from "../runtime/cloaker.js";
import { configFor } from "./store.js";

// Pure decision: returns null when the slug is unknown, else { location, status, verdict, country, offer, hit }.
// `store` is the store module (passed in so tests can stub getCampaign).
export async function goRedirect(store, env, slug, request, url) {
  const c = await store.getCampaign(env, slug);
  if (!c) return null;

  const cfg = normalizeConfig(configFor(c, c.offers, env, (c.hosts && c.hosts[0]) || ""));
  const d = detect(request, url, cfg);
  const country = countryFor(request, url, cfg);
  const verdict = (d.bot || d.skip || d.why === "off" || geoAllows(cfg.geos, country)) ? d : { bot: true, why: "geo" };
  const ua = request.headers.get("user-agent") || "";
  const device = deviceOf(ua);
  const seed = hashSeed((request.headers.get("cf-connecting-ip") || "") + "|" + ua);

  const firstHost = (c.hosts && c.hosts[0]) || "";
  const site = firstHost ? "https://" + firstHost + "/" : "";
  const safe = cfg.safeUrl ? cfg.safeUrl.replace(/\/+$/, "") + (cfg.safeEntry || "/") : site;

  let location = "", offerKey = "";
  if (verdict.bot) {
    location = safe || cfg.humanUrl || site;
  } else if (cfg.humanMode === "redirect") {
    const o = chooseOffer(cfg, { country, device, seed });
    if (o && o.url) { offerKey = o.key || ""; location = o.url; }
    if (!location) location = cfg.humanUrl || safe || site;
  } else {
    // assets / proxy: the hosted link cannot serve the site's files; send the visitor to the fallback
    // URL, or to the site's own host in assets mode. Never the safe origin (that is the bot page).
    location = cfg.humanUrl || site;
  }

  const cf = request.cf || {};
  const hit = verdict.skip || request.method !== "GET" ? null : {
    k: cfg.hitKey,
    h: url.hostname,
    v: verdict.bot ? "bot" : "human",
    w: verdict.why,
    p: ("/go/" + slug).slice(0, 300),
    g: country,
    ua: ua.slice(0, 400),
    o: cf.asOrganization || "",
    a: cf.asn || 0,
    t: cf.httpProtocol || "",
    r: (request.headers.get("referer") || "").slice(0, 300),
    f: offerKey,
  };

  return { location, status: location ? 302 : 404, verdict, country, offer: offerKey, hit };
}
