-- One immutable export per successful existing queue cycle.
CREATE TABLE competitor_autosheets (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES competitor_autonomous_jobs(id) ON DELETE CASCADE,
  cycle_remaining INTEGER NOT NULL CHECK(cycle_remaining BETWEEN 0 AND 29),
  lease_hash TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  report_status TEXT NOT NULL CHECK(report_status IN ('generated','partial','blocked')),
  csv TEXT NOT NULL,
  UNIQUE(job_id, cycle_remaining),
  UNIQUE(job_id, lease_hash)
);
CREATE INDEX idx_competitor_autosheets_job ON competitor_autosheets(job_id, finished_at DESC, id DESC);
