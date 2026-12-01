CREATE TABLE growth_ads_hourly (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 campaign_ref TEXT NOT NULL,
 period_start TEXT NOT NULL,
 period_end TEXT NOT NULL,
 reference TEXT NOT NULL,
 buckets_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id),
 revoked_at TEXT,
 revoked_by TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX idx_growth_ads_hourly_active ON growth_ads_hourly(account_id,campaign_ref,period_start,period_end) WHERE revoked_at IS NULL;
CREATE INDEX idx_growth_ads_detail_window ON capture_detail_snapshots(account_id,kind,captured_at,external_id);
CREATE INDEX idx_growth_ads_listing_window ON listing_snapshots(account_id,captured_at,listing_id);
