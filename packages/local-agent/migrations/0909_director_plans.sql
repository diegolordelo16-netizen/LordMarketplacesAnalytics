CREATE TABLE director_policies (
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 revision TEXT NOT NULL,
 policy_json TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(user_id,account_id)
);
CREATE TABLE director_plans (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 request_id TEXT NOT NULL,
 request_json TEXT NOT NULL,
 policy_revision TEXT NOT NULL,
 agents_json TEXT NOT NULL,
 days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 365),
 status TEXT NOT NULL CHECK(status IN ('PENDING','COMPLETED','CANCELLED')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(user_id,account_id,request_id)
);
CREATE TABLE director_plan_steps (
 id TEXT PRIMARY KEY,
 plan_id TEXT NOT NULL REFERENCES director_plans(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 9),
 listing_id TEXT NOT NULL,
 depends_on TEXT REFERENCES director_plan_steps(id),
 status TEXT NOT NULL CHECK(status IN ('PENDING','COMPLETED')),
 result_json TEXT,
 completed_at TEXT,
 UNIQUE(plan_id,position), UNIQUE(plan_id,listing_id)
);
CREATE INDEX director_plan_owner ON director_plans(user_id,account_id,created_at);
