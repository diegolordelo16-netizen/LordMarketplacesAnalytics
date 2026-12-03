CREATE TABLE competitor_store_batches (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  cycles INTEGER NOT NULL CHECK(cycles BETWEEN 1 AND 30),
  truncated INTEGER NOT NULL CHECK(truncated IN (0,1))
);
CREATE INDEX idx_competitor_store_batches_owner ON competitor_store_batches(account_id,requested_by,created_at);

CREATE TABLE competitor_store_batch_members (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES competitor_store_batches(id) ON DELETE CASCADE,
  job_id TEXT UNIQUE REFERENCES competitor_autonomous_jobs(id) ON DELETE SET NULL,
  own_product_id TEXT NOT NULL,
  listing_code TEXT,
  title TEXT NOT NULL,
  marketplace TEXT NOT NULL,
  excluded INTEGER NOT NULL CHECK(excluded IN (0,1)),
  UNIQUE(batch_id, own_product_id)
);

CREATE TABLE competitor_store_batch_outcomes (
  member_id TEXT NOT NULL REFERENCES competitor_store_batch_members(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK(round BETWEEN 1 AND 30),
  result TEXT NOT NULL CHECK(result IN ('saved','not_verified','no_snapshot')),
  report_id TEXT REFERENCES competitor_autosheets(id) ON DELETE SET NULL,
  observed_at TEXT NOT NULL,
  PRIMARY KEY(member_id, round)
);

CREATE TABLE competitor_store_batch_reports (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES competitor_store_batches(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK(round BETWEEN 1 AND 30),
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('generated','partial','blocked')),
  snapshots INTEGER NOT NULL,
  csv TEXT NOT NULL,
  UNIQUE(batch_id, round)
);
