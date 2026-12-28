// Cloaker (cloaker.thejonbroadbent.com) — the central control panel for every cloaked site.
//
// Owns: campaign registry (D1), the config published to Workers KV for each hostname, the public hit-ingest
// endpoint the site Workers post to, and the admin UI + API. Signed in through the thejonbroadbent.com single
// sign-on (cookie jb_sso, SSO_SECRET).

import UI from "./ui.html";
import SITE_RUNTIME from "../runtime/cloaker.txt";
import { goRedirect } from "./go.js";
import { ssoUser, ssoLoginUrl, ssoLogoutUrl } from "./sso.js";
import * as store from "./store.js";

const json = (x, status = 200) => new Response(JSON.stringify(x), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

const SECURITY = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "strict-transport-security": "max-age=15552000",
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
const html = (s, status = 200) => new Response(s, { status, headers: SECURITY });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    try {
      // Public endpoints.
      if (p === "/api/health" && m === "GET") return json({ ok: true, at: new Date().toISOString() });
      if (p === "/api/hit" && m === "POST") {
        let body;
        try { body = await request.json(); } catch { return json({ error: "JSON body required." }, 400); }
        const r = await store.ingestHit(env, body);
        return r.error ? json(r, 400) : json({ ok: true });
      }
      // Hosted redirect link for sites with no cloaker Worker: /go/<slug> (public).
      const gm = p.match(/^\/go\/([a-z0-9-]+)\/?$/);
      if (gm && (m === "GET" || m === "HEAD")) {
        const r = await goRedirect(store, env, gm[1], request, url);
        if (!r) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
        if (r.hit) ctx.waitUntil(store.ingestHit(env, r.hit).catch((e) => console.error("go_hit", e.message)));
        if (!r.location) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
        return new Response(m === "HEAD" ? null : null, { status: 302, headers: { location: r.location, "cache-control": "no-store" } });
      }
      if (p === "/login" && m === "GET") return Response.redirect(ssoLoginUrl(url.origin + "/"), 302);
      if (p === "/logout" && m === "GET") return new Response(null, { status: 303, headers: { location: ssoLogoutUrl } });

      // Everything below needs a signed-in user.
      const user = await ssoUser(request, env.SSO_SECRET);
      if (!user) {
        if (p.startsWith("/api/")) return json({ error: "Sign in first." }, 401);
        return Response.redirect(ssoLoginUrl(request.url), 302);
      }

      const readBody = async () => {
        try { return await request.json(); } catch { return null; }
      };

      if ((p === "/" || p === "/index.html") && m === "GET") return html(UI);

      if (p === "/api/me" && m === "GET") {
        return json({ email: user.email, kvId: env.CLOAK_KV_ID || "", origin: env.PUBLIC_ORIGIN || store.DEFAULT_ORIGIN });
      }

      if (p === "/api/campaigns" && m === "GET") return json({ campaigns: await store.listCampaigns(env) });

      if (p === "/api/campaigns" && m === "POST") {
        const body = await readBody();
        if (!body) return json({ error: "JSON body required." }, 400);
        const r = await store.createCampaign(env, body);
        return r.error ? json({ error: r.error }, r.status || 400) : json({ campaign: r });
      }

      const cm = p.match(/^\/api\/campaigns\/([a-z0-9-]+)$/);
      if (cm) {
        const slug = cm[1];
        if (m === "GET") {
          const c = await store.getCampaign(env, slug);
          if (!c) return json({ error: "Campaign not found." }, 404);
          const attached = await store.attachStatus(env, c.hosts);
          return json({ campaign: { ...c, attached }, config: store.configFor(c, c.offers, env, c.hosts[0] || "") });
        }
        if (m === "PUT") {
          const body = await readBody();
          if (!body) return json({ error: "JSON body required." }, 400);
          const r = await store.updateCampaign(env, slug, body);
          return r.error ? json({ error: r.error }, r.status || 400) : json({ campaign: r });
        }
        if (m === "DELETE") {
          const r = await store.deleteCampaign(env, slug);
          return r.error ? json({ error: r.error }, r.status || 400) : json(r);
        }
      }

      const sm = p.match(/^\/api\/campaigns\/([a-z0-9-]+)\/stats$/);
      if (sm && m === "GET") {
        const r = await store.stats(env, sm[1], url.searchParams.get("days"));
        return r.error ? json({ error: r.error }, r.status || 400) : json(r);
      }

      const dm = p.match(/^\/api\/campaigns\/([a-z0-9-]+)\/deploy$/);
      if (dm && m === "POST") {
        const r = await store.deploy(env, dm[1], SITE_RUNTIME);
        if (r.error) return json({ error: r.error, hosts: r.hosts || [] }, r.status || 400);
        return json(r);
      }

      if (p === "/api/publish-all" && m === "POST") return json(await store.publishAll(env));

      return json({ error: "Not found." }, 404);
    } catch (e) {
      console.error(e.stack || e.message);
      return json({ error: "Server error: " + (e && e.message ? e.message : String(e)) }, 500);
    }
  },
};
