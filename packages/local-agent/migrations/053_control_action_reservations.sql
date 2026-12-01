-- Reservation journal: a grant is counted even when result is uncertain.
CREATE TABLE control_action_reservations (
 execution_id TEXT PRIMARY KEY,
 at TEXT NOT NULL,
 actor_user_id TEXT,
 correlation_id TEXT,
 action TEXT NOT NULL CHECK(action IN ('CAMPAIGN','VARIATION','DUPLICATE','PUBLISH','AGENT')),
 account_id TEXT NOT NULL,
 marketplace TEXT NOT NULL,
 listing_id TEXT,
 product_id TEXT,
 sku_id TEXT,
 category TEXT,
 campaign_ref TEXT,
 agent_key TEXT,
 increase_cents INTEGER NOT NULL CHECK(increase_cents>=0),
 policy_json TEXT NOT NULL
);
CREATE INDEX idx_control_reservation_time ON control_action_reservations(at);
CREATE INDEX idx_control_reservation_account_time ON control_action_reservations(account_id,at);
CREATE INDEX idx_control_reservation_campaign_time ON control_action_reservations(account_id,campaign_ref,at);
CREATE INDEX idx_control_reservation_listing_time ON control_action_reservations(account_id,listing_id,at);
CREATE INDEX idx_control_reservation_market_time ON control_action_reservations(marketplace,at);
