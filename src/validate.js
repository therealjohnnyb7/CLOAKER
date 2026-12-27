// Validation + normalization for campaign and offer input. Pure functions, no bindings.

export const SAFE_MODES = ["mirror", "site"];
export const HUMAN_MODES = ["redirect", "proxy", "assets"];
export const DEVICES = ["ios", "android", "other"];
export const DEFAULT_REFERERS = ["instagram.com", "facebook.com"];

export function randomHex(bytes = 12) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function slugify(s) {
  return String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function normalizeHost(h) {
  return String(h || "").trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

export function parseList(v) {
  if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
  return String(v ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}

const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const COUNTRY_RE = /^[A-Z]{2}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

function validUrl(s) {
  try { const u = new URL(s); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}
function urlError(label, s) {
  if (!validUrl(s)) return `${label} must be a full http(s) URL.`;
  return null;
}

function normGeos(v) {
  const g = parseList(v).map((x) => x.toUpperCase());
  if (!g.length || g.includes("*")) return ["*"];
  return [...new Set(g)];
}
function normReferers(v) {
  const r = parseList(v).map((x) => x.toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "")).filter(Boolean);
  return r.length ? [...new Set(r)] : [...DEFAULT_REFERERS];
}

// Validates a full campaign object (already merged with existing values on update) plus its offers.
// Returns { error } or { value: { campaign, offers } }.
export function validateCampaign(input) {
  const b = input || {};
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) return { error: "Name is required." };

  const slug = slugify(b.slug || name);
  if (!SLUG_RE.test(slug)) return { error: "Slug must be 2-40 characters: lowercase letters, numbers and dashes." };

  const hosts = [...new Set(parseList(b.hosts).map(normalizeHost).filter(Boolean))];
  if (!hosts.length) return { error: "Add at least one domain (one per line)." };
  const badHost = hosts.find((h) => !HOST_RE.test(h));
  if (badHost) return { error: `"${badHost}" is not a valid domain.` };

  const brand = String(b.brand ?? "").trim().slice(0, 80);
  const notes = String(b.notes ?? "").trim().slice(0, 500);
  const enabled = b.enabled !== false && b.enabled !== "false";

  const safeMode = SAFE_MODES.includes(b.safeMode) ? b.safeMode : "mirror";
  const safeUrl = String(b.safeUrl ?? "").trim().replace(/\/+$/, "");
  const safeEntry = String(b.safeEntry ?? "").trim();
  if (safeMode === "mirror") {
    if (!safeUrl) return { error: "Safe destination: enter the origin URL that crawlers should see." };
    const e = urlError("Safe destination", safeUrl);
    if (e) return { error: e };
  } else if (safeUrl && urlError("Safe destination", safeUrl)) {
    return { error: urlError("Safe destination", safeUrl) };
  }
  if (safeEntry && !safeEntry.startsWith("/")) return { error: "Bot entry path must start with /." };

  const humanMode = HUMAN_MODES.includes(b.humanMode) ? b.humanMode : "redirect";
  const humanUrl = String(b.humanUrl ?? "").trim();
  if ((humanMode === "proxy" || (humanMode !== "assets" && humanUrl)) && humanUrl) {
    const e = urlError("Offer destination URL", humanUrl);
    if (e) return { error: e };
  }
  if (humanMode === "proxy" && !humanUrl) return { error: "Offer destination (proxy): enter the page URL visitors should see." };

  const geos = normGeos(b.geos);
  const badGeo = geos.find((g) => g !== "*" && !COUNTRY_RE.test(g));
  if (badGeo) return { error: `Geo "${badGeo}" must be a two-letter country code (e.g. US, GB) or *.` };

  const refererHosts = normReferers(b.refererHosts);

  let bypassKey = String(b.bypassKey ?? "").trim();
  if (bypassKey && !/^[a-zA-Z0-9_-]{8,64}$/.test(bypassKey)) return { error: "Bypass key must be 8-64 letters, numbers, - or _." };
  if (!bypassKey) bypassKey = randomHex(10);

  // Offers
  const rawOffers = Array.isArray(b.offers) ? b.offers : [];
  if (rawOffers.length > 100) return { error: "Too many offers (max 100)." };
  const offers = [];
  const keys = new Set();
  for (let i = 0; i < rawOffers.length; i++) {
    const o = rawOffers[i] || {};
    const key = String(o.key ?? "").trim().toLowerCase();
    if (!key) return { error: `Offer ${i + 1}: key is required.` };
    if (!KEY_RE.test(key)) return { error: `Offer "${key}": key must be lowercase letters, numbers and dashes.` };
    if (keys.has(key)) return { error: `Offer "${key}" appears twice.` };
    keys.add(key);
    const title = String(o.title ?? "").trim().slice(0, 120);
    const url = String(o.url ?? "").trim();
    const oe = urlError(`Offer "${key}" URL`, url);
    if (oe) return { error: oe };
    const ogeos = normGeos(o.geos);
    const bad = ogeos.find((g) => g !== "*" && !COUNTRY_RE.test(g));
    if (bad) return { error: `Offer "${key}": geo "${bad}" must be a two-letter country code or *.` };
    const devices = [...new Set(parseList(o.devices).map((d) => d.toLowerCase()))];
    const badDev = devices.find((d) => !DEVICES.includes(d));
    if (badDev) return { error: `Offer "${key}": device "${badDev}" must be ios, android or other.` };
    const priority = Number.isFinite(Number(o.priority)) ? Math.max(0, Math.min(999, Math.round(Number(o.priority)))) : 0;
    offers.push({ key, title, url, geos: ogeos, devices, live: o.live !== false && o.live !== "false", priority });
  }

  return {
    value: {
      campaign: { slug, name, hosts, brand, notes, enabled, safeMode, safeUrl, safeEntry, humanMode, humanUrl, geos, refererHosts, bypassKey },
      offers,
    },
  };
}
