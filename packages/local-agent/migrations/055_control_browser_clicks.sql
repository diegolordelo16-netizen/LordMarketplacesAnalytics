-- Final browser click is a separate, one-use authorization from an existing claim.
CREATE TABLE control_browser_clicks (
 execution_id TEXT PRIMARY KEY REFERENCES control_action_reservations(execution_id),
 at TEXT NOT NULL,
 actor_user_id TEXT NOT NULL,
 correlation_id TEXT,
 kind TEXT NOT NULL CHECK(kind IN ('CAMPAIGN','LISTING','PUBLISH'))
);
