CREATE TABLE IF NOT EXISTS user_webhooks (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  endpoint_url TEXT NOT NULL CHECK(length(endpoint_url) BETWEEN 1 AND 2048),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
