-- One-click deploy: remember the Worker script name, when it was last deployed successfully, and the last
-- deploy result (JSON: script, hosts[{host,zone,ok,error}], error).
ALTER TABLE campaigns ADD COLUMN deploy_script TEXT NOT NULL DEFAULT '';
ALTER TABLE campaigns ADD COLUMN deployed_at INTEGER;
ALTER TABLE campaigns ADD COLUMN deploy_info TEXT NOT NULL DEFAULT '';
