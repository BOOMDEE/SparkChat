CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  nickname TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  sparkcall_username TEXT,
  avatar_media_id TEXT,
  last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS privacy_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  id_visibility TEXT NOT NULL DEFAULT 'all' CHECK(id_visibility IN ('all','friends','self')),
  id_discoverable INTEGER NOT NULL DEFAULT 1 CHECK(id_discoverable IN (0,1)),
  nickname_visibility TEXT NOT NULL DEFAULT 'self' CHECK(nickname_visibility IN ('all','friends','self')),
  avatar_visibility TEXT NOT NULL DEFAULT 'self' CHECK(avatar_visibility IN ('all','friends','self')),
  sparkcall_visibility TEXT NOT NULL DEFAULT 'self' CHECK(sparkcall_visibility IN ('all','friends','self')),
  presence_visibility TEXT NOT NULL DEFAULT 'self' CHECK(presence_visibility IN ('all','friends','self')),
  friends_visibility TEXT NOT NULL DEFAULT 'self' CHECK(friends_visibility IN ('all','friends','self')),
  direct_messages TEXT NOT NULL DEFAULT 'friends' CHECK(direct_messages IN ('all','friends','closed')),
  friend_requests TEXT NOT NULL DEFAULT 'all' CHECK(friend_requests IN ('all','closed')),
  group_invites TEXT NOT NULL DEFAULT 'friends' CHECK(group_invites IN ('all','friends','closed')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(blocker_id, blocked_id),
  CHECK(blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS friend_requests (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pair_low TEXT NOT NULL,
  pair_high TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled','removed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK(from_user_id <> to_user_id),
  CHECK(pair_low <> pair_high)
);
CREATE INDEX IF NOT EXISTS friend_requests_pair ON friend_requests(from_user_id,to_user_id,status);
CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending_pair_unique
  ON friend_requests(pair_low,pair_high) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_accepted_pair_unique
  ON friend_requests(pair_low,pair_high) WHERE status = 'accepted';

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('direct','group')),
  title TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  direct_user_low TEXT,
  direct_user_high TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_direct_pair_unique
  ON conversations(direct_user_low,direct_user_high)
  WHERE direct_user_low IS NOT NULL AND direct_user_high IS NOT NULL;

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','member')),
  status TEXT NOT NULL CHECK(status IN ('active','invited','left')),
  joined_at TEXT,
  PRIMARY KEY(conversation_id,user_id)
);
CREATE INDEX IF NOT EXISTS conversation_member_user ON conversation_members(user_id,status);

CREATE TRIGGER IF NOT EXISTS conversation_members_capacity_insert
BEFORE INSERT ON conversation_members
WHEN NEW.status IN ('active','invited')
  AND (SELECT COUNT(*) FROM conversation_members
       WHERE conversation_id = NEW.conversation_id
         AND status IN ('active','invited')) >= 50
BEGIN
  SELECT RAISE(ABORT, 'conversation member limit exceeded');
END;

CREATE TRIGGER IF NOT EXISTS conversation_members_capacity_status_update
BEFORE UPDATE OF status ON conversation_members
WHEN NEW.status IN ('active','invited')
  AND (SELECT COUNT(*) FROM conversation_members
       WHERE conversation_id = NEW.conversation_id
         AND status IN ('active','invited')
         AND NOT (user_id = OLD.user_id AND conversation_id = OLD.conversation_id)) >= 50
BEGIN
  SELECT RAISE(ABORT, 'conversation member limit exceeded');
END;

CREATE TABLE IF NOT EXISTS group_invites (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK(inviter_id <> invitee_id)
);
CREATE INDEX IF NOT EXISTS group_invites_inbox ON group_invites(invitee_id,status);
CREATE UNIQUE INDEX IF NOT EXISTS group_invites_pending_unique
  ON group_invites(conversation_id,invitee_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK(length(body) <= 10000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS messages_conversation_time ON messages(conversation_id,created_at);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('attachment','avatar')),
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  object_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','deleting')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS media_owner ON media(owner_id);

CREATE TABLE IF NOT EXISTS message_media (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  PRIMARY KEY(message_id,media_id)
);
CREATE INDEX IF NOT EXISTS message_media_media ON message_media(media_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER,
  count INTEGER
);

CREATE TRIGGER IF NOT EXISTS message_media_ready_insert
BEFORE INSERT ON message_media
WHEN (SELECT status FROM media WHERE id = NEW.media_id) IS NOT 'ready'
BEGIN
  SELECT RAISE(ABORT, 'media is not ready');
END;

CREATE TRIGGER IF NOT EXISTS users_avatar_ready_update
BEFORE UPDATE OF avatar_media_id ON users
WHEN NEW.avatar_media_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM media
    WHERE id = NEW.avatar_media_id
      AND owner_id = NEW.id
      AND purpose = 'avatar'
      AND status = 'ready'
  )
BEGIN
  SELECT RAISE(ABORT, 'avatar media is not ready');
END;

CREATE TRIGGER IF NOT EXISTS media_deleting_references_guard
BEFORE UPDATE OF status ON media
WHEN NEW.status = 'deleting'
  AND OLD.status = 'ready'
  AND (
    EXISTS (SELECT 1 FROM message_media WHERE media_id = OLD.id)
    OR EXISTS (SELECT 1 FROM users WHERE avatar_media_id = OLD.id)
  )
BEGIN
  SELECT RAISE(ABORT, 'media is still referenced');
END;
