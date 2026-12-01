CREATE TABLE ai_catalog_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 credential_id TEXT NOT NULL,
 credential_revision TEXT NOT NULL,
 provider TEXT NOT NULL,
 model TEXT NOT NULL,
 checked_at TEXT NOT NULL,
 status TEXT NOT NULL,
 latency_ms INTEGER,
 model_count INTEGER NOT NULL,
 free_count INTEGER NOT NULL
);
CREATE INDEX ai_catalog_history_recent ON ai_catalog_history(checked_at);
CREATE INDEX ai_catalog_history_credential ON ai_catalog_history(credential_id,credential_revision,checked_at);
CREATE TABLE ai_workspace_feedback (
 session_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 account_id TEXT NOT NULL,
 correction TEXT NOT NULL CHECK(correction IN ('MISSING_EVIDENCE','WRONG_METRIC','EXCESS_HYPOTHESES')),
 created_at TEXT NOT NULL,
 PRIMARY KEY(session_id,user_id)
);
CREATE INDEX ai_workspace_feedback_scope ON ai_workspace_feedback(account_id,user_id,created_at);
