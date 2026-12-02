CREATE TABLE competitor_autonomous_jobs (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 own_product_id TEXT NOT NULL REFERENCES own_products(id) ON DELETE CASCADE,
 marketplaces_json TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('QUEUED','RUNNING','OBSERVED','NOT_VERIFIED','PAUSED')),
 cycles_remaining INTEGER NOT NULL CHECK(cycles_remaining BETWEEN 0 AND 30),
 interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 15 AND 43200),
 due_at TEXT NOT NULL,
 lease_hash TEXT,
 lease_until TEXT,
 result_json TEXT,
 requested_by TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX idx_comp_autonomous_due ON competitor_autonomous_jobs(status,due_at);
