// D1 persistence, KV config publishing, hit ingest and analytics queries.

import { validateCampaign, slugify, randomHex } from "./validate.js";
import { viaOf } from "./via.js";
import { deployCampaign, removeWorker, attachedHosts } from "./deploy.js";

export const DEFAULT_ORIGIN = "https://cloaker.thejonbroadbent.com";

const j = (s, d) => { try { const v = JSON.parse(s); return v ?? d; } catch { return d; } };

function shapeCampaign(r) {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    hosts: j(r.hosts, []),
    brand: r.brand,
    notes: r.notes,
    enabled: !!r.enabled,
    safeMode: r.safe_mode,
    safeUrl: r.safe_url,
    safeEntry: r.safe_entry,
    humanMode: r.human_mode,
    humanUrl: r.human_url,
    geos: j(r.geos, ["*"]),
    refererHosts: j(r.referer_hosts, []),
    bypassKey: r.bypass_key,
    hitKey: r.hit_key,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    publishedAt: r.published_at,
    deployScript: r.deploy_script || "",
    deployedAt: r.deployed_at || null,
    deployInfo: j(r.deploy_info, null),
  };
}

function shapeOffer(r) {
  return { key: r.key, title: r.title, url: r.url, geos: j(r.geos, ["*"]), devices: j(r.devices, []), live: !!r.live, priority: r.priority };
}

export function configFor(c, offers, env, host) {
  return {
    v: 1,
    slug: c.slug,
    host,
    brand: c.brand,
    enabled: c.enabled,
    key: c.bypassKey,
    publicHosts: c.hosts,
    refererHosts: c.refererHosts,
    geos: c.geos,
    safeMode: c.safeMode,
    safeUrl: c.safeUrl,
    safeEntry: c.safeEntry,
    humanMode: c.humanMode,
    humanUrl: c.humanUrl,
    offers: offers.map((o) => ({ key: o.key, title: o.title, url: o.url, geos: o.geos, devices: o.devices, live: o.live, priority: o.priority })),
    hitUrl: String(env.PUBLIC_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, "") + "/api/hit",
    hitKey: c.hitKey,
  };
}

// Write the campaign config to KV under each hostname; remove KV keys for hosts that were dropped.
export async function publish(env, campaign, offers, previousHosts = []) {
  const hosts = campaign.hosts || [];
  let ok = true;
  for (const h of hosts) {
    try {
      await env.CLOAK_KV.put(h, JSON.stringify(configFor(campaign, offers, env, h)));
    } catch (e) {
      ok = false;
      console.error("kv_put", h, e.message);
    }
  }
  for (const h of previousHosts || []) {
    if (hosts.includes(h)) continue;
    try { await env.CLOAK_KV.delete(h); } catch (e) { ok = false; console.error("kv_delete", h, e.message); }
  }
  if (ok) {
    const at = Date.now();
    try { await env.DB.prepare("UPDATE campaigns SET published_at = ? WHERE id = ?").bind(at, campaign.id).run(); campaign.publishedAt = at; } catch (e) { /* published_at is informational */ }
  }
  return ok;
}

export async function listCampaigns(env) {
  const { results: rows } = await env.DB.prepare(
    "SELECT c.*, (SELECT COUNT(*) FROM offers o WHERE o.campaign_id = c.id) AS offers_count FROM campaigns c ORDER BY c.name COLLATE NOCASE"
  ).all();
  const since = Date.now() - 864e5;
  const { results: stats } = await env.DB.prepare(
    "SELECT campaign_id, SUM(verdict = 'bot') AS bot, SUM(verdict = 'human') AS human FROM hits WHERE ts >= ? GROUP BY campaign_id"
  ).bind(since).all();
  const byId = new Map(stats.map((s) => [s.campaign_id, s]));
  return rows.map((r) => ({ ...shapeCampaign(r), offersCount: r.offers_count, stats24: { bot: byId.get(r.id)?.bot || 0, human: byId.get(r.id)?.human || 0 } }));
}

export async function getCampaign(env, slug) {
  const r = await env.DB.prepare("SELECT * FROM campaigns WHERE slug = ?").bind(slug).first();
  if (!r) return null;
  const { results: offers } = await env.DB.prepare("SELECT * FROM offers WHERE campaign_id = ? ORDER BY priority, id").bind(r.id).all();
  return { ...shapeCampaign(r), offers: offers.map(shapeOffer) };
}

async function insertOffers(env, campaignId, offers) {
  if (!offers.length) return;
  const stmts = offers.map((o) => env.DB.prepare(
    "INSERT INTO offers (campaign_id, key, title, url, geos, devices, live, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(campaignId, o.key, o.title, o.url, JSON.stringify(o.geos), JSON.stringify(o.devices), o.live ? 1 : 0, o.priority));
  await env.DB.batch(stmts);
}

export async function createCampaign(env, body) {
  const input = { ...body, slug: slugify(body.slug || body.name || "") };
  const v = validateCampaign(input);
  if (v.error) return { error: v.error, status: 400 };
  const c = v.value.campaign;
  const exists = await env.DB.prepare("SELECT id FROM campaigns WHERE slug = ?").bind(c.slug).first();
  if (exists) return { error: `A campaign with slug "${c.slug}" already exists.`, status: 409 };
  const now = Date.now();
  const hitKey = randomHex(12);
  const res = await env.DB.prepare(
    `INSERT INTO campaigns (slug, name, hosts, brand, notes, enabled, safe_mode, safe_url, safe_entry, human_mode, human_url, geos, referer_hosts, bypass_key, hit_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    c.slug, c.name, JSON.stringify(c.hosts), c.brand, c.notes, c.enabled ? 1 : 0,
    c.safeMode, c.safeUrl, c.safeEntry, c.humanMode, c.humanUrl,
    JSON.stringify(c.geos), JSON.stringify(c.refererHosts), c.bypassKey, hitKey, now, now
  ).run();
  const id = res.meta.last_row_id;
  await insertOffers(env, id, v.value.offers);
  const saved = await getCampaign(env, c.slug);
  const published = await publish(env, saved, saved.offers, []);
  return { ...saved, published };
}

const UPDATABLE = ["name", "hosts", "brand", "notes", "enabled", "safeMode", "safeUrl", "safeEntry", "humanMode", "humanUrl", "geos", "refererHosts", "bypassKey"];

export async function updateCampaign(env, slug, body) {
  const existing = await getCampaign(env, slug);
  if (!existing) return { error: "Campaign not found.", status: 404 };
  const merged = { ...existing };
  for (const k of UPDATABLE) if (body[k] !== undefined) merged[k] = body[k];
  if (body.offers !== undefined) merged.offers = Array.isArray(body.offers) ? body.offers : [];
  const v = validateCampaign(merged);
  if (v.error) return { error: v.error, status: 400 };
  const c = v.value.campaign;
  const now = Date.now();
  await env.DB.prepare(
    `UPDATE campaigns SET name=?, hosts=?, brand=?, notes=?, enabled=?, safe_mode=?, safe_url=?, safe_entry=?, human_mode=?, human_url=?, geos=?, referer_hosts=?, bypass_key=?, updated_at=? WHERE id=?`
  ).bind(
    c.name, JSON.stringify(c.hosts), c.brand, c.notes, c.enabled ? 1 : 0,
    c.safeMode, c.safeUrl, c.safeEntry, c.humanMode, c.humanUrl,
    JSON.stringify(c.geos), JSON.stringify(c.refererHosts), c.bypassKey, now, existing.id
  ).run();
  await env.DB.prepare("DELETE FROM offers WHERE campaign_id = ?").bind(existing.id).run();
  await insertOffers(env, existing.id, v.value.offers);
  const saved = await getCampaign(env, slug);
  const published = await publish(env, saved, saved.offers, existing.hosts);
  return { ...saved, published };
}

export async function deleteCampaign(env, slug) {
  const existing = await getCampaign(env, slug);
  if (!existing) return { error: "Campaign not found.", status: 404 };
  let cleanup = null;
  if (existing.deployScript || existing.deployedAt) {
    try { cleanup = await removeWorker(env, existing); } catch (e) { cleanup = { ok: false, errors: [e.message] }; }
  }
  await env.DB.prepare("DELETE FROM offers WHERE campaign_id = ?").bind(existing.id).run();
  await env.DB.prepare("DELETE FROM hits WHERE campaign_id = ?").bind(existing.id).run();
  await env.DB.prepare("DELETE FROM campaigns WHERE id = ?").bind(existing.id).run();
  for (const h of existing.hosts) {
    try { await env.CLOAK_KV.delete(h); } catch (e) { console.error("kv_delete", h, e.message); }
  }
  return { ok: true, slug, cleanup };
}

// For the campaign page: which Worker currently serves each host (best effort, null if CF is unavailable).
export async function attachStatus(env, hosts) {
  return attachedHosts(env, hosts);
}

// One-click deploy: publish the config to KV first (so the new Worker has it immediately), upload the
// templated Worker, attach every hostname, and record the result on the campaign.
export async function deploy(env, slug, runtimeSource) {
  const c = await getCampaign(env, slug);
  if (!c) return { error: "Campaign not found.", status: 404 };
  const published = await publish(env, c, c.offers, []);
  const r = await deployCampaign(env, c, runtimeSource);
  if (r.error) {
    await env.DB.prepare("UPDATE campaigns SET deploy_script = ?, deploy_info = ? WHERE id = ?")
      .bind(r.script || c.deployScript || "", JSON.stringify({ ok: false, error: r.error, script: r.script || "", hosts: r.hosts || [], at: Date.now() }), c.id).run();
    return { ...r, published };
  }
  await env.DB.prepare("UPDATE campaigns SET deploy_script = ?, deployed_at = CASE WHEN ? THEN ? ELSE deployed_at END, deploy_info = ? WHERE id = ?")
    .bind(r.script, r.ok ? 1 : 0, Date.now(), JSON.stringify({ ...r, at: Date.now() }), c.id).run();
  const saved = await getCampaign(env, slug);
  return { ...r, published, campaign: saved };
}

export async function publishAll(env) {
  const { results: rows } = await env.DB.prepare("SELECT slug FROM campaigns ORDER BY id").all();
  let n = 0;
  for (const r of rows) {
    const c = await getCampaign(env, r.slug);
    if (!c) continue;
    if (await publish(env, c, c.offers, [])) n++;
  }
  return { campaigns: n };
}

// ---------- hits ----------

export async function ingestHit(env, payload) {
  const k = String(payload.k || "");
  if (!k) return { error: "missing key" };
  const c = await env.DB.prepare("SELECT id FROM campaigns WHERE hit_key = ?").bind(k).first();
  if (!c) return { error: "unknown key" };
  const ts = Date.now();
  const day = new Date(ts).toISOString().slice(0, 10);
  const verdict = payload.v === "bot" ? "bot" : "human";
  const ua = String(payload.ua || "").slice(0, 400);
  await env.DB.prepare(
    "INSERT INTO hits (campaign_id, ts, day, host, verdict, why, path, country, via, org, asn, http, ua, referer, offer) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    c.id, ts, day,
    String(payload.h || "").slice(0, 120).toLowerCase(),
    verdict,
    String(payload.w || "").slice(0, 40),
    String(payload.p || "").slice(0, 300),
    String(payload.g || "").toUpperCase().slice(0, 2),
    viaOf(ua),
    String(payload.o || "").slice(0, 80),
    Number(payload.a) || 0,
    String(payload.t || "").slice(0, 12),
    ua,
    String(payload.r || "").slice(0, 300),
    String(payload.f || "").slice(0, 40)
  ).run();
  return { ok: true };
}

const dayStr = (ms) => new Date(ms).toISOString().slice(0, 10);

export async function stats(env, slug, daysParam) {
  const c = await env.DB.prepare("SELECT id, name, slug FROM campaigns WHERE slug = ?").bind(slug).first();
  if (!c) return { error: "Campaign not found.", status: 404 };
  const days = Math.max(1, Math.min(90, parseInt(daysParam || "14", 10) || 14));
  const today = Date.now();
  const start = Date.parse(dayStr(today - (days - 1) * 864e5) + "T00:00:00Z");
  const db = env.DB;

  const { results: byDayRows } = await db.prepare(
    "SELECT day, SUM(verdict = 'bot') AS bot, SUM(verdict = 'human') AS human, COUNT(*) AS total FROM hits WHERE campaign_id = ? AND ts >= ? GROUP BY day ORDER BY day"
  ).bind(c.id, start).all();
  const byDayMap = new Map(byDayRows.map((r) => [r.day, r]));
  const byDay = [];
  for (let i = 0; i < days; i++) {
    const d = dayStr(start + i * 864e5);
    const r = byDayMap.get(d);
    byDay.push({ day: d, bot: r?.bot || 0, human: r?.human || 0 });
  }
  const bot = byDay.reduce((a, x) => a + x.bot, 0);
  const human = byDay.reduce((a, x) => a + x.human, 0);

  const top = async (sql, binds) => (await db.prepare(sql).bind(...binds).all()).results;
  const [via, why, org, country, offer, recent] = await Promise.all([
    top("SELECT via, COUNT(*) AS n FROM hits WHERE campaign_id = ? AND ts >= ? AND verdict = 'bot' AND via <> '' GROUP BY via ORDER BY n DESC LIMIT 12", [c.id, start]),
    top("SELECT why, COUNT(*) AS n FROM hits WHERE campaign_id = ? AND ts >= ? AND verdict = 'bot' GROUP BY why ORDER BY n DESC LIMIT 16", [c.id, start]),
    top("SELECT org, COUNT(*) AS n FROM hits WHERE campaign_id = ? AND ts >= ? AND verdict = 'bot' AND org <> '' GROUP BY org ORDER BY n DESC LIMIT 10", [c.id, start]),
    top("SELECT country, COUNT(*) AS n FROM hits WHERE campaign_id = ? AND ts >= ? AND country <> '' GROUP BY country ORDER BY n DESC LIMIT 12", [c.id, start]),
    top("SELECT offer, COUNT(*) AS n FROM hits WHERE campaign_id = ? AND ts >= ? AND offer <> '' GROUP BY offer ORDER BY n DESC LIMIT 12", [c.id, start]),
    top("SELECT ts, verdict, why, via, country, path, offer, org, ua FROM hits WHERE campaign_id = ? ORDER BY ts DESC LIMIT 60", [c.id]),
  ]);

  return {
    campaign: c.slug,
    days,
    since: dayStr(start),
    totals: { bot, human, total: bot + human, botShare: bot + human ? +(bot / (bot + human)).toFixed(3) : null },
    byDay,
    topVia: via,
    topWhy: why,
    topOrg: org,
    topCountry: country,
    topOffer: offer,
    recent,
  };
}
