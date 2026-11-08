import type { ConversationCryptoMember, EncryptedMessage, PublicEcKey } from '../shared/e2ee.js';

export type Visibility = 'all' | 'friends' | 'self';
export type Scope = 'all' | 'friends' | 'closed';

export type Privacy = {
  idVisibility: Visibility;
  idDiscoverable: boolean;
  nicknameVisibility: Visibility;
  avatarVisibility: Visibility;
  sparkCallVisibility: Visibility;
  presenceVisibility: Visibility;
  friendsVisibility: Visibility;
  directMessages: Scope;
  friendRequests: 'all' | 'closed';
  groupInvites: Scope;
};

export type SelfUser = {
  username: string;
  nickname: string;
  sparkCallUsername: string | null;
  avatarUrl: string | null;
  createdAt: string;
  cryptoUserId: string;
  encryptionPublicKey: PublicEcKey | null;
  signingPublicKey: PublicEcKey | null;
  privacy: Privacy;
};

export type UserSummary = {
  username: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  sparkCallUrl: string | null;
  presence: 'online' | 'recent' | null;
  isFriend: boolean;
  friendRequest: 'incoming' | 'outgoing' | null;
  canMessage: boolean;
  canSendFriendRequest: boolean;
  canDiscoverById?: boolean;
};

export type Profile = UserSummary & { canViewProfile?: boolean; friends?: UserSummary[] };
export type Conversation = { id: string; kind: 'direct' | 'group'; title: string | null; other: UserSummary | null; createdAt: string; lastMessageAt: string; lastMessage: string; lastMessageEncrypted: boolean };
export type MessageReaction = { emoji:string; count:number; reactedByMe:boolean };
export type ChatMessage = { id: string; body: string; encryptedPayload: EncryptedMessage | null; attachmentIds: string[]; createdAt: string; isMine: boolean; senderUserId: string; sender: { username: string | null; nickname: string | null; avatarUrl: string | null }; replyToMessageId:string|null; editedAt:string|null; deletedAt:string|null; reactions:MessageReaction[]; encryptionError?: boolean; deliveryStatus?:'queued'|'blocked' };
export type ConversationKeys = { epoch: number; members: ConversationCryptoMember[] };
export type GroupMember = { username: string | null; nickname: string | null; avatarUrl: string | null; role: 'owner' | 'member'; isSelf: boolean };
export type FriendRequest = { id: string; direction: 'incoming' | 'outgoing'; username: string | null; nickname: string | null; createdAt: string };
export type GroupInvite = { id: string; conversationId: string; title: string; inviter: { username: string | null; nickname: string | null }; createdAt: string };
export type BlockedUser = { username: string; nickname: string; createdAt: string };
export type Tab = 'home' | 'find' | 'friends' | 'requests' | 'settings';
export type AuthForm = { username: string; nickname?: string; password: string; sparkCallUsername?: string };
