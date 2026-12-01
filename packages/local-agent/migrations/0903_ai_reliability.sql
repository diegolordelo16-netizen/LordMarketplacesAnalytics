ALTER TABLE ai_workspace_feedback ADD COLUMN detail_json TEXT;
CREATE TABLE ai_comparison_runs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 account_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 result_json TEXT NOT NULL
);
CREATE INDEX ai_comparison_scope ON ai_comparison_runs(user_id,account_id,created_at);
