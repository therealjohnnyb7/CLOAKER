-- Seed the three existing cloaked sites into the registry. Idempotent (INSERT OR IGNORE on slug).
-- Config is published to KV afterwards with POST /api/publish-all (or any save in the UI).
-- ts values are ms since epoch.

INSERT OR IGNORE INTO campaigns (slug, name, hosts, brand, notes, enabled, safe_mode, safe_url, safe_entry, human_mode, human_url, geos, referer_hosts, bypass_key, hit_key, created_at, updated_at)
VALUES
('onwardhealth', 'Onward Health', '["onwardhealth.shop","www.onwardhealth.shop"]', 'Onward',
 'Quiz funnel. Bots get a mirror of origin.onwardhealth.shop (the vanilla guide); visitors get the quiz.',
 1, 'mirror', 'https://origin.onwardhealth.shop', '', 'assets', '', '["*"]', '["instagram.com","facebook.com"]',
 '4f1a9c02b7d3e65810aa55c1', 'c71e0a4d9b2f8361a5d0e4b27c9f13aa', unixepoch() * 1000, unixepoch() * 1000),
('usamembers', 'USA Members', '["usamembers.shop"]', 'USA Members',
 'Quiz funnel. Bots get a mirror of origin.usamembers.shop.',
 1, 'mirror', 'https://origin.usamembers.shop', '', 'assets', '', '["*"]', '["instagram.com","facebook.com"]',
 '9b3e7f15c0d4a26811bb66d2', 'd82f1b5e0c3a9472b6e1f5c38d0a24bb', unixepoch() * 1000, unixepoch() * 1000),
('shadowrewards', 'Shadow Rewards', '["shadowrewards.shop","www.shadowrewards.shop","rewards.shadowhands.shop","www.rewards.shadowhands.shop"]', 'Shadow Rewards',
 'Offer router with its own D1 caps + postbacks. Renders its own safe pages (book/offers). Routing fields are mirrored here; presentation copy still lives in SHADOW_REWARDS/src/offers.js.',
 1, 'site', '', '', 'assets', '', '["*"]', '["instagram.com","facebook.com"]',
 'e4a8c26b1f9d305722cc77e3', 'f93a2c6f1d4b0583c7f2a6d49e1b35cc', unixepoch() * 1000, unixepoch() * 1000);

-- Shadow Rewards offers: key, title, tracker URL (linkthem, aff_id 201568), geos, devices, live, priority.
INSERT OR IGNORE INTO offers (campaign_id, key, title, url, geos, devices, live, priority) VALUES
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'ai-quiz', 'Find your AI side hustle', 'https://linkthem.net/?offer_id=5188&aff_id=201568', '["US"]', '[]', 1, 10),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-amazon', 'Find Amazon jobs near you', 'https://linkthem.net/?offer_id=971&aff_id=201568', '["US","GB","CA","AU"]', '[]', 1, 20),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'rewards-app', 'Play games. Get gift cards.', 'https://linkthem.net/?offer_id=2691&aff_id=201568', '["US","GB","CA","AU"]', '["ios"]', 1, 30),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'rewards-app-eu', 'Play games. Get gift cards.', 'https://linkthem.net/?offer_id=5022&aff_id=201568', '["ES","FR","IT"]', '["ios"]', 1, 40),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'reward-apple', 'Work for a $750 Apple Cash reward', 'https://linkthem.net/?offer_id=4676&aff_id=201568', '["US","GB","CA","AU"]', '[]', 1, 50),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global', 'Find AI jobs near you', 'https://linkthem.net/?offer_id=4739&aff_id=201568', '["*"]', '[]', 1, 60),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global-amazon', 'Find Amazon jobs near you', 'https://linkthem.net/?offer_id=4487&aff_id=201568', '["*"]', '[]', 1, 70),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global-tiktok', 'Find TikTok jobs near you', 'https://linkthem.net/?offer_id=4124&aff_id=201568', '["*"]', '[]', 1, 70),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global-netflix', 'Find Netflix jobs near you', 'https://linkthem.net/?offer_id=4010&aff_id=201568', '["*"]', '[]', 1, 70),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global-spotify', 'Find Spotify jobs near you', 'https://linkthem.net/?offer_id=4123&aff_id=201568', '["*"]', '[]', 1, 70),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-global-home', 'Find work-from-home jobs near you', 'https://linkthem.net/?offer_id=4489&aff_id=201568', '["*"]', '[]', 1, 70),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-us-tiktok', 'Find TikTok jobs near you', 'https://linkthem.net/?offer_id=4087&aff_id=201568', '["US"]', '[]', 1, 80),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'jobs-us-netflix', 'Find Netflix jobs near you', 'https://linkthem.net/?offer_id=4088&aff_id=201568', '["US"]', '[]', 1, 80),
((SELECT id FROM campaigns WHERE slug='shadowrewards'), 'ai-agent', 'An AI that does your tasks', 'https://linkthem.net/?offer_id=5225&aff_id=201568', '["*"]', '[]', 0, 90);
