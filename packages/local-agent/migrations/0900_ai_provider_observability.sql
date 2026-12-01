CREATE TABLE ai_provider_attempts (
 id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL,
 credential_id TEXT NOT NULL,
 credential_revision TEXT NOT NULL,
 provider TEXT NOT NULL,
 model TEXT NOT NULL,
 task TEXT NOT NULL,
 modality TEXT NOT NULL CHECK(modality IN ('TEXT','VISION')),
 account_id TEXT,
 attempt INTEGER NOT NULL CHECK(attempt >= 1),
 started_at TEXT NOT NULL,
 finished_at TEXT,
 status TEXT NOT NULL CHECK(status IN ('PENDING','OK','RATE_LIMIT','QUOTA','NO_KEY','HTTP_ERROR','EMPTY_RESPONSE','NETWORK')),
 tokens_in INTEGER NOT NULL CHECK(tokens_in >= 0),
 tokens_out INTEGER NOT NULL CHECK(tokens_out >= 0),
 cost_usd REAL NOT NULL CHECK(cost_usd >= 0),
 estimated INTEGER NOT NULL CHECK(estimated IN (0,1)),
 latency_ms INTEGER,
 UNIQUE(request_id,attempt)
);
CREATE INDEX ai_provider_attempts_recent ON ai_provider_attempts(started_at);
CREATE INDEX ai_provider_attempts_credential ON ai_provider_attempts(credential_id,started_at);
CREATE INDEX ai_provider_attempts_learning ON ai_provider_attempts(credential_id,credential_revision,task,modality,model,started_at);
CREATE TABLE ai_provider_routing_events (
 id INTEGER PRIMARY KEY,
 request_id TEXT NOT NULL,
 at TEXT NOT NULL,
 credential_id TEXT,
 task TEXT NOT NULL,
 reason TEXT NOT NULL
);
CREATE INDEX ai_provider_routing_events_recent ON ai_provider_routing_events(at);
