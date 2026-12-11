CREATE TABLE autonomous_context_notes (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 category TEXT NOT NULL CHECK(category IN ('GOAL','CONSTRAINT','OBSERVATION')),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 500),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 revision TEXT NOT NULL
);
CREATE INDEX autonomous_context_scope ON autonomous_context_notes(user_id,account_id,updated_at,id);
