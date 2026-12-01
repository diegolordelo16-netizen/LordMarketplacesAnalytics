CREATE TABLE growth_market_research (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 topic TEXT NOT NULL,
 topic_key TEXT NOT NULL,
 marketplace TEXT NOT NULL CHECK(marketplace IN ('mercado_livre','shopee','amazon')),
 method TEXT NOT NULL,
 period_start TEXT NOT NULL,
 period_end TEXT NOT NULL,
 evidence_ref TEXT NOT NULL,
 metrics_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 revoked_at TEXT,
 revoked_by TEXT REFERENCES users(id),
 revoke_reason TEXT
);
CREATE UNIQUE INDEX idx_growth_market_research_active ON growth_market_research(account_id,topic_key,marketplace,method,period_start,period_end) WHERE revoked_at IS NULL;
CREATE INDEX idx_growth_market_research_window ON growth_market_research(account_id,period_end,period_start);
CREATE INDEX idx_growth_public_observation_window ON competitor_public_search_observations(account_id,observed_at,own_product_id,marketplace,candidate_id);
CREATE INDEX idx_growth_serp_snapshot_window ON search_snapshots(account_id,marketplace,captured_at,id);
CREATE INDEX idx_growth_serp_position ON search_results(snapshot_id,position);
