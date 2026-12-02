CREATE TABLE director_collections (
 id TEXT PRIMARY KEY,
 plan_id TEXT NOT NULL REFERENCES director_plans(id),
 step_id TEXT NOT NULL UNIQUE REFERENCES director_plan_steps(id),
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 url TEXT NOT NULL,
 policy_revision TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('QUEUED','CLAIMED','RECONCILED','REVIEW')),
 created_at TEXT NOT NULL,
 claimed_at TEXT,
 finished_at TEXT,
 capture_key TEXT,
 snapshot_id TEXT,
 result_json TEXT,
 reason TEXT
);
CREATE INDEX director_collection_queue ON director_collections(user_id,status,created_at);
CREATE UNIQUE INDEX director_collection_one_claim ON director_collections(user_id) WHERE status='CLAIMED';
