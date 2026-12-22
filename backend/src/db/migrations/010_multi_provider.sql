ALTER TABLE usage ADD COLUMN provider_id TEXT;
ALTER TABLE usage ADD COLUMN provider_model TEXT;

CREATE TABLE IF NOT EXISTS provider_events (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'fallback', 'circuit_open', 'circuit_closed', 'skipped')),
  category TEXT,
  status_code INTEGER,
  error_message TEXT,
  model_id TEXT,
  latency_ms INTEGER,
  retry_after_ms INTEGER,
  input_tokens INTEGER,
  output_tokens INTEGER,
  quota_json TEXT,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  correlation_id TEXT,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_provider_events_provider_time ON provider_events(provider_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_events_outcome_time ON provider_events(outcome, occurred_at DESC);

CREATE TABLE IF NOT EXISTS provider_circuits (
  provider_id TEXT PRIMARY KEY,
  open_until INTEGER NOT NULL,
  failures INTEGER NOT NULL CHECK (failures >= 1),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS provider_budget_reservations (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  utc_date TEXT NOT NULL,
  reserved_neurons INTEGER NOT NULL CHECK (reserved_neurons >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_provider_budget_date ON provider_budget_reservations(provider_id, utc_date);
