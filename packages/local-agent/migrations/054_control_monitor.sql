CREATE TABLE control_monitor_runs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 at TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('MANUAL','SCHEDULED')),
 initiator_user_id TEXT,
 policy_revision TEXT,
 status TEXT NOT NULL,
 report_json TEXT NOT NULL
);
CREATE INDEX idx_control_monitor_runs_at ON control_monitor_runs(at,id);
CREATE INDEX idx_audit_log_action_at ON audit_log(action,at);
