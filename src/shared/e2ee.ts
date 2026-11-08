export type PublicEcKey = {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
};

export type WrappedMessageKey = {
  userId: string;
  ephemeralPublicKey: PublicEcKey;
  iv: string;
  encryptedKey: string;
};

export type EncryptedMessage = {
  version: 1;
  epoch: number;
  iv: string;
  ciphertext: string;
  recipients: WrappedMessageKey[];
  signature: string;
};

export type ConversationCryptoMember = {
  userId: string;
  encryptionPublicKey: PublicEcKey;
  signingPublicKey: PublicEcKey;
  label: string;
};

export function isPublicEcKey(value: unknown): value is PublicEcKey {
  if (!value || typeof value !== 'object') return false;
  const key = value as Record<string, unknown>;
  return key.kty === 'EC' && key.crv === 'P-256'
    && typeof key.x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key.x)
    && typeof key.y === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key.y)
    && Object.keys(key).every((name) => ['kty', 'crv', 'x', 'y'].includes(name));
}

export function unsignedMessagePayload(
  conversationId: string,
  messageId: string,
  senderUserId: string,
  payload: Omit<EncryptedMessage, 'signature'>,
  attachmentIds: string[],
  replyToMessageId?: string | null,
): string {
  return JSON.stringify({
    version: payload.version,
    epoch: payload.epoch,
    conversationId,
    messageId,
    senderUserId,
    ...(replyToMessageId ? { replyToMessageId } : {}),
    iv: payload.iv,
    ciphertext: payload.ciphertext,
    attachmentIds: [...new Set(attachmentIds)].sort(),
    recipients: [...payload.recipients]
      .sort((a, b) => a.userId.localeCompare(b.userId))
      .map((recipient) => ({
        userId: recipient.userId,
        ephemeralPublicKey: {
          kty: recipient.ephemeralPublicKey.kty,
          crv: recipient.ephemeralPublicKey.crv,
          x: recipient.ephemeralPublicKey.x,
          y: recipient.ephemeralPublicKey.y,
        },
        iv: recipient.iv,
        encryptedKey: recipient.encryptedKey,
      })),
  });
}
