CREATE TABLE autonomous_profiles (
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 revision TEXT NOT NULL,
 preferences_json TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(user_id,account_id)
);
CREATE TABLE autonomous_missions (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 definition_json TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 next_at TEXT NOT NULL,
 last_slot TEXT,
 pause_reason TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX autonomous_mission_due ON autonomous_missions(enabled,next_at,id);
CREATE TABLE autonomous_mission_batches (
 mission_id TEXT NOT NULL REFERENCES autonomous_missions(id),
 slot TEXT NOT NULL,
 request_id TEXT NOT NULL,
 plan_id TEXT NOT NULL UNIQUE REFERENCES director_plans(id),
 PRIMARY KEY(mission_id,slot,request_id)
);
