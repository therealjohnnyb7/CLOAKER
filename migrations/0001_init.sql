-- Cloaker: campaigns, offers, hits (analytics), and the config KV is published from this database.
-- One campaign = one website (one or more hostnames) with a safe destination for crawlers and an
-- offer destination for real visitors. Day boundaries are UTC.

CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  hosts TEXT NOT NULL DEFAULT '[]',            -- JSON array of hostnames
  brand TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,          -- 0 = killswitch: everyone sees the real page
  safe_mode TEXT NOT NULL DEFAULT 'mirror',    -- mirror = proxy safe_url to crawlers | site = the site renders its own safe page
  safe_url TEXT NOT NULL DEFAULT '',           -- origin to mirror for crawlers
  safe_entry TEXT NOT NULL DEFAULT '',         -- path crawlers get for / (optional)
  human_mode TEXT NOT NULL DEFAULT 'redirect', -- redirect = 302 to an eligible offer | proxy = proxy human_url | assets = site's own content
  human_url TEXT NOT NULL DEFAULT '',          -- proxy target / fallback redirect
  geos TEXT NOT NULL DEFAULT '["*"]',          -- JSON array: countries allowed to see the offer ("*" = all)
  referer_hosts TEXT NOT NULL DEFAULT '["instagram.com","facebook.com"]',
  bypass_key TEXT NOT NULL,                    -- ?k=<key> shows the real page and is not logged
  hit_key TEXT NOT NULL UNIQUE,                -- authenticates /api/hit for this campaign
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER                           -- last time the config was written to KV
);

CREATE TABLE offers (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  geos TEXT NOT NULL DEFAULT '["*"]',          -- JSON array of country codes, or ["*"]
  devices TEXT NOT NULL DEFAULT '[]',          -- JSON array: ios, android, other; empty = everyone
  live INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 0,         -- lower runs first; same priority rotates per visitor
  UNIQUE (campaign_id, key)
);
CREATE INDEX offers_campaign ON offers (campaign_id, priority);

CREATE TABLE hits (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  day TEXT NOT NULL,
  host TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL,                       -- bot | human
  why TEXT NOT NULL DEFAULT '',                -- detector reason (ua, no-lang, http1, dc, geo, mobile, referer, ...)
  path TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  via TEXT NOT NULL DEFAULT '',                -- crawler family from the UA, when recognised
  org TEXT NOT NULL DEFAULT '',                -- AS organisation
  asn INTEGER,
  http TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  referer TEXT NOT NULL DEFAULT '',
  offer TEXT NOT NULL DEFAULT ''               -- offer key sent to a redirected human
);
CREATE INDEX hits_camp_day ON hits (campaign_id, day);
CREATE INDEX hits_camp_ts ON hits (campaign_id, ts);
