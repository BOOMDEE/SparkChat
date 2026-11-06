import type { InteractionScope, Visibility } from './domain.js';
import { first, type D1Database } from './platform.js';

export interface PrivacyRow {
  id_visibility: Visibility;
  id_discoverable: number;
  nickname_visibility: Visibility;
  avatar_visibility: Visibility;
  sparkcall_visibility: Visibility;
  presence_visibility: Visibility;
  friends_visibility: Visibility;
  direct_messages: InteractionScope;
  friend_requests: 'all' | 'closed';
  group_invites: InteractionScope;
}

export async function areFriends(db: D1Database, a: string, b: string): Promise<boolean> {
  return Boolean(await first(db, "SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND pair_low=? AND pair_high=? LIMIT 1", ...[a, b].sort()));
}

export async function isBlockedEitherWay(db: D1Database, a: string, b: string): Promise<boolean> {
  return Boolean(await first(db, 'SELECT 1 AS ok FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1', a, b, b, a));
}

export async function isBlockedBy(db: D1Database, viewer: string, owner: string): Promise<boolean> {
  return Boolean(await first(db, 'SELECT 1 AS ok FROM blocks WHERE blocker_id=? AND blocked_id=? LIMIT 1', viewer, owner));
}

export async function mayView(db: D1Database, visibility: Visibility, viewerId: string, ownerId: string): Promise<boolean> {
  if (viewerId === ownerId) return true;
  if (visibility === 'all') return true;
  if (visibility === 'friends') return areFriends(db, viewerId, ownerId);
  return false;
}

export async function getPrivacy(db: D1Database, userId: string): Promise<PrivacyRow> {
  const row = await first<PrivacyRow>(db, 'SELECT * FROM privacy_settings WHERE user_id=?', userId);
  if (!row) throw new Error('Missing privacy settings');
  return row;
}

export async function canSendDirectMessage(db: D1Database, senderId: string, recipientId: string): Promise<boolean> {
  if (senderId === recipientId || await isBlockedEitherWay(db, senderId, recipientId)) return false;
  const settings = await getPrivacy(db, recipientId);
  if (settings.direct_messages === 'closed') return false;
  return settings.direct_messages === 'all' || await areFriends(db, senderId, recipientId);
}

export async function canSendFriendRequest(db: D1Database, senderId: string, recipientId: string): Promise<boolean> {
  if (senderId === recipientId || await isBlockedEitherWay(db, senderId, recipientId) || await areFriends(db, senderId, recipientId)) return false;
  const pair = [senderId, recipientId].sort();
  if (await first(db, "SELECT 1 AS ok FROM friend_requests WHERE status='pending' AND pair_low=? AND pair_high=? LIMIT 1", ...pair)) return false;
  return (await getPrivacy(db, recipientId)).friend_requests === 'all';
}

export async function canInviteToGroup(db: D1Database, inviterId: string, inviteeId: string): Promise<boolean> {
  if (inviterId === inviteeId || await isBlockedEitherWay(db, inviterId, inviteeId)) return false;
  const setting = (await getPrivacy(db, inviteeId)).group_invites;
  if (setting === 'closed') return false;
  return setting === 'all' || await areFriends(db, inviterId, inviteeId);
}

export async function groupMemberStatus(db: D1Database, conversationId: string, userId: string): Promise<string | null> {
  const row = await first<{ status: string }>(db, 'SELECT status FROM conversation_members WHERE conversation_id=? AND user_id=?', conversationId, userId);
  return row?.status ?? null;
}
