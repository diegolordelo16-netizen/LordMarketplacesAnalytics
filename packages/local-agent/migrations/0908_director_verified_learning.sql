CREATE TABLE director_verified_outcomes (
 id TEXT PRIMARY KEY,
 recommendation_id TEXT NOT NULL UNIQUE REFERENCES agent_recommendations(id),
 feedback_id TEXT NOT NULL UNIQUE REFERENCES human_feedback(id),
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 listing_id TEXT NOT NULL REFERENCES listings(id),
 plan_id TEXT NOT NULL REFERENCES director_plans(id),
 before_snapshot_id TEXT NOT NULL REFERENCES listing_snapshots(id),
 after_snapshot_id TEXT NOT NULL REFERENCES listing_snapshots(id),
 action_key TEXT NOT NULL,
 applied_at TEXT NOT NULL,
 metric TEXT NOT NULL,
 baseline_value REAL NOT NULL,
 after_value REAL NOT NULL,
 sample_size INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(account_id,listing_id,action_key,before_snapshot_id,after_snapshot_id)
);
