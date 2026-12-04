-- Every store event we have ever received. The primary key is the store's event id,
-- so a retry of the same event cannot be stored (or applied) twice.
CREATE TABLE IF NOT EXISTS store_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  product_id TEXT NOT NULL,
  event_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER,
  received_at_ms INTEGER NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'received',
  raw TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_store_events_user ON store_events (user_id, received_at_ms DESC);

-- One row per user: what they are entitled to right now.
CREATE TABLE IF NOT EXISTS entitlements (
  user_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  product_id TEXT,
  expires_at_ms INTEGER NOT NULL DEFAULT 0,
  will_renew INTEGER NOT NULL DEFAULT 0,
  last_event_at_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL
);
