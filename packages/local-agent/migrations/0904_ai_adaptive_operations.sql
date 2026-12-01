CREATE TABLE ai_benchmark_schedules (
 id TEXT PRIMARY KEY,
 credential_id TEXT NOT NULL,
 credential_revision TEXT NOT NULL,
 model TEXT NOT NULL,
 task TEXT NOT NULL CHECK(task IN ('arithmetic','extraction','missing','vision')),
 interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 15 AND 10080),
 owner_id TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 next_at TEXT NOT NULL,
 last_at TEXT,
 last_status TEXT,
 UNIQUE(credential_id,credential_revision,model,task)
);
CREATE INDEX ai_benchmark_due ON ai_benchmark_schedules(enabled,next_at);
