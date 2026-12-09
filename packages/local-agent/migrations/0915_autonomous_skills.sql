CREATE TABLE autonomous_custom_skills (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 365),
 cadence_minutes INTEGER NOT NULL CHECK(cadence_minutes BETWEEN 60 AND 43200),
 revision TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX autonomous_skills_scope ON autonomous_custom_skills(user_id,account_id,updated_at,id);
