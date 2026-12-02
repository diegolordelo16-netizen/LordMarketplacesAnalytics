-- Only local, transactional analysis can be scheduled automatically.
ALTER TABLE director_plans ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 CHECK(automatic IN (0,1));
ALTER TABLE director_plans ADD COLUMN next_at TEXT;
ALTER TABLE director_plans ADD COLUMN pause_reason TEXT;
CREATE INDEX director_plan_due ON director_plans(automatic,status,next_at);
