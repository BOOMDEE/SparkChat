CREATE TABLE IF NOT EXISTS oidc_binding_transactions (
  id TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL UNIQUE,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','reauthenticated','consumed','cancelled')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS oidc_binding_transactions_expiry ON oidc_binding_transactions(expires_at);
