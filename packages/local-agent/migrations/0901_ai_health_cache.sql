ALTER TABLE ai_provider_attempts ADD COLUMN quality TEXT NOT NULL DEFAULT 'NOT_EVALUATED' CHECK(quality IN ('NOT_EVALUATED','VALID','INVALID'));
CREATE TABLE ai_model_catalogs (
 credential_id TEXT PRIMARY KEY,
 credential_revision TEXT NOT NULL,
 checked_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('PENDING','OK','AUTH_ERROR','RATE_LIMIT','HTTP_ERROR','NETWORK','INVALID')),
 models_json TEXT NOT NULL,
 latency_ms INTEGER
);
CREATE TABLE ai_vision_response_cache (
 cache_key TEXT PRIMARY KEY,
 account_id TEXT NOT NULL,
 credential_id TEXT NOT NULL,
 credential_revision TEXT NOT NULL,
 model TEXT NOT NULL,
 diagnosis TEXT NOT NULL CHECK(diagnosis IN ('TABLE_LAYOUT_CHANGED','LABELS_CHANGED','CHART_ONLY','EMPTY_OR_LOADING','UNSUPPORTED_LAYOUT')),
 tokens_in INTEGER NOT NULL,
 tokens_out INTEGER NOT NULL,
 cost_usd REAL NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX ai_vision_response_cache_expiry ON ai_vision_response_cache(created_at);
CREATE TABLE ai_cache_savings (
 id TEXT PRIMARY KEY,
 at TEXT NOT NULL,
 account_id TEXT NOT NULL,
 credential_id TEXT,
 kind TEXT NOT NULL CHECK(kind IN ('EXACT_VISION','LAYOUT_MEMORY')),
 tokens_avoided INTEGER,
 estimated_usd REAL
);
CREATE INDEX ai_cache_savings_recent ON ai_cache_savings(at);
