CREATE TABLE growth_discount_evidence (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 listing_id TEXT NOT NULL REFERENCES listings(id),
 period_start TEXT NOT NULL,
 period_end TEXT NOT NULL,
 reference TEXT NOT NULL,
 created_at TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 revoked_at TEXT,
 revoked_by TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX idx_growth_discount_active ON growth_discount_evidence(account_id,listing_id,period_start,period_end) WHERE revoked_at IS NULL;
CREATE INDEX idx_growth_competitor_price_window ON competitor_monitoring_points(relation_id,captured_at,id);
CREATE INDEX idx_growth_profit_window ON realized_profit_snapshots(account_id,period_start,period_end,listing_id);
