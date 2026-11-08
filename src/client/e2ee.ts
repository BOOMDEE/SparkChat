import { unsignedMessagePayload, type ConversationCryptoMember, type EncryptedMessage, type PublicEcKey, type WrappedMessageKey } from '../shared/e2ee.js';

const VAULT_NAME = 'sparkchat-e2ee-v1';
const VAULT_VERSION = 2;
const IDENTITY_STORE = 'identities';
const TRUST_STORE = 'trusted-keys';
const OUTBOX_STORE = 'encrypted-outbox';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export type LocalIdentity = {
  username: string;
  encryptionPublicKey: PublicEcKey;
  encryptionPrivateKey: CryptoKey;
  signingPublicKey: PublicEcKey;
  signingPrivateKey: CryptoKey;
  recovery?: LocalRecoveryMaterial;
};

type StoredIdentity = LocalIdentity;
type TrustedKey = { userId: string; encryptionPublicKey: PublicEcKey; signingPublicKey: PublicEcKey };
type LocalRecoveryMaterial={key:CryptoKey;iv:string;ciphertext:string};
type PrivateIdentityBackup={version:1;username:string;encryptionPublicKey:PublicEcKey;signingPublicKey:PublicEcKey;encryptionPrivateJwk:JsonWebKey;signingPrivateJwk:JsonWebKey};
type PortableIdentityBackup={format:'sparkchat-e2ee-key-backup';version:1;kdf:'PBKDF2-SHA-256';iterations:600_000;salt:string;iv:string;ciphertext:string};
export type QueuedMessage = { id:string; username:string; conversationId:string; messageId:string; encryptedPayload:EncryptedMessage; attachmentIds:string[]; replyToMessageId:string|null; createdAt:string; status:'pending'|'blocked'; blockedReason?:string };
const PORTABLE_BACKUP_FORMAT='sparkchat-e2ee-key-backup' as const;
const PORTABLE_BACKUP_ITERATIONS=600_000 as const;
const PORTABLE_BACKUP_AAD=encoder.encode('SparkChat E2EE private-key backup v1');
const LOCAL_RECOVERY_AAD_PREFIX='SparkChat local recovery material v1 ';

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('INVALID_ENCODING');
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const result=new Uint8Array(new ArrayBuffer(binary.length));
  for(let index=0;index<binary.length;index++)result[index]=binary.charCodeAt(index);
  return result;
}

function normalizePublicKey(value: JsonWebKey): PublicEcKey {
  if (value.kty !== 'EC' || value.crv !== 'P-256' || !value.x || !value.y) throw new Error('INVALID_PUBLIC_KEY');
  return { kty: 'EC', crv: 'P-256', x: value.x, y: value.y };
}

function openVault(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('KEY_STORAGE_UNAVAILABLE'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(VAULT_NAME, VAULT_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(IDENTITY_STORE)) database.createObjectStore(IDENTITY_STORE);
      if (!database.objectStoreNames.contains(TRUST_STORE)) database.createObjectStore(TRUST_STORE, { keyPath: 'userId' });
      if (!database.objectStoreNames.contains(OUTBOX_STORE)) database.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
    request.onblocked = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
  });
}

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export async function loadIdentity(username: string): Promise<LocalIdentity | null> {
  const database = await openVault();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(IDENTITY_STORE, 'readonly').objectStore(IDENTITY_STORE).get(normalizeUsername(username));
      request.onsuccess = () => resolve((request.result as StoredIdentity | undefined) || null);
      request.onerror = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
    });
  } finally { database.close(); }
}

export async function saveIdentity(identity: LocalIdentity): Promise<void> {
  const database = await openVault();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(IDENTITY_STORE, 'readwrite');
      transaction.objectStore(IDENTITY_STORE).put({ ...identity, username: normalizeUsername(identity.username) } satisfies StoredIdentity, normalizeUsername(identity.username));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
      transaction.onabort = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
    });
  } finally { database.close(); }
}

export async function deleteIdentity(username: string): Promise<void> {
  const database=await openVault();
  try{
    await new Promise<void>((resolve,reject)=>{
      const transaction=database.transaction(IDENTITY_STORE,'readwrite');
      transaction.objectStore(IDENTITY_STORE).delete(normalizeUsername(username));
      transaction.oncomplete=()=>resolve();
      transaction.onerror=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));
      transaction.onabort=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));
    });
  }finally{database.close();}
}

async function generatePrivateKeyPair(algorithm: AlgorithmIdentifier | EcKeyGenParams, usages: KeyUsage[]): Promise<{ publicKey: PublicEcKey; privateKey: CryptoKey; privateJwk:JsonWebKey }> {
  const generated = await crypto.subtle.generateKey(algorithm, true, usages) as CryptoKeyPair;
  const publicKey = normalizePublicKey(await crypto.subtle.exportKey('jwk', generated.publicKey));
  const privateJwk = await crypto.subtle.exportKey('jwk', generated.privateKey);
  const privateKey = await crypto.subtle.importKey('jwk', privateJwk, algorithm, false, usages);
  return { publicKey, privateKey, privateJwk };
}

export async function createIdentity(username: string): Promise<LocalIdentity> {
  if (!globalThis.crypto?.subtle || !crypto.getRandomValues) throw new Error('CRYPTO_UNAVAILABLE');
  const encryption = await generatePrivateKeyPair({ name: 'ECDH', namedCurve: 'P-256' }, ['deriveBits']);
  const signing = await generatePrivateKeyPair({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign']);
  const normalized=normalizeUsername(username);
  const payload:PrivateIdentityBackup={version:1,username:normalized,encryptionPublicKey:encryption.publicKey,signingPublicKey:signing.publicKey,encryptionPrivateJwk:{...encryption.privateJwk},signingPrivateJwk:{...signing.privateJwk}};
  const recovery=await createLocalRecoveryMaterial(payload);
  delete encryption.privateJwk.d;delete signing.privateJwk.d;delete payload.encryptionPrivateJwk.d;delete payload.signingPrivateJwk.d;
  return {
    username: normalized,
    encryptionPublicKey: encryption.publicKey,
    encryptionPrivateKey: encryption.privateKey,
    signingPublicKey: signing.publicKey,
    signingPrivateKey: signing.privateKey,
    recovery,
  };
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(length)));
}

function isRecord(value:unknown):value is Record<string,unknown>{return typeof value==='object'&&value!==null&&!Array.isArray(value);}

function exactKeys(value:Record<string,unknown>,expected:string[]):boolean{return Object.keys(value).sort().join(',')===[...expected].sort().join(',');}

function backupPublicJwk(value:unknown):PublicEcKey{
  if(!isRecord(value)||!exactKeys(value,['kty','crv','x','y']))throw new Error('KEY_BACKUP_INVALID');
  const key=normalizePublicKey(value as JsonWebKey);const x=fromBase64url(key.x);const y=fromBase64url(key.y);
  const valid=x.byteLength===32&&y.byteLength===32;x.fill(0);y.fill(0);if(!valid)throw new Error('KEY_BACKUP_INVALID');return key;
}

function privateJwkFor(publicKey:PublicEcKey,value:unknown,usage:'deriveBits'|'sign'):JsonWebKey{
  if(!isRecord(value)||!exactKeys(value,['kty','crv','x','y','d','ext','key_ops'])||value.kty!=='EC'||value.crv!=='P-256'||typeof value.d!=='string'||value.ext!==true||!Array.isArray(value.key_ops)||value.key_ops.length!==1||value.key_ops[0]!==usage)throw new Error('KEY_BACKUP_INVALID');
  const jwk=value as unknown as JsonWebKey;const extracted=normalizePublicKey(jwk);const d=fromBase64url(jwk.d!);
  const valid=equalPublicKey(extracted,publicKey)&&d.byteLength===32;d.fill(0);if(!valid)throw new Error('KEY_BACKUP_INVALID');
  return {...jwk};
}

function parsePrivateIdentityBackup(value:unknown):PrivateIdentityBackup{
  if(!isRecord(value)||!exactKeys(value,['version','username','encryptionPublicKey','signingPublicKey','encryptionPrivateJwk','signingPrivateJwk'])||value.version!==1||typeof value.username!=='string')throw new Error('KEY_BACKUP_INVALID');
  const username=normalizeUsername(value.username);if(username!==value.username||!/^[a-z0-9_]{3,32}$/.test(username))throw new Error('KEY_BACKUP_INVALID');
  const encryptionPublicKey=backupPublicJwk(value.encryptionPublicKey);
  const signingPublicKey=backupPublicJwk(value.signingPublicKey);
  return {version:1,username,encryptionPublicKey,signingPublicKey,encryptionPrivateJwk:privateJwkFor(encryptionPublicKey,value.encryptionPrivateJwk,'deriveBits'),signingPrivateJwk:privateJwkFor(signingPublicKey,value.signingPrivateJwk,'sign')};
}

async function createLocalRecoveryMaterial(payload:PrivateIdentityBackup):Promise<LocalRecoveryMaterial>{
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=randomBytes(12);const data=encoder.encode(JSON.stringify(payload));
  try{const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(`${LOCAL_RECOVERY_AAD_PREFIX}${payload.username}`)},key,data);return {key,iv:base64url(iv),ciphertext:base64url(new Uint8Array(ciphertext))};}
  finally{data.fill(0);}
}

async function readLocalRecoveryMaterial(identity:LocalIdentity):Promise<PrivateIdentityBackup>{
  if(!identity.recovery)throw new Error('KEY_BACKUP_UNAVAILABLE');
  try{
    const iv=fromBase64url(identity.recovery.iv);const ciphertext=fromBase64url(identity.recovery.ciphertext);
    if(iv.byteLength!==12||ciphertext.byteLength<16||ciphertext.byteLength>16384)throw new Error('KEY_BACKUP_INVALID');
    const bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(`${LOCAL_RECOVERY_AAD_PREFIX}${normalizeUsername(identity.username)}`)},identity.recovery.key,ciphertext));
    try{const parsed=parsePrivateIdentityBackup(JSON.parse(decoder.decode(bytes)));if(parsed.username!==normalizeUsername(identity.username)||!equalPublicKey(parsed.encryptionPublicKey,identity.encryptionPublicKey)||!equalPublicKey(parsed.signingPublicKey,identity.signingPublicKey))throw new Error('KEY_BACKUP_INVALID');return parsed;}
    finally{bytes.fill(0);}
  }catch{throw new Error('KEY_BACKUP_UNAVAILABLE');}
}

async function derivePortableBackupKey(passphrase:string,salt:Uint8Array<ArrayBuffer>):Promise<CryptoKey>{
  const passwordBytes=encoder.encode(passphrase);
  try{const material=await crypto.subtle.importKey('raw',passwordBytes,'PBKDF2',false,['deriveKey']);return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:PORTABLE_BACKUP_ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
  finally{passwordBytes.fill(0);}
}

async function verifyPrivateKeyPairs(payload:PrivateIdentityBackup,encryptionPrivateKey:CryptoKey,signingPrivateKey:CryptoKey):Promise<void>{
  const signingPublicKey=await crypto.subtle.importKey('jwk',payload.signingPublicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const challenge=randomBytes(32);let first:Uint8Array<ArrayBuffer>|null=null;let second:Uint8Array<ArrayBuffer>|null=null;
  try{
    const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signingPrivateKey,challenge);
    if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},signingPublicKey,signature,challenge))throw new Error('KEY_BACKUP_INVALID');
    const encryptionPublicKey=await crypto.subtle.importKey('jwk',payload.encryptionPublicKey,{name:'ECDH',namedCurve:'P-256'},false,[]);
    const probe=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']) as CryptoKeyPair;
    first=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:probe.publicKey},encryptionPrivateKey,256));
    second=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:encryptionPublicKey},probe.privateKey,256));
    let difference=0;for(let index=0;index<first.length;index++)difference|=first[index]!^second[index]!;
    if(difference!==0)throw new Error('KEY_BACKUP_INVALID');
  }finally{challenge.fill(0);first?.fill(0);second?.fill(0);}
}

export async function exportIdentityBackup(identity:LocalIdentity,passphrase:string):Promise<string>{
  if(passphrase.length<12)throw new Error('BACKUP_PASSPHRASE_TOO_SHORT');if(passphrase.length>256)throw new Error('BACKUP_PASSPHRASE_TOO_LONG');
  const payload=await readLocalRecoveryMaterial(identity);let data:Uint8Array<ArrayBuffer>|null=null;
  try{
    const salt=randomBytes(32);const iv=randomBytes(12);const key=await derivePortableBackupKey(passphrase,salt);data=encoder.encode(JSON.stringify(payload));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:PORTABLE_BACKUP_AAD},key,data);
    const file:PortableIdentityBackup={format:PORTABLE_BACKUP_FORMAT,version:1,kdf:'PBKDF2-SHA-256',iterations:PORTABLE_BACKUP_ITERATIONS,salt:base64url(salt),iv:base64url(iv),ciphertext:base64url(new Uint8Array(ciphertext))};
    return `${JSON.stringify(file,null,2)}\n`;
  }finally{data?.fill(0);delete payload.encryptionPrivateJwk.d;delete payload.signingPrivateJwk.d;}
}

export async function importIdentityBackup(contents:string,passphrase:string):Promise<LocalIdentity>{
  if(contents.length>32768||passphrase.length<12||passphrase.length>256)throw new Error(contents.length>32768?'KEY_BACKUP_INVALID':passphrase.length<12?'BACKUP_PASSPHRASE_TOO_SHORT':'BACKUP_PASSPHRASE_TOO_LONG');
  let payload:PrivateIdentityBackup|null=null;
  try{
    const outer:unknown=JSON.parse(contents);
    if(!isRecord(outer)||!exactKeys(outer,['format','version','kdf','iterations','salt','iv','ciphertext'])||outer.format!==PORTABLE_BACKUP_FORMAT||outer.version!==1||outer.kdf!=='PBKDF2-SHA-256'||outer.iterations!==PORTABLE_BACKUP_ITERATIONS||typeof outer.salt!=='string'||typeof outer.iv!=='string'||typeof outer.ciphertext!=='string')throw new Error('KEY_BACKUP_INVALID');
    const salt=fromBase64url(outer.salt);const iv=fromBase64url(outer.iv);const ciphertext=fromBase64url(outer.ciphertext);
    if(salt.byteLength!==32||iv.byteLength!==12||ciphertext.byteLength<16||ciphertext.byteLength>16384)throw new Error('KEY_BACKUP_INVALID');
    const key=await derivePortableBackupKey(passphrase,salt);const bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:PORTABLE_BACKUP_AAD},key,ciphertext));
    try{payload=parsePrivateIdentityBackup(JSON.parse(decoder.decode(bytes)));}finally{bytes.fill(0);}
    const encryptionPrivateKey=await crypto.subtle.importKey('jwk',payload.encryptionPrivateJwk,{name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
    const signingPrivateKey=await crypto.subtle.importKey('jwk',payload.signingPrivateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
    await verifyPrivateKeyPairs(payload,encryptionPrivateKey,signingPrivateKey);
    const recovery=await createLocalRecoveryMaterial(payload);
    return {username:payload.username,encryptionPublicKey:payload.encryptionPublicKey,encryptionPrivateKey,signingPublicKey:payload.signingPublicKey,signingPrivateKey,recovery};
  }catch{throw new Error('KEY_BACKUP_INVALID');}
  finally{if(payload){delete payload.encryptionPrivateJwk.d;delete payload.signingPrivateJwk.d;}}
}

function equalPublicKey(a: PublicEcKey, b: PublicEcKey): boolean {
  return a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

function hkdfInfo(conversationId: string, messageId: string, userId: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`SparkChat E2EE v1 message-key ${conversationId} ${messageId} ${userId}`);
}

async function deriveWrappingKey(privateKey: CryptoKey, publicJwk: PublicEcKey, conversationId: string, messageId: string, userId: string): Promise<CryptoKey> {
  const publicKey = await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: hkdfInfo(conversationId, messageId, userId) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealMessage(
  identity: LocalIdentity,
  senderUserId: string,
  conversationId: string,
  epoch: number,
  messageId: string,
  plaintext: string,
  attachmentIds: string[],
  members: ConversationCryptoMember[],
  replyToMessageId: string | null = null,
): Promise<EncryptedMessage> {
  const recipients = [...new Map(members.map((member) => [member.userId, member])).values()]
    .sort((a, b) => a.userId.localeCompare(b.userId));
  if (!recipients.some((member) => member.userId === senderUserId && equalPublicKey(member.encryptionPublicKey, identity.encryptionPublicKey))) throw new Error('OWN_KEY_MISSING');

  const rawMessageKey = randomBytes(32);
  const contentKey = await crypto.subtle.importKey('raw', rawMessageKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const messageIv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: messageIv, additionalData: encoder.encode(`${conversationId}:${messageId}`) }, contentKey, encoder.encode(plaintext));
  const wrapped: WrappedMessageKey[] = [];

  for (const member of recipients) {
    const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const ephemeralPublicKey = normalizePublicKey(await crypto.subtle.exportKey('jwk', ephemeral.publicKey));
    const wrappingKey = await deriveWrappingKey(ephemeral.privateKey, member.encryptionPublicKey, conversationId, messageId, member.userId);
    const wrapIv = randomBytes(12);
    const encryptedKey = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv, additionalData: encoder.encode(`${conversationId}:${messageId}:${member.userId}`) }, wrappingKey, rawMessageKey);
    wrapped.push({ userId: member.userId, ephemeralPublicKey, iv: base64url(wrapIv), encryptedKey: base64url(new Uint8Array(encryptedKey)) });
  }

  const unsigned = { version: 1 as const, epoch, iv: base64url(messageIv), ciphertext: base64url(new Uint8Array(ciphertext)), recipients: wrapped };
  const canonical = unsignedMessagePayload(conversationId, messageId, senderUserId, unsigned, attachmentIds, replyToMessageId);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.signingPrivateKey, encoder.encode(canonical));
  rawMessageKey.fill(0);
  return { ...unsigned, signature: base64url(new Uint8Array(signature)) };
}

export async function openMessageForUser(
  identity: LocalIdentity,
  userId: string,
  conversationId: string,
  messageId: string,
  senderUserId: string,
  senderSigningPublicKey: PublicEcKey,
  attachmentIds: string[],
  payload: EncryptedMessage,
  replyToMessageId: string | null = null,
): Promise<string> {
  if (payload.version !== 1 || !Number.isSafeInteger(payload.epoch) || payload.epoch < 0) throw new Error('UNSUPPORTED_MESSAGE_VERSION');
  const canonical = unsignedMessagePayload(conversationId, messageId, senderUserId, payload, attachmentIds, replyToMessageId);
  const verifyKey = await crypto.subtle.importKey('jwk', senderSigningPublicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const signatureValid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifyKey, fromBase64url(payload.signature), encoder.encode(canonical));
  if (!signatureValid) throw new Error('MESSAGE_SIGNATURE_INVALID');
  const envelope = payload.recipients.find((entry) => entry.userId === userId);
  if (!envelope) throw new Error('MESSAGE_KEY_UNAVAILABLE');
  const wrappingKey = await deriveWrappingKey(identity.encryptionPrivateKey, envelope.ephemeralPublicKey, conversationId, messageId, userId);
  const rawMessageKey = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64url(envelope.iv), additionalData: encoder.encode(`${conversationId}:${messageId}:${userId}`) }, wrappingKey, fromBase64url(envelope.encryptedKey));
  const contentKey = await crypto.subtle.importKey('raw', rawMessageKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64url(payload.iv), additionalData: encoder.encode(`${conversationId}:${messageId}`) }, contentKey, fromBase64url(payload.ciphertext));
  new Uint8Array(rawMessageKey).fill(0);
  return decoder.decode(plaintext);
}

export async function encryptAttachment(bytes: ArrayBuffer, mediaId: string): Promise<{ ciphertext: Uint8Array; key: string; iv: string }> {
  const rawKey = randomBytes(32);
  const iv = randomBytes(12);
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(`SparkChat E2EE v1 attachment ${mediaId}`) }, key, bytes);
  const encodedKey = base64url(rawKey);
  rawKey.fill(0);
  return { ciphertext: new Uint8Array(ciphertext), key: encodedKey, iv: base64url(iv) };
}

export async function decryptAttachment(ciphertext: ArrayBuffer, mediaId: string, encodedKey: string, encodedIv: string): Promise<Uint8Array> {
  const keyBytes = fromBase64url(encodedKey);
  if (keyBytes.byteLength !== 32) throw new Error('INVALID_FILE_KEY');
  const iv = fromBase64url(encodedIv);
  if (iv.byteLength !== 12) throw new Error('INVALID_FILE_IV');
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(`SparkChat E2EE v1 attachment ${mediaId}`) }, key, ciphertext);
  keyBytes.fill(0);
  return new Uint8Array(plaintext);
}

export async function fingerprint(encryptionPublicKey: PublicEcKey, signingPublicKey: PublicEcKey): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify({ encryptionPublicKey, signingPublicKey }))));
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 40).toUpperCase();
  return hex.match(/.{1,4}/g)?.join(' ') || hex;
}

export async function pinMemberKeys(members: ConversationCryptoMember[], ownUserId: string): Promise<void> {
  const database = await openVault();
  try {
    await new Promise<void>((resolve, reject) => {
      let changed = false;
      const transaction = database.transaction(TRUST_STORE, 'readwrite');
      const store = transaction.objectStore(TRUST_STORE);
      for (const member of members) {
        if (member.userId === ownUserId) continue;
        const request = store.get(member.userId);
        request.onsuccess = () => {
          const previous = request.result as TrustedKey | undefined;
          if (previous && (!equalPublicKey(previous.encryptionPublicKey, member.encryptionPublicKey) || !equalPublicKey(previous.signingPublicKey, member.signingPublicKey))) {
            changed = true;
            transaction.abort();
            return;
          }
          if (!previous) store.put({ userId: member.userId, encryptionPublicKey: member.encryptionPublicKey, signingPublicKey: member.signingPublicKey } satisfies TrustedKey);
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error('KEY_STORAGE_UNAVAILABLE'));
      transaction.onabort = () => reject(new Error(changed ? 'PEER_KEY_CHANGED' : 'KEY_STORAGE_UNAVAILABLE'));
    });
  } finally { database.close(); }
}

export function sameIdentity(identity: LocalIdentity, encryptionPublicKey: PublicEcKey, signingPublicKey: PublicEcKey): boolean {
  return equalPublicKey(identity.encryptionPublicKey, encryptionPublicKey) && equalPublicKey(identity.signingPublicKey, signingPublicKey);
}

export async function loadOutbox(username:string):Promise<QueuedMessage[]>{
  const normalized=normalizeUsername(username);const database=await openVault();
  try{return await new Promise((resolve,reject)=>{
    const request=database.transaction(OUTBOX_STORE,'readonly').objectStore(OUTBOX_STORE).getAll();
    request.onsuccess=()=>resolve((request.result as QueuedMessage[]).filter((item)=>item&&item.username===normalized&&typeof item.conversationId==='string'&&typeof item.messageId==='string'&&item.encryptedPayload&&Array.isArray(item.attachmentIds)&&(item.status==='pending'||item.status==='blocked')).sort((left,right)=>Date.parse(left.createdAt)-Date.parse(right.createdAt)));
    request.onerror=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));
  });}finally{database.close();}
}

export async function saveOutbox(item:Omit<QueuedMessage,'id'|'username'|'status'|'blockedReason'> & {username:string;status?:'pending'|'blocked';blockedReason?:string}):Promise<void>{
  const username=normalizeUsername(item.username);const database=await openVault();
  try{await new Promise<void>((resolve,reject)=>{
    const transaction=database.transaction(OUTBOX_STORE,'readwrite');
    transaction.objectStore(OUTBOX_STORE).put({...item,id:`${username}:${item.messageId}`,username,status:item.status||'pending'} satisfies QueuedMessage);
    transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));transaction.onabort=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));
  });}finally{database.close();}
}

export async function removeOutbox(username:string,messageId:string):Promise<void>{
  const database=await openVault();
  try{await new Promise<void>((resolve,reject)=>{
    const transaction=database.transaction(OUTBOX_STORE,'readwrite');transaction.objectStore(OUTBOX_STORE).delete(`${normalizeUsername(username)}:${messageId}`);
    transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));transaction.onabort=()=>reject(new Error('KEY_STORAGE_UNAVAILABLE'));
  });}finally{database.close();}
}

export async function blockOutbox(username:string,messageId:string,reason:string):Promise<void>{
  const item=(await loadOutbox(username)).find((entry)=>entry.messageId===messageId);if(!item)return;
  await saveOutbox({...item,status:'blocked',blockedReason:reason});
}
