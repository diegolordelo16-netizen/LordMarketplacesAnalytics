CREATE TABLE cockpit_benchmark_jobs (
  id TEXT PRIMARY KEY,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product TEXT NOT NULL,
  brand TEXT NOT NULL,
  own_url TEXT,
  status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed')),
  created_at TEXT NOT NULL,
  lease_hash TEXT,
  lease_until TEXT,
  result_json TEXT,
  error TEXT
);
CREATE INDEX idx_cockpit_benchmark_owner ON cockpit_benchmark_jobs(requested_by,status);
