// Thin cloaker Worker: classification, safe destination, geo targeting and offers all come from the campaign
// config in KV (published by cloaker.thejonbroadbent.com). Copy runtime/cloaker.js from the cloaker repo to
// src/cloaker.js, then fill in wrangler.jsonc.
import { cloak } from "./cloaker.js";

export default {
  fetch(request, env, ctx) {
    return cloak(request, env, ctx, {
      // humanMode "assets": real visitors get this Worker's static files (assets + ASSETS binding in wrangler.jsonc).
      // Not needed for redirect or proxy campaigns.
      onHuman: (req) => (env.ASSETS ? env.ASSETS.fetch(req) : new Response("Not found", { status: 404 })),
      // safeMode "site": a site that renders its own safe page (for example from code) supplies a handler here.
      // onSafe: (req, cfg) => new Response("..."),
    });
  },
};
