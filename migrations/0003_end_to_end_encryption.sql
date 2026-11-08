ALTER TABLE users ADD COLUMN encryption_public_key TEXT;
ALTER TABLE users ADD COLUMN signing_public_key TEXT;
ALTER TABLE conversations ADD COLUMN crypto_epoch INTEGER NOT NULL DEFAULT 0 CHECK(crypto_epoch >= 0);
ALTER TABLE messages ADD COLUMN encrypted_payload TEXT;
