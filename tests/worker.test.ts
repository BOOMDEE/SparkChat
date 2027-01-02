import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import schema from '../migrations/0001_init.sql?raw';
import uploadStateMigration from '../migrations/0002_media_upload_state.sql?raw';
import e2eeMigration from '../migrations/0003_end_to_end_encryption.sql?raw';
import webhookMigration from '../migrations/0004_webhooks.sql?raw';
import messageInteractionsMigration from '../migrations/0005_message_interactions.sql?raw';
import oidcIdentityMigration from '../migrations/0006_oidc_identity.sql?raw';
import oidcBindingMigration from '../migrations/0007_oidc_binding.sql?raw';
import workerEntry from '../src/worker.js';
import type { D1Database, Env, R2Bucket } from '../src/worker/platform.js';
import { t } from '../src/client/i18n.js';
import { createIdentity, decryptAttachment, encryptAttachment, openMessageForUser, sealMessage, type LocalIdentity } from '../src/client/e2ee.js';
import type { ConversationKeys, SelfUser } from '../src/client/types.js';
import type { EncryptedMessage } from '../src/shared/e2ee.js';
import { hashToken } from '../src/worker/domain.js';
import { OIDC_NONCE_COOKIE, OIDC_STATE_COOKIE, OIDC_VERIFIER_COOKIE, pkceChallenge, VOIDID_HEALTH_URL, VOIDID_ISSUER, VOIDID_REDIRECT_URI } from '../src/worker/oidc.js';

const origin = 'https://sparkchat.test';
const runtimeEnv = env as unknown as Env;
const db = runtimeEnv.DB as unknown as D1Database;
const worker = { fetch: (request: Request) => workerEntry.fetch(request, runtimeEnv) };
let registrationSequence = 1;
let legacyMediaMigrationPreserved = false;
const identities = new WeakMap<Client, LocalIdentity>();

class Client {
  cookie = '';
  constructor(private readonly clientEnv: Env = runtimeEnv,private readonly executionContext?:ExecutionContext) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    const method = (init.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      headers.set('Origin', origin);
      headers.set('X-SparkChat-Request', '1');
    }
    if (this.cookie) headers.set('Cookie', this.cookie);
    const response = await workerEntry.fetch(new Request(new URL(path, origin), { ...init, method, headers }), this.clientEnv,this.executionContext);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';', 1)[0];
    return response;
  }

  get(path: string) {
    return this.request(path);
  }

  post(path: string, value?: unknown) {
    const headers = new Headers();
    let body: BodyInit | undefined;
    if (value instanceof FormData) body = value;
    else if (value !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(value);
    }
    return this.request(path, { method: 'POST', headers, body });
  }

  patch(path: string, value: unknown) {
    return this.request(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  }

  delete(path: string) {
    return this.request(path, { method: 'DELETE' });
  }
}

async function register(username: string, clientEnv:Env=runtimeEnv,executionContext?:ExecutionContext): Promise<Client> {
  const client = new Client(clientEnv,executionContext);
  const identity=await createIdentity(username);
  const response = await client.post('/api/auth/register', {
    username,
    nickname: `Name ${username}`,
    password: 'correct-horse-battery-staple',
    sparkCallUsername: `${username}.call`,
    encryptionPublicKey:identity.encryptionPublicKey,
    signingPublicKey:identity.signingPublicKey,
  });
  expect(response.status).toBe(201);
  identities.set(client,identity);
  return client;
}

async function account(client:Client):Promise<SelfUser>{ return (await client.get('/api/me').then((response)=>response.json()) as {user:SelfUser}).user; }

async function sendEncryptedMessage(client:Client,conversationId:string,plaintext:string,attachmentIds:string[]=[],replyToMessageId:string|null=null):Promise<Response>{
  const identity=identities.get(client);if(!identity)throw new Error('Missing test identity');
  const [user,keys]=await Promise.all([account(client),client.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json() as Promise<ConversationKeys>)]);
  const messageId=crypto.randomUUID().replaceAll('-','').toLowerCase();
  const encryptedPayload=await sealMessage(identity,user.cryptoUserId,conversationId,keys.epoch,messageId,plaintext,attachmentIds,keys.members,replyToMessageId);
  return client.post(`/api/conversations/${conversationId}/messages`,{messageId,encryptedPayload,attachmentIds,replyToMessageId});
}

async function decryptTestMessage(client:Client,conversationId:string,message:{id:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>;replyToMessageId?:string|null}):Promise<string>{
  const identity=identities.get(client);if(!identity)throw new Error('Missing test identity');
  const [user,keys]=await Promise.all([account(client),client.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json() as Promise<ConversationKeys>)]);
  const sender=keys.members.find((member)=>member.userId===message.senderUserId);if(!sender)throw new Error('Missing sender key');
  return openMessageForUser(identity,user.cryptoUserId,conversationId,message.id,message.senderUserId,sender.signingPublicKey,message.attachmentIds,message.encryptedPayload,message.replyToMessageId||null);
}

async function becomeFriends(a: Client, b: Client, username: string) {
  const sent = await a.post('/api/friend-requests', { username });
  expect(sent.status).toBe(201);
  const inbox = await b.get('/api/friend-requests');
  const incoming = ((await inbox.json()) as { requests: Array<{ id: string; direction: string }> }).requests.find((item) => item.direction === 'incoming');
  expect(incoming).toBeTruthy();
  const accepted = await b.post(`/api/friend-requests/${incoming!.id}/accept`);
  expect(accepted.status).toBe(200);
}

beforeAll(async () => {
  const statements = schema.split(/;\s*\n\s*\n/).map((sql) => sql.trim()).filter(Boolean);
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const legacyUserId = '00000000000000000000000000000011';
  const legacyMediaId = '00000000000000000000000000000012';
  await db.prepare('INSERT INTO users(id,username,nickname,password_hash) VALUES(?,?,?,?)')
    .bind(legacyUserId, 'legacy_migration_test', 'Legacy', 'not-a-login-hash').run();
  await db.prepare("INSERT INTO media(id,owner_id,purpose,original_name,mime_type,size_bytes,object_key,status) VALUES(?,?,'attachment','legacy.txt','application/octet-stream',1,'media/legacy-migration','ready')")
    .bind(legacyMediaId, legacyUserId).run();
  await db.prepare(uploadStateMigration).run();
  await db.batch(e2eeMigration.split(';').map((sql)=>sql.trim()).filter(Boolean).map((sql)=>db.prepare(sql)));
  await db.batch(webhookMigration.split(';').map((sql)=>sql.trim()).filter(Boolean).map((sql)=>db.prepare(sql)));
  await db.batch(messageInteractionsMigration.split(';').map((sql)=>sql.trim()).filter(Boolean).map((sql)=>db.prepare(sql)));
  await db.batch(oidcIdentityMigration.split(';').map((sql)=>sql.trim()).filter(Boolean).map((sql)=>db.prepare(sql)));
  await db.batch(oidcBindingMigration.split(';').map((sql)=>sql.trim()).filter(Boolean).map((sql)=>db.prepare(sql)));
  const migrated = await db.prepare('SELECT upload_state FROM media WHERE id=?').bind(legacyMediaId).first<{ upload_state: string }>();
  legacyMediaMigrationPreserved = migrated?.upload_state === 'ready';
  await db.prepare('DELETE FROM media WHERE id=?').bind(legacyMediaId).run();
  await db.prepare('DELETE FROM users WHERE id=?').bind(legacyUserId).run();
});

it('applies forward media and E2EE migrations without losing existing D1 rows', () => {
  expect(legacyMediaMigrationPreserved).toBe(true);
});

beforeEach(async () => {
  const cleanup = [
    'DELETE FROM rate_limits',
    'DELETE FROM oidc_binding_transactions',
    'DELETE FROM oidc_identities',
    'DELETE FROM message_media',
    'DELETE FROM messages',
    'DELETE FROM group_invites',
    'DELETE FROM conversation_members',
    'DELETE FROM conversations',
    'DELETE FROM friend_requests',
    'DELETE FROM blocks',
    'DELETE FROM sessions',
    'DELETE FROM media',
    'DELETE FROM privacy_settings',
    'DELETE FROM users',
  ];
  await db.batch(cleanup.map((sql) => db.prepare(sql)));
  registrationSequence++;
});

describe('SparkChat on Cloudflare Workers', () => {
  it('serves health and safe API errors from the Worker', async () => {
    const response = await new Client().get('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const missing = await new Client().get('/api/not-a-route');
    expect(missing.status).toBe(401);
  });

  it('stores user-selected public HTTPS Webhook URIs without returning the secret URI', async () => {
    const client=await register('hook_user');
    const uri='https://hooks.example.net/services/secret-token';
    const saved=await client.request('/api/me/webhook',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uri})});
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({configured:true});
    const status=await client.get('/api/me/webhook');
    const statusText=await status.text();
    expect(JSON.parse(statusText)).toMatchObject({configured:true});
    expect(statusText).not.toContain(uri);
    const stored=await db.prepare('SELECT endpoint_url FROM user_webhooks WHERE user_id=(SELECT id FROM users WHERE username=?)').bind('hook_user').first<{endpoint_url:string}>();
    expect(stored?.endpoint_url).toBe(uri);
    const denied=await client.request('/api/me/webhook',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uri:'https://127.0.0.1/internal'})});
    expect(denied.status).toBe(400);
    expect((await denied.json() as {error:string}).error).toBe('INVALID_WEBHOOK_URL');
    expect((await client.delete('/api/me/webhook')).status).toBe(200);
    expect(await (await client.get('/api/me/webhook')).json()).toMatchObject({configured:false});
  });

  it('notifies only message recipients with a sender label and conversation link, never plaintext', async () => {
    const deliveries:Array<{url:string;init:RequestInit}> = [];
    const pending:Promise<unknown>[]=[];
    const executionContext={waitUntil:(promise:Promise<unknown>)=>pending.push(promise)} as unknown as ExecutionContext;
    vi.stubGlobal('fetch',async (url:string,init:RequestInit)=>{deliveries.push({url,init});return new Response(null,{status:204});});
    try{
      const sender=await register('notify_sender',runtimeEnv,executionContext);
      const recipient=await register('notify_receiver',runtimeEnv,executionContext);
      await becomeFriends(sender,recipient,'notify_receiver');
      const configured=await recipient.request('/api/me/webhook',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uri:'https://hooks.example.net/services/private-token'})});
      expect(configured.status).toBe(200);
      const conversation=await sender.post('/api/conversations/direct',{username:'notify_receiver'});
      expect(conversation.status).toBe(201);
      const conversationId=(await conversation.json() as {conversationId:string}).conversationId;
      const sent=await sendEncryptedMessage(sender,conversationId,'THIS MESSAGE BODY MUST NEVER REACH THE WEBHOOK');
      expect(sent.status).toBe(201);
      await Promise.all(pending);
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]?.url).toBe('https://hooks.example.net/services/private-token');
      const payload=JSON.parse(String(deliveries[0]?.init.body));
      expect(payload.type).toBe('message.received');
      expect(payload.senderName).toBe('notify_sender');
      expect(payload.notification.body).toBe('你收到了来自notify_sender的新消息。点击链接查看');
      expect(payload.notification.actionUrl).toBe(`https://sparkchat.test/?conversation=${conversationId}`);
      expect(payload).not.toHaveProperty('body');
      expect(JSON.stringify(payload)).not.toContain('THIS MESSAGE BODY MUST NEVER REACH THE WEBHOOK');
      expect(payload).not.toHaveProperty('encryptedPayload');
    }finally{vi.unstubAllGlobals();}
  });

  it('keeps a stored message successful when webhook privacy lookup fails', async () => {
    const pending:Promise<unknown>[]=[];
    const executionContext={waitUntil:(promise:Promise<unknown>)=>pending.push(promise)} as unknown as ExecutionContext;
    const sender=await register('notify_failure_sender',runtimeEnv,executionContext);
    const recipient=await register('notify_failure_receiver',runtimeEnv,executionContext);
    await becomeFriends(sender,recipient,'notify_failure_receiver');
    await recipient.request('/api/me/webhook',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uri:'https://hooks.example.net/notify-failure'})});
    const conversation=await sender.post('/api/conversations/direct',{username:'notify_failure_receiver'});
    const conversationId=(await conversation.json() as {conversationId:string}).conversationId;
    const identity=identities.get(sender)!;
    const [user,keys]=await Promise.all([account(sender),sender.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json() as Promise<ConversationKeys>)]);
    const messageId=crypto.randomUUID().replaceAll('-','').toLowerCase();
    const encryptedPayload=await sealMessage(identity,user.cryptoUserId,conversationId,keys.epoch,messageId,'消息通知查询异常',[],keys.members);
    let messageStored=false;
    const failingDb=new Proxy(db,{
      get(target,property){
        if(property==='prepare')return (sql:string)=>{
          if(messageStored&&sql.includes('FROM privacy_settings'))throw new Error('injected webhook privacy lookup failure');
          return target.prepare(sql);
        };
        if(property==='batch')return async (statements:Parameters<D1Database['batch']>[0])=>{
          const results=await target.batch(statements);
          messageStored=true;
          return results;
        };
        const value=Reflect.get(target,property,target);
        return typeof value==='function'?value.bind(target):value;
      },
    });
    const failingClient=new Client({...runtimeEnv,DB:failingDb},executionContext);
    failingClient.cookie=sender.cookie;
    identities.set(failingClient,identity);
    const sent=await failingClient.post(`/api/conversations/${conversationId}/messages`,{messageId,encryptedPayload,attachmentIds:[],replyToMessageId:null});
    expect(messageStored).toBe(true);
    expect(sent.status).toBe(201);
    await Promise.all(pending);
    const stored=await db.prepare('SELECT id FROM messages WHERE id=?').bind(messageId).first<{id:string}>();
    expect(stored?.id).toBe(messageId);
  });

  it('creates PBKDF2-backed accounts and sets an HttpOnly, strict session cookie', async () => {
    const client = new Client();
    const identity=await createIdentity('User_01');
    const response = await client.post('/api/auth/register', {
      username: 'User_01', nickname: 'A', password: 'correct-horse-battery-staple',
      encryptionPublicKey:identity.encryptionPublicKey,signingPublicKey:identity.signingPublicKey,
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(response.headers.get('set-cookie')).toMatch(/SameSite=Strict/);
    expect(response.headers.get('set-cookie')).toMatch(/Secure/);
    const stored = await db.prepare('SELECT username,password_hash FROM users').first<{ username: string; password_hash: string }>();
    expect(stored?.username).toBe('user_01');
    expect(stored?.password_hash).toMatch(/^pbkdf2\$600000\$sha256\$/);
    expect(stored?.password_hash).not.toContain('correct-horse');
    const me = await client.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.headers.get('cache-control')).toBe('no-store');
    const invalid = await new Client().post('/api/auth/register', { username: 'ab', nickname: 'X', password: 'short' });
    expect(invalid.status).toBe(400);
  });

  it('keeps profile fields independently private and builds only fixed SparkCall links', async () => {
    const viewer = await register(`viewer${registrationSequence}`);
    const owner = await register(`owner${registrationSequence}`);
    const search = await viewer.get(`/api/users?q=owner${registrationSequence}`);
    const results = (await search.json() as { users: Array<Record<string, unknown>> }).users;
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ nickname: null, avatarUrl: null, sparkCallUrl: null, presence: null });
    const visible = await owner.patch('/api/me/privacy', { nicknameVisibility: 'all', sparkCallVisibility: 'all' });
    expect(visible.status).toBe(200);
    const profileResponse = await viewer.get(`/api/users/owner${registrationSequence}`);
    const profile = (await profileResponse.json() as { profile: Record<string, unknown> }).profile;
    expect(profile.nickname).toBe(`Name owner${registrationSequence}`);
    expect(profile.sparkCallUrl).toBe(`https://call.eg.com/makecall/owner${registrationSequence}.call`);
    const malicious = await owner.patch('/api/me', { sparkCallUsername: 'other.example/path' });
    expect(malicious.status).toBe(400);
  });

  it('shows a profile owner’s friend list only within their friendsVisibility scope', async () => {
    const aliceName = `alice${registrationSequence}`;
    const bobName = `bob${registrationSequence}`;
    const visitorName = `visit${registrationSequence}`;
    const alice = await register(aliceName);
    const bob = await register(bobName);
    const visitor = await register(visitorName);
    await becomeFriends(alice, bob, bobName);
    const hiddenResponse = await visitor.get(`/api/users/${aliceName}`);
    const hiddenProfile = (await hiddenResponse.json() as { profile: Record<string, unknown> }).profile;
    expect(hiddenProfile).not.toHaveProperty('friends');
    await alice.patch('/api/me/privacy', { friendsVisibility: 'all' });
    const visibleResponse = await visitor.get(`/api/users/${aliceName}`);
    const visibleProfile = (await visibleResponse.json() as { profile: { friends: Array<{ username: string | null }> } }).profile;
    expect(visibleProfile.friends.map((friend) => friend.username)).toEqual([bobName]);
  });

  it('enforces the recipient direct-message setting after a conversation exists', async () => {
    const aliceName = `alice${registrationSequence}`;
    const bobName = `bob${registrationSequence}`;
    const alice = await register(aliceName);
    const bob = await register(bobName);
    await becomeFriends(alice, bob, bobName);
    const created = await alice.post('/api/conversations/direct', { username: bobName });
    const conversationId = (await created.json() as { conversationId: string }).conversationId;
    const sent = await sendEncryptedMessage(alice,conversationId,'**hello**');
    expect(sent.status).toBe(201);
    const plainTextAttempt=await alice.post(`/api/conversations/${conversationId}/messages`,{body:'server must not receive this'});
    expect(plainTextAttempt.status).toBe(400);
    await bob.patch('/api/me/privacy', { directMessages: 'closed' });
    const denied = await alice.post(`/api/conversations/${conversationId}/messages`, { body: 'not allowed' });
    expect(denied.status, await denied.clone().text()).toBe(403);
    const history = await bob.get(`/api/conversations/${conversationId}/messages`);
    const message=((await history.json()) as { messages: Array<{id:string;body:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>}> }).messages[0];
    expect(message.body).toBe('');
    expect(message.encryptedPayload.version).toBe(1);
    expect(await decryptTestMessage(bob,conversationId,message)).toBe('**hello**');
    const stored=await db.prepare('SELECT body,encrypted_payload FROM messages WHERE id=?').bind(message.id).first<{body:string;encrypted_payload:string}>();
    expect(stored?.body).toBe('');
    expect(stored?.encrypted_payload).not.toContain('**hello**');
  });

  it('supports signed replies, ciphertext edits, idempotent reactions and content-clearing deletion', async () => {
    const aliceName=`interactalice${registrationSequence}`;const bobName=`interactbob${registrationSequence}`;
    const alice=await register(aliceName);const bob=await register(bobName);await becomeFriends(alice,bob,bobName);
    const direct=await alice.post('/api/conversations/direct',{username:bobName});const conversationId=(await direct.json() as {conversationId:string}).conversationId;
    expect((await sendEncryptedMessage(alice,conversationId,'original text')).status).toBe(201);
    const firstHistory=(await alice.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;attachmentIds:string[];replyToMessageId:string|null;encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>}>};
    const original=firstHistory.messages[0]!;const originalId=original.id;
    expect((await alice.post(`/api/conversations/${conversationId}/messages`,{messageId:originalId,attachmentIds:original.attachmentIds,replyToMessageId:original.replyToMessageId,encryptedPayload:original.encryptedPayload})).status).toBe(200);
    expect((await sendEncryptedMessage(bob,conversationId,'a signed reply',[],originalId)).status).toBe(201);
    const replyHistory=(await alice.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>;replyToMessageId:string|null}>};
    const reply=replyHistory.messages.find((message)=>message.replyToMessageId===originalId)!;
    expect(reply).toBeTruthy();
    expect(await decryptTestMessage(alice,conversationId,reply)).toBe('a signed reply');

    const bobIdentity=identities.get(bob)!;const bobUser=await account(bob);const keys=(await bob.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json())) as ConversationKeys;
    const tamperedId=crypto.randomUUID().replaceAll('-','').toLowerCase();
    const replyEnvelope=await sealMessage(bobIdentity,bobUser.cryptoUserId,conversationId,keys.epoch,tamperedId,'reply binding',[],keys.members,originalId);
    const tamperedReply=await bob.post(`/api/conversations/${conversationId}/messages`,{messageId:tamperedId,encryptedPayload:replyEnvelope,attachmentIds:[],replyToMessageId:null});
    expect(tamperedReply.status).toBe(400);

    const aliceIdentity=identities.get(alice)!;const aliceUser=await account(alice);const aliceKeys=(await alice.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json())) as ConversationKeys;
    const editedPayload=await sealMessage(aliceIdentity,aliceUser.cryptoUserId,conversationId,aliceKeys.epoch,originalId,'edited text',[],aliceKeys.members);
    const edited=await alice.request(`/api/conversations/${conversationId}/messages/${originalId}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({messageId:originalId,encryptedPayload:editedPayload,attachmentIds:[],replyToMessageId:null})});
    expect(edited.status).toBe(200);
    const afterEdit=(await bob.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;editedAt:string|null;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>;replyToMessageId:string|null}>};
    const editedMessage=afterEdit.messages.find((message)=>message.id===originalId)!;
    expect(editedMessage.editedAt).toBeTruthy();
    expect(await decryptTestMessage(bob,conversationId,editedMessage)).toBe('edited text');

    expect((await bob.post(`/api/conversations/${conversationId}/messages/${originalId}/reactions`,{emoji:'👍'})).status).toBe(200);
    expect((await bob.post(`/api/conversations/${conversationId}/messages/${originalId}/reactions`,{emoji:'👍'})).status).toBe(200);
    expect((await bob.post(`/api/conversations/${conversationId}/messages/${originalId}/reactions`,{emoji:'🤖'})).status).toBe(400);
    const reacted=(await bob.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;reactions:Array<{emoji:string;count:number;reactedByMe:boolean}>}>};
    expect(reacted.messages.find((message)=>message.id===originalId)?.reactions).toEqual([{emoji:'👍',count:1,reactedByMe:true}]);

    expect((await alice.delete(`/api/conversations/${conversationId}/messages/${originalId}`)).status).toBe(200);
    const deleted=(await bob.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;body:string;encryptedPayload:unknown;attachmentIds:string[];deletedAt:string|null;reactions:unknown[]}>};
    const tombstone=deleted.messages.find((message)=>message.id===originalId)!;
    expect(tombstone.deletedAt).toBeTruthy();expect(tombstone.body).toBe('');expect(tombstone.encryptedPayload).toBeNull();expect(tombstone.attachmentIds).toEqual([]);expect(tombstone.reactions).toEqual([]);
    expect((await bob.delete(`/api/conversations/${conversationId}/messages/${originalId}`)).status).toBe(404);
    expect((await db.prepare('SELECT body,encrypted_payload FROM messages WHERE id=?').bind(originalId).first<{body:string;encrypted_payload:string|null}>())?.encrypted_payload).toBeNull();
  });

  it('rejects a modified ciphertext when its sender signature no longer matches', async () => {
    const aliceName=`sigalice${registrationSequence}`;const bobName=`sigbob${registrationSequence}`;
    const alice=await register(aliceName);const bob=await register(bobName);await becomeFriends(alice,bob,bobName);
    const direct=await alice.post('/api/conversations/direct',{username:bobName});const conversationId=(await direct.json() as {conversationId:string}).conversationId;
    const identity=identities.get(alice)!;const user=await account(alice);const keys=(await alice.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json())) as ConversationKeys;
    const messageId=crypto.randomUUID().replaceAll('-','').toLowerCase();const valid=await sealMessage(identity,user.cryptoUserId,conversationId,keys.epoch,messageId,'signed plaintext',[],keys.members);
    const final=valid.ciphertext.at(-1)==='A'?'B':'A';const tampered={...valid,ciphertext:`${valid.ciphertext.slice(0,-1)}${final}`};
    const rejected=await alice.post(`/api/conversations/${conversationId}/messages`,{messageId,encryptedPayload:tampered,attachmentIds:[]});
    expect(rejected.status).toBe(400);expect((await bob.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json()) as {messages:unknown[]}).messages).toHaveLength(0);
  });

  it('does not add a group invitee until they explicitly accept', async () => {
    const ownerName = `owner${registrationSequence}`;
    const guestName = `guest${registrationSequence}`;
    const owner = await register(ownerName);
    const guest = await register(guestName);
    await becomeFriends(owner, guest, guestName);
    const created = await owner.post('/api/groups', { title: 'Consent test' });
    const conversationId = (await created.json() as { conversationId: string }).conversationId;
    const invited = await owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] });
    expect(invited.status).toBe(201);
    const conversations = await guest.get('/api/conversations');
    expect(((await conversations.json()) as { conversations: unknown[] }).conversations).toHaveLength(0);
    expect((await guest.get(`/api/conversations/${conversationId}/messages`)).status).toBe(404);
    const pending = await guest.get('/api/group-invites');
    expect(pending.status, await pending.clone().text()).toBe(200);
    const invite = ((await pending.json()) as { invites: Array<{ id: string; title: string }> }).invites[0];
    expect(invite.title).toBe('Consent test');
    const accepted = await guest.post(`/api/group-invites/${invite.id}/accept`);
    expect(accepted.status).toBe(200);
    expect((await guest.get('/api/conversations').then((r) => r.json()) as { conversations: unknown[] }).conversations).toHaveLength(1);
  });

  it('limits each group message key to members active in its signed epoch', async () => {
    const ownerName=`epochowner${registrationSequence}`;const guestName=`epochguest${registrationSequence}`;
    const owner=await register(ownerName);const guest=await register(guestName);await becomeFriends(owner,guest,guestName);
    const created=await owner.post('/api/groups',{title:'Epoch confidentiality'});const conversationId=(await created.json() as {conversationId:string}).conversationId;
    const before=((await owner.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json())) as ConversationKeys).epoch;
    expect((await sendEncryptedMessage(owner,conversationId,'before invitation')).status).toBe(201);
    await owner.post(`/api/groups/${conversationId}/invites`,{usernames:[guestName]});
    const invite=((await guest.get('/api/group-invites').then((response)=>response.json())) as {invites:Array<{id:string}>}).invites[0];
    await guest.post(`/api/group-invites/${invite.id}/accept`);
    const after=((await guest.get(`/api/conversations/${conversationId}/keys`).then((response)=>response.json())) as ConversationKeys).epoch;
    expect(after).toBe(before+1);
    const guestId=(await account(guest)).cryptoUserId;
    const history=((await guest.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;body:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>}>}).messages;
    const old=history[0];
    expect(old.encryptedPayload.recipients.some((recipient)=>recipient.userId===guestId)).toBe(false);
    await expect(decryptTestMessage(guest,conversationId,old)).rejects.toThrow();
    const newMessage=await sendEncryptedMessage(owner,conversationId,'after invitation');
    expect(newMessage.status).toBe(201);
    const current=((await guest.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;body:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>}>}).messages;
    expect(await decryptTestMessage(guest,conversationId,current.at(-1)!)).toBe('after invitation');
    expect((await owner.delete(`/api/groups/${conversationId}/members/${guestName}`)).status).toBe(200);
    const removedSend=await sendEncryptedMessage(owner,conversationId,'after removal');expect(removedSend.status).toBe(201);const removedMessageId=(await removedSend.json() as {messageId:string}).messageId;
    const stored=await db.prepare('SELECT encrypted_payload FROM messages WHERE id=?').bind(removedMessageId).first<{encrypted_payload:string}>();
    expect((JSON.parse(stored!.encrypted_payload) as EncryptedMessage).recipients.map((recipient)=>recipient.userId)).not.toContain(guestId);
    expect((await guest.get(`/api/conversations/${conversationId}/messages`)).status).toBe(404);
  });

  it('releases a group capacity slot when an invite is declined and permits a fresh invite', async () => {
    const ownerName = `declowner${registrationSequence}`;
    const guestName = `declguest${registrationSequence}`;
    const owner = await register(ownerName);
    const guest = await register(guestName);
    await becomeFriends(owner, guest, guestName);
    const group = await owner.post('/api/groups', { title: 'Declined invite' });
    const conversationId = (await group.json() as { conversationId: string }).conversationId;
    await owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] });
    const invite = ((await guest.get('/api/group-invites').then((r) => r.json())) as { invites: Array<{ id: string }> }).invites[0];
    expect((await guest.post(`/api/group-invites/${invite.id}/decline`)).status).toBe(200);
    const membership = await db.prepare('SELECT status FROM conversation_members WHERE conversation_id=? AND user_id=(SELECT id FROM users WHERE username=?)').bind(conversationId, guestName).first<{ status: string }>();
    expect(membership?.status).toBe('left');
    expect((await owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] })).status).toBe(201);
    const renewed = ((await guest.get('/api/group-invites').then((r) => r.json())) as { invites: Array<{ id: string }> }).invites[0];
    expect((await guest.post(`/api/group-invites/${renewed.id}/accept`)).status).toBe(200);
  });

  it('lets active group members view the roster, members leave, and only owners remove members', async () => {
    const ownerName = `manageowner${registrationSequence}`;
    const guestName = `manageguest${registrationSequence}`;
    const outsiderName = `manageother${registrationSequence}`;
    const owner = await register(ownerName);
    const guest = await register(guestName);
    const outsider = await register(outsiderName);
    await becomeFriends(owner, guest, guestName);
    const group = await owner.post('/api/groups', { title: 'Membership management' });
    const conversationId = (await group.json() as { conversationId: string }).conversationId;
    await owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] });
    const invitation = ((await guest.get('/api/group-invites').then((r) => r.json())) as { invites: Array<{ id: string }> }).invites[0];
    await guest.post(`/api/group-invites/${invitation.id}/accept`);
    const roster = ((await owner.get(`/api/groups/${conversationId}/members`).then((r) => r.json())) as { members: Array<{ username: string; role: string }> }).members;
    expect(roster.map((item) => [item.username, item.role])).toEqual([[ownerName, 'owner'], [guestName, 'member']]);
    expect((await outsider.get(`/api/groups/${conversationId}/members`)).status).toBe(404);
    expect((await guest.delete(`/api/groups/${conversationId}/members/${ownerName}`)).status).toBe(403);
    expect((await guest.post(`/api/groups/${conversationId}/leave`)).status).toBe(200);
    expect((await guest.get(`/api/conversations/${conversationId}/messages`)).status).toBe(404);
    expect((await owner.post(`/api/groups/${conversationId}/leave`)).status).toBe(409);
    await owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] });
    const renewed = ((await guest.get('/api/group-invites').then((r) => r.json())) as { invites: Array<{ id: string }> }).invites[0];
    await guest.post(`/api/group-invites/${renewed.id}/accept`);
    expect((await owner.delete(`/api/groups/${conversationId}/members/${guestName}`)).status).toBe(200);
    expect((await guest.get(`/api/conversations/${conversationId}/messages`)).status).toBe(404);
  });

  it('sorts chats by the latest visible message and hides blocked group-message previews', async () => {
    const ownerName = `previewowner${registrationSequence}`;
    const guestName = `previewguest${registrationSequence}`;
    const owner = await register(ownerName);
    const guest = await register(guestName);
    await becomeFriends(owner, guest, guestName);
    const olderGroup = await owner.post('/api/groups', { title: 'Older group' });
    const olderId = (await olderGroup.json() as { conversationId: string }).conversationId;
    const newerGroup = await owner.post('/api/groups', { title: 'Newer group' });
    const newerId = (await newerGroup.json() as { conversationId: string }).conversationId;
    expect((await sendEncryptedMessage(owner,newerId,'Newer visible message')).status).toBe(201);
    await owner.post(`/api/groups/${olderId}/invites`, { usernames: [guestName] });
    const invite = ((await guest.get('/api/group-invites').then((r) => r.json())) as { invites: Array<{ id: string }> }).invites[0];
    await guest.post(`/api/group-invites/${invite.id}/accept`);
    expect((await sendEncryptedMessage(owner,olderId,'Latest visible message')).status).toBe(201);
    expect((await sendEncryptedMessage(guest,olderId,'Secret blocked preview')).status).toBe(201);
    expect((await owner.post('/api/blocks', { username: guestName })).status).toBe(201);
    const conversations = ((await owner.get('/api/conversations').then((r) => r.json())) as { conversations: Array<{ title: string; lastMessage: string;lastMessageEncrypted:boolean }> }).conversations;
    expect(conversations[0]).toMatchObject({ title: 'Older group', lastMessage: '',lastMessageEncrypted:true });
    expect(JSON.stringify(conversations)).not.toContain('Secret blocked preview');
  });

  it('handles concurrent duplicate group invitations without reporting unrelated pending rows', async () => {
    const ownerName = `parallelowner${registrationSequence}`;
    const guestName = `parallelguest${registrationSequence}`;
    const owner = await register(ownerName);
    const guest = await register(guestName);
    await becomeFriends(owner, guest, guestName);
    const group = await owner.post('/api/groups', { title: 'Concurrent invite test' });
    const conversationId = (await group.json() as { conversationId: string }).conversationId;
    const responses = await Promise.all([
      owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] }),
      owner.post(`/api/groups/${conversationId}/invites`, { usernames: [guestName] }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    for (const response of responses) expect((await response.json() as { invited: string[] }).invited).toEqual([guestName]);
    const inviteCount = await db.prepare('SELECT COUNT(*) AS count FROM group_invites WHERE conversation_id=?').bind(conversationId).first<{ count: number }>();
    const memberCount = await db.prepare("SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id=? AND status IN ('active','invited')").bind(conversationId).first<{ count: number }>();
    expect(inviteCount?.count).toBe(1);
    expect(memberCount?.count).toBe(2);
  });

  it('makes blocking take priority and removes the friendship and pending group invite', async () => {
    const aliceName = `alice${registrationSequence}`;
    const bobName = `bob${registrationSequence}`;
    const alice = await register(aliceName);
    const bob = await register(bobName);
    await becomeFriends(alice, bob, bobName);
    const group = await bob.post('/api/groups', { title: 'Pending invite cleanup' });
    const groupId = (await group.json() as { conversationId: string }).conversationId;
    expect((await bob.post(`/api/groups/${groupId}/invites`, { usernames: [aliceName] })).status).toBe(201);
    const direct = await alice.post('/api/conversations/direct', { username: bobName });
    const directId = (await direct.json() as { conversationId: string }).conversationId;
    expect((await alice.post(`/api/conversations/${directId}/block`)).status).toBe(201);
    expect(((await alice.get('/api/friends').then((r) => r.json())) as { friends: unknown[] }).friends).toHaveLength(0);
    expect(((await alice.get('/api/group-invites').then((r) => r.json())) as { invites: unknown[] }).invites).toHaveLength(0);
    const inviteStatus = await db.prepare('SELECT status FROM group_invites WHERE conversation_id=?').bind(groupId).first<{ status: string }>();
    expect(inviteStatus?.status).toBe('cancelled');
    expect((await bob.post('/api/friend-requests', { username: aliceName })).status).toBe(403);
    expect((await bob.get(`/api/conversations/${directId}/messages`)).status).toBe(404);
  });

  it('keeps R2 files private until a message references them', async () => {
    const senderName = `sender${registrationSequence}`;
    const recipientName = `recv${registrationSequence}`;
    const sender = await register(senderName);
    const recipient = await register(recipientName);
    await becomeFriends(sender, recipient, recipientName);
    const direct = await sender.post('/api/conversations/direct', { username: recipientName });
    const conversationId = (await direct.json() as { conversationId: string }).conversationId;
    const mediaId=crypto.randomUUID().replaceAll('-','').toLowerCase();
    const encrypted=await encryptAttachment(await new Blob(['private notes']).arrayBuffer(),mediaId);
    const encryptedBytes=new Uint8Array(new ArrayBuffer(encrypted.ciphertext.byteLength));encryptedBytes.set(encrypted.ciphertext);
    const form = new FormData();
    form.set('purpose', 'attachment');
    form.set('file', new File([encryptedBytes.buffer], 'encrypted.bin', { type: 'application/octet-stream' }));
    form.set('mediaId',mediaId);
    const upload = await sender.post('/api/media', form);
    expect(upload.status, await upload.clone().text()).toBe(201);
    const media = await upload.json() as { url: string; mediaId: string };
    expect(media.url).toContain('?name=encrypted.bin');
    expect((await recipient.get(media.url)).status).toBe(404);
    const encryptedReference=`/api/media/${mediaId}?name=notes.txt#sc-e2ee=v1.${encrypted.key}.${encrypted.iv}`;
    const sent = await sendEncryptedMessage(sender,conversationId,`See file<${encryptedReference}>`,[mediaId]);
    expect(sent.status).toBe(201);
    const download = await recipient.get(media.url);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toContain('application/octet-stream');
    expect(download.headers.get('content-disposition')).toContain('attachment');
    const storedCiphertext=await download.arrayBuffer();
    expect(new TextDecoder().decode(storedCiphertext)).not.toContain('private notes');
    expect(new TextDecoder().decode(await decryptAttachment(storedCiphertext,mediaId,encrypted.key,encrypted.iv))).toBe('private notes');
    const history=((await recipient.get(`/api/conversations/${conversationId}/messages`).then((response)=>response.json())) as {messages:Array<{id:string;body:string;senderUserId:string;attachmentIds:string[];encryptedPayload:NonNullable<import('../src/client/types.js').ChatMessage['encryptedPayload']>}>}).messages[0];
    expect(await decryptTestMessage(recipient,conversationId,history)).toContain(encryptedReference);
    const metadata=await db.prepare('SELECT original_name,mime_type FROM media WHERE id=?').bind(mediaId).first<{original_name:string;mime_type:string}>();
    expect(metadata).toMatchObject({original_name:'encrypted.bin',mime_type:'application/octet-stream'});
    expect(JSON.stringify(metadata)).not.toContain('notes.txt');
    expect((await sender.delete(`/api/media/${media.mediaId}`)).status).toBe(409);
    const owner = await db.prepare('SELECT object_key FROM media WHERE id=?').bind(media.mediaId).first<{ object_key: string }>();
    expect(owner?.object_key).toMatch(/^media\/[a-f0-9]{32}$/);
  });

  it('caps streamed multipart bodies even when Content-Length is missing', async () => {
    const owner = await register(`stream${registrationSequence}`);
    const maxBodyBytes = 20 * 1024 * 1024 + 16 + 64 * 1024;
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const size = Math.min(1024 * 1024, maxBodyBytes + 1 - sent);
        sent += size;
        controller.enqueue(new Uint8Array(size));
        if (sent > maxBodyBytes) controller.close();
      },
    });
    const response = await owner.request('/api/media', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=large' },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(response.status, await response.text()).toBe(413);
  });

  it('caps streamed JSON bodies before buffering oversized writes', async () => {
    const owner = await register(`jsonstream${registrationSequence}`);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(256 * 1024 + 1));
        controller.close();
      },
    });
    const response = await owner.request('/api/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(response.status, await response.text()).toBe(413);
  });

  it('rejects cross-origin writes and missing CSRF marker', async () => {
    const request = new Request(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { Origin: 'https://attacker.example', 'X-SparkChat-Request': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `evil${registrationSequence}`, nickname: 'E', password: 'correct-horse-battery-staple' }),
    });
    expect((await worker.fetch(request)).status).toBe(403);
    const noHeader = new Request(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `evil${registrationSequence}`, nickname: 'E', password: 'correct-horse-battery-staple' }),
    });
    expect((await worker.fetch(noHeader)).status).toBe(403);
  });

  it('allows an owner to retry deletion of a media object already marked deleting', async () => {
    const owner = await register(`retry${registrationSequence}`);
    const form = new FormData();
    form.set('purpose', 'attachment');
    form.set('file', new File(['temporary'], 'temp.txt', { type: 'text/plain' }));
    const upload = await owner.post('/api/media', form);
    expect(upload.status, await upload.clone().text()).toBe(201);
    const media = await upload.json() as { mediaId: string };
    await db.prepare("UPDATE media SET status='deleting' WHERE id=?").bind(media.mediaId).run();
    const retried = await owner.delete(`/api/media/${media.mediaId}`);
    expect(retried.status).toBe(204);
    expect(await db.prepare('SELECT id FROM media WHERE id=?').bind(media.mediaId).first()).toBeNull();
  });

  it('keeps upload reservations recoverable without racing an active upload', async () => {
    const owner = await register(`uploadretry${registrationSequence}`);
    const form = new FormData();
    form.set('purpose', 'attachment');
    form.set('file', new File(['recoverable'], 'recoverable.txt', { type: 'text/plain' }));
    const upload = await owner.post('/api/media', form);
    expect(upload.status, await upload.clone().text()).toBe(201);
    const media = await upload.json() as { mediaId: string };
    await db.prepare("UPDATE media SET status='deleting',upload_state='uploading' WHERE id=?").bind(media.mediaId).run();
    expect((await owner.delete(`/api/media/${media.mediaId}`)).status).toBe(409);
    await db.prepare("UPDATE media SET created_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(media.mediaId).run();
    const retried = await owner.delete(`/api/media/${media.mediaId}`);
    expect(retried.status, await retried.clone().text()).toBe(204);
    expect(await db.prepare('SELECT id FROM media WHERE id=?').bind(media.mediaId).first()).toBeNull();
  });

  it('keeps a retryable D1 record when both the R2 upload and cleanup fail', async () => {
    const owner = await register(`r2fail${registrationSequence}`);
    const mediaId = 'abcdef0123456789abcdef0123456789';
    const failingMedia: R2Bucket = {
      put: async () => { throw new Error('simulated R2 upload failure'); },
      get: (key) => runtimeEnv.MEDIA.get(key),
      delete: async () => { throw new Error('simulated R2 cleanup failure'); },
    };
    const failingEnv: Env = { DB: runtimeEnv.DB, MEDIA: failingMedia, ASSETS: runtimeEnv.ASSETS };
    const failingClient = new Client(failingEnv);
    failingClient.cookie = owner.cookie;
    const form = new FormData();
    form.set('purpose', 'attachment');
    form.set('file', new File(['failed upload'], 'failed.txt', { type: 'text/plain' }));
    form.set('mediaId', mediaId);
    const upload = await failingClient.post('/api/media', form);
    expect(upload.status).toBe(500);
    const failedRow = await db.prepare('SELECT status,upload_state FROM media WHERE id=?').bind(mediaId).first<{ status: string; upload_state: string }>();
    expect(failedRow).toEqual({ status: 'deleting', upload_state: 'ready' });
    const retryClient = new Client(runtimeEnv);
    retryClient.cookie = owner.cookie;
    expect((await retryClient.delete(`/api/media/${mediaId}`)).status).toBe(204);
    expect(await db.prepare('SELECT id FROM media WHERE id=?').bind(mediaId).first()).toBeNull();
  });

  it('keeps Chinese and English interface strings available', () => {
    expect(t('brand', 'zh-CN')).toBe('SparkChat');
    expect(t('directInfo', 'en-US')).toContain('Friendships apply only on this server');
    expect(t('directInfo', 'zh-CN')).toContain('仅属于当前服务器');
  });
});


describe('VoidID availability gate', () => {
  type VoidIdConfig = Pick<Env, 'VOIDID_CLIENT_ID' | 'VOIDID_CLIENT_SECRET' | 'VOIDID_REDIRECT_URI'>;
  function configuredEnv(overrides: Partial<VoidIdConfig> = {}): Env {
    const config: VoidIdConfig = {
      VOIDID_CLIENT_ID: 'sparkchat-test-client',
      VOIDID_CLIENT_SECRET: 'test-only-secret',
      VOIDID_REDIRECT_URI,
      ...overrides,
    };
    return new Proxy(runtimeEnv, {
      get(target, property, receiver) {
        if (property === 'VOIDID_CLIENT_ID' || property === 'VOIDID_CLIENT_SECRET' || property === 'VOIDID_REDIRECT_URI') return config[property];
        return Reflect.get(target, property, receiver);
      },
    }) as Env;
  }
  const discovery = {
    issuer: VOIDID_ISSUER,
    authorization_endpoint: `${VOIDID_ISSUER}/oauth2/authorize`,
    token_endpoint: `${VOIDID_ISSUER}/oauth2/token`,
    userinfo_endpoint: `${VOIDID_ISSUER}/oauth2/userinfo`,
    jwks_uri: `${VOIDID_ISSUER}/jwks`,
  };
  async function availability(clientEnv: Env) {
    const response = await new Client(clientEnv).get('/api/auth/voidid/availability');
    return { response, body: await response.json() as { available: boolean } };
  }

  it('fails closed without every required configuration value and skips network probes', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      const incomplete = [
        configuredEnv({ VOIDID_CLIENT_ID: undefined }),
        configuredEnv({ VOIDID_CLIENT_SECRET: '' }),
        configuredEnv({ VOIDID_REDIRECT_URI: 'https://sparkchat.boomdee.dpdns.org/wrong-callback' }),
        configuredEnv({ VOIDID_CLIENT_ID: undefined, VOIDID_CLIENT_SECRET: undefined, VOIDID_REDIRECT_URI: undefined }),
      ];
      for (const clientEnv of incomplete) {
        const { response, body } = await availability(clientEnv);
        expect(response.status).toBe(200);
        expect(body).toEqual({ available: false });
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns available only when discovery and the VoidNexus health response are valid', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === VOIDID_HEALTH_URL) return new Response(JSON.stringify({ ok: true, service: 'VoidNexus', identity: 'VoidID' }), { status: 200 });
      return new Response(JSON.stringify(discovery), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const { response, body } = await availability(configuredEnv());
      expect(response.status).toBe(200);
      expect(body).toEqual({ available: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('hides the VoidID option when health or discovery is unavailable', async () => {
    const failingHealthFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === VOIDID_HEALTH_URL) return new Response(JSON.stringify({ ok: false }), { status: 503 });
      return new Response(JSON.stringify(discovery), { status: 200 });
    });
    vi.stubGlobal('fetch', failingHealthFetch);
    try {
      expect((await availability(configuredEnv())).body).toEqual({ available: false });
    } finally {
      vi.unstubAllGlobals();
    }

    const failingDiscoveryFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === VOIDID_HEALTH_URL) return new Response(JSON.stringify({ ok: true, service: 'VoidNexus', identity: 'VoidID' }), { status: 200 });
      return new Response('{}', { status: 502 });
    });
    vi.stubGlobal('fetch', failingDiscoveryFetch);
    try {
      expect((await availability(configuredEnv())).body).toEqual({ available: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails closed when the VoidNexus health endpoint redirects', async () => {
    const redirectingHealthFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      if (String(input) === VOIDID_HEALTH_URL) return Response.redirect('https://attacker.example/health', 302);
      return new Response(JSON.stringify(discovery), { status: 200 });
    });
    vi.stubGlobal('fetch', redirectingHealthFetch);
    try {
      expect((await availability(configuredEnv())).body).toEqual({ available: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('starts the authorization-code PKCE flow with state-bound HttpOnly cookies', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      return new Response(JSON.stringify(discovery), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const response = await new Client(configuredEnv()).get('/api/auth/voidid/start');
      expect(response.status).toBe(303);
      const authorizationUrl = new URL(response.headers.get('location') || 'https://invalid.example/');
      const cookies = response.headers.get('set-cookie') || '';
      const cookieValue = (name: string) => cookies.match(new RegExp(`${name}=([^;,\\s]+)`))?.[1] || null;
      const state = cookieValue(OIDC_STATE_COOKIE);
      const nonce = cookieValue(OIDC_NONCE_COOKIE);
      const verifier = cookieValue(OIDC_VERIFIER_COOKIE);
      expect(authorizationUrl.origin).toBe(new URL(discovery.authorization_endpoint).origin);
      expect(authorizationUrl.searchParams.get('response_type')).toBe('code');
      expect(authorizationUrl.searchParams.get('scope')).toBe('openid profile email');
      expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(VOIDID_REDIRECT_URI);
      expect(authorizationUrl.searchParams.get('state')).toBe(state);
      expect(authorizationUrl.searchParams.get('nonce')).toBe(nonce);
      expect(authorizationUrl.searchParams.get('code_challenge')).toBe(await pkceChallenge(verifier || ''));
      expect(authorizationUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(cookies).toContain('HttpOnly');
      expect(cookies).toContain('SameSite=Lax');
      expect(cookies).toContain('Secure');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rate-limits availability, start, and callback requests per connecting IP before upstream work', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === VOIDID_HEALTH_URL) return new Response(JSON.stringify({ ok: true, service: 'VoidNexus', identity: 'VoidID' }), { status: 200 });
      return new Response(JSON.stringify(discovery), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const clientEnv = configuredEnv();
    const requestFrom = (path: string, ip: string) => new Client(clientEnv).request(path, { headers: { 'CF-Connecting-IP': ip } });
    try {
      for (let i = 0; i < 11; i++) {
        const response = await requestFrom('/api/auth/voidid/availability', '203.0.113.20');
        expect(response.status).toBe(i < 10 ? 200 : 429);
      }
      expect(fetchMock).toHaveBeenCalledTimes(20);
      expect((await requestFrom('/api/auth/voidid/availability', '203.0.113.21')).status).toBe(200);

      for (let i = 0; i < 11; i++) {
        const response = await requestFrom('/api/auth/voidid/start', '203.0.113.22');
        expect(response.status).toBe(i < 10 ? 303 : 429);
      }
      expect(fetchMock).toHaveBeenCalledTimes(32);

      for (let i = 0; i < 11; i++) {
        const response = await requestFrom('/api/auth/voidid/callback', '203.0.113.23');
        expect(response.status).toBe(i < 10 ? 303 : 429);
      }
      expect(fetchMock).toHaveBeenCalledTimes(32);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('classifies a valid-state authorization denial before requiring an authorization code', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new Client(configuredEnv());
      client.cookie = `${OIDC_STATE_COOKIE}=denial-state; ${OIDC_NONCE_COOKIE}=denial-nonce; ${OIDC_VERIFIER_COOKIE}=denial-verifier`;
      const response = await client.get('/api/auth/voidid/callback?state=denial-state&error=access_denied');
      const destination = new URL(response.headers.get('location') || '/', origin);
      expect(response.status).toBe(303);
      expect(destination.searchParams.get('auth_error')).toBe('oidc_denied');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('explicit VoidID binding', () => {
  async function pending(client: Client, subject: string, status = 'pending', expires = new Date(Date.now() + 600000).toISOString()) {
    const token = `binding-token-${crypto.randomUUID()}`;
    await db.prepare('INSERT INTO oidc_binding_transactions(id,browser_hash,issuer,subject,status,expires_at) VALUES(?,?,?,?,?,?)')
      .bind(crypto.randomUUID().replaceAll('-', ''), await hashToken(token), 'https://account.boomdee.dpdns.org/api/auth', subject, status, expires).run();
    client.cookie = `sparkchat_oidc_binding=${token}`;
    return token;
  }
  it('does not auto-link an unbound OIDC subject by email and keeps the existing SparkChat session pending explicit binding', async () => {
    const clientId = 'spark chat:客户';
    const clientSecret = 'sëcret&+=:密码';
    const oidcEnv = new Proxy(runtimeEnv, {
      get(target, property, receiver) {
        if (property === 'VOIDID_CLIENT_ID') return clientId;
        if (property === 'VOIDID_CLIENT_SECRET') return clientSecret;
        if (property === 'VOIDID_REDIRECT_URI') return VOIDID_REDIRECT_URI;
        return Reflect.get(target, property, receiver);
      },
    }) as Env;
    const registered = await register(`emailbind${registrationSequence}`);
    const existing = await account(registered);
    const sessionsBefore = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(existing.cryptoUserId).first<{ count: number }>();
    const subject = `email-claim-${registrationSequence}`;
    const nonce = `nonce-${registrationSequence}`;
    const state = `state-${registrationSequence}`;
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey) as JsonWebKey & { kid?: string };
    jwk.kid = 'test-key';
    const encode = (value: unknown) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    };
    const encodeBytes = (bytes: Uint8Array) => {
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    };
    const signingInput = `${encode({ alg: 'ES256', kid: jwk.kid, typ: 'JWT' })}.${encode({
      iss: VOIDID_ISSUER, sub: subject, aud: clientId, exp: Math.floor(Date.now() / 1000) + 300,
      iat: Math.floor(Date.now() / 1000), nonce, email: 'shared@example.test', email_verified: true,
    })}`;
    const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, new TextEncoder().encode(signingInput)));
    const idToken = `${signingInput}.${encodeBytes(signature)}`;
    const discovery = {
      issuer: VOIDID_ISSUER,
      authorization_endpoint: `${VOIDID_ISSUER}/oauth2/authorize`,
      token_endpoint: `${VOIDID_ISSUER}/oauth2/token`,
      userinfo_endpoint: `${VOIDID_ISSUER}/oauth2/userinfo`,
      jwks_uri: `${VOIDID_ISSUER}/jwks`,
    };
    let tokenRequest: RequestInit | undefined;
    let redirectingEndpoint = '';
    const outboundOptions = new Map<string, RequestInit | undefined>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      outboundOptions.set(url, init);
      if (url === redirectingEndpoint) return Response.redirect('https://attacker.example/redirect-target', 302);
      if (url === `${VOIDID_ISSUER}/.well-known/openid-configuration`) return new Response(JSON.stringify(discovery), { status: 200 });
      if (url === discovery.token_endpoint) { tokenRequest = init; return new Response(JSON.stringify({ id_token: idToken, access_token: 'test-access-token', token_type: 'Bearer' }), { status: 200 }); }
      if (url === discovery.jwks_uri) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      if (url === discovery.userinfo_endpoint) return new Response(JSON.stringify({ sub: subject, email: 'shared@example.test' }), { status: 200 });
      return new Response('unexpected URL', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const browser = new Client(oidcEnv);
      browser.cookie = `${registered.cookie}; ${OIDC_STATE_COOKIE}=${state}; ${OIDC_NONCE_COOKIE}=${nonce}; ${OIDC_VERIFIER_COOKIE}=test-verifier`;
      const response = await browser.get(`/api/auth/voidid/callback?state=${state}&code=test-code`);
      expect(tokenRequest?.method).toBe('POST');
      const tokenHeaders = new Headers(tokenRequest?.headers);
      const encoded = (value: string) => new URLSearchParams([['value', value]]).toString().slice('value='.length);
      let binary = '';
      for (const byte of new TextEncoder().encode(`${encoded(clientId)}:${encoded(clientSecret)}`)) binary += String.fromCharCode(byte);
      expect(tokenHeaders.get('authorization')).toBe(`Basic ${btoa(binary)}`);
      const tokenBody = String(tokenRequest?.body);
      expect(tokenBody).toContain('grant_type=authorization_code');
      expect(tokenBody).toContain('code_verifier=test-verifier');
      expect(tokenBody).not.toContain('client_id');
      expect(tokenBody).not.toContain('client_secret');
      for (const endpoint of [`${VOIDID_ISSUER}/.well-known/openid-configuration`, discovery.token_endpoint, discovery.jwks_uri, discovery.userinfo_endpoint]) {
        expect(outboundOptions.get(endpoint)?.redirect).toBe('manual');
      }
      expect(response.status).toBe(303);
      const destination = new URL(response.headers.get('location') || '/', origin);
      expect(destination.searchParams.get('auth_bind')).toBe('1');
      expect(destination.searchParams.has('auth_error')).toBe(false);
      expect(response.headers.get('set-cookie') || '').not.toMatch(/sparkchat_session=/);
      expect(await db.prepare('SELECT user_id FROM oidc_identities WHERE issuer=? AND subject=?').bind(VOIDID_ISSUER, subject).first()).toBeNull();
      const pendingBinding = await db.prepare('SELECT user_id,status FROM oidc_binding_transactions WHERE issuer=? AND subject=?').bind(VOIDID_ISSUER, subject).first<{ user_id: string | null; status: string }>();
      expect(pendingBinding).toEqual({ user_id: null, status: 'pending' });
      const sessionsAfter = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(existing.cryptoUserId).first<{ count: number }>();
      expect(sessionsAfter?.count).toBe(sessionsBefore?.count);
      expect((await registered.get('/api/me')).status).toBe(200);

      const bindingToken = (response.headers.get('set-cookie') || '').match(/sparkchat_oidc_binding=([^;,\s]+)/)?.[1];
      expect(bindingToken).toBeTruthy();
      const bindingBrowser = new Client(oidcEnv);
      bindingBrowser.cookie = `${registered.cookie}; sparkchat_oidc_binding=${bindingToken}`;
      expect((await bindingBrowser.post('/api/auth/voidid/bind/reauth', { username: existing.username, password: 'correct-horse-battery-staple' })).status).toBe(200);
      const confirmation = await bindingBrowser.post('/api/auth/voidid/bind/confirm', {});
      expect(confirmation.status).toBe(200);
      expect(confirmation.headers.get('set-cookie')).not.toMatch(/sparkchat_session=/);
      expect(await db.prepare('SELECT user_id FROM oidc_identities WHERE issuer=? AND subject=?').bind(VOIDID_ISSUER, subject).first()).toEqual({ user_id: existing.cryptoUserId });
      expect((await registered.get('/api/me')).status).toBe(200);

      const alreadySignedIn = new Client(oidcEnv);
      alreadySignedIn.cookie = `${registered.cookie}; ${OIDC_STATE_COOKIE}=${state}; ${OIDC_NONCE_COOKIE}=${nonce}; ${OIDC_VERIFIER_COOKIE}=test-verifier`;
      const preserved = await alreadySignedIn.get(`/api/auth/voidid/callback?state=${state}&code=existing-session-code`);
      expect(preserved.status).toBe(303);
      expect(preserved.headers.get('location')).toBe(`${origin}/`);
      expect(preserved.headers.get('set-cookie')).not.toMatch(/sparkchat_session=/);
      expect((await registered.get('/api/me')).status).toBe(200);

      const nextLogin = new Client(oidcEnv);
      nextLogin.cookie = `${OIDC_STATE_COOKIE}=${state}; ${OIDC_NONCE_COOKIE}=${nonce}; ${OIDC_VERIFIER_COOKIE}=test-verifier`;
      const signedIn = await nextLogin.get(`/api/auth/voidid/callback?state=${state}&code=another-test-code`);
      expect(signedIn.status).toBe(303);
      expect(signedIn.headers.get('location')).toBe(`${origin}/`);
      expect(signedIn.headers.get('set-cookie')).toMatch(/sparkchat_session=/);
      const sessionToken = (signedIn.headers.get('set-cookie') || '').match(/sparkchat_session=([^;,\s]+)/)?.[1];
      expect(sessionToken).toBeTruthy();
      nextLogin.cookie = `sparkchat_session=${sessionToken}`;
      expect((await nextLogin.get('/api/me').then((r) => r.json()) as { user: { username: string } }).user.username).toBe(existing.username);

      for (const endpoint of [discovery.token_endpoint, discovery.jwks_uri, discovery.userinfo_endpoint]) {
        redirectingEndpoint = endpoint;
        const denied = new Client(oidcEnv);
        denied.cookie = `${OIDC_STATE_COOKIE}=${state}; ${OIDC_NONCE_COOKIE}=${nonce}; ${OIDC_VERIFIER_COOKIE}=test-verifier`;
        const failed = await denied.get(`/api/auth/voidid/callback?state=${state}&code=redirect-test`);
        expect(failed.status).toBe(303);
        expect(new URL(failed.headers.get('location') || '/', origin).searchParams.get('auth_error')).toBe('oidc_unavailable');
        expect(failed.headers.get('set-cookie') || '').not.toMatch(/sparkchat_session=/);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('requires password re-authentication and explicit confirmation, then preserves the existing account data', async () => {
    const old = await register(`bindold${registrationSequence}`);
    const oldAccount = await account(old);
    const transaction = await pending(new Client(), `subject-${registrationSequence}`);
    const browser = new Client(); browser.cookie = `sparkchat_oidc_binding=${transaction}`;
    expect((await browser.post('/api/auth/voidid/bind/reauth', { username: oldAccount.username, password: 'wrong-password' })).status).toBe(401);
    expect((await browser.post('/api/auth/voidid/bind/confirm', {})).status).toBe(409);
    expect((await browser.post('/api/auth/voidid/bind/reauth', { username: oldAccount.username, password: 'correct-horse-battery-staple' })).status).toBe(200);
    expect((await browser.post('/api/auth/voidid/bind/confirm', {})).status).toBe(200);
    const mapped = await db.prepare('SELECT user_id FROM oidc_identities WHERE subject=?').bind(`subject-${registrationSequence}`).first<{user_id:string}>();
    expect(mapped?.user_id).toBe(oldAccount.cryptoUserId);
    expect((await browser.get('/api/me')).status).toBe(200);
    expect((await browser.get('/api/me').then((r)=>r.json()) as {user:{username:string}}).user.username).toBe(oldAccount.username);
  });
  it('preserves the active session and cookie when a logged-in user confirms binding', async () => {
    const current = await register(`bindsession${registrationSequence}`);
    const currentAccount = await account(current);
    const before = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(currentAccount.cryptoUserId).first<{count:number}>();
    const browser = new Client();
    const token = await pending(browser, `session-${registrationSequence}`);
    browser.cookie = `${current.cookie}; sparkchat_oidc_binding=${token}`;
    expect((await browser.post('/api/auth/voidid/bind/reauth', { username: currentAccount.username, password: 'correct-horse-battery-staple' })).status).toBe(200);
    const confirmed = await browser.post('/api/auth/voidid/bind/confirm', {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get('set-cookie')).not.toMatch(/sparkchat_session=/);
    expect((await current.get('/api/me')).status).toBe(200);
    expect((await current.get('/api/me').then((r)=>r.json()) as {user:{username:string}}).user.username).toBe(currentAccount.username);
    const after = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(currentAccount.cryptoUserId).first<{count:number}>();
    expect(after?.count).toBe(before?.count);
  });
  it('does not write on cancellation or unconfirmed re-authentication', async () => {
    const client = new Client(); const token = await pending(client, `cancel-${registrationSequence}`);
    expect((await client.post('/api/auth/voidid/bind/cancel', {})).status).toBe(204);
    expect(await db.prepare('SELECT COUNT(*) AS count FROM oidc_identities WHERE subject=?').bind(`cancel-${registrationSequence}`).first<{count:number}>()).toMatchObject({count:0});
    expect((await client.post('/api/auth/voidid/bind/confirm', {})).status).toBe(401);
    expect(token).toBeTruthy();
  });
  it('does not write a binding or session when cancellation wins the confirmation race', async () => {
    const user = await register(`bindrace${registrationSequence}`);
    const userId = (await account(user)).cryptoUserId;
    const browser = new Client();
    const token = await pending(browser, `cancel-race-${registrationSequence}`, 'reauthenticated');
    await db.prepare('UPDATE oidc_binding_transactions SET user_id=? WHERE browser_hash=?').bind(userId, await hashToken(token)).run();
    const sessionsBefore = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(userId).first<{count:number}>();
    let releaseBatch!: () => void;
    let signalBatch!: () => void;
    const batchStarted = new Promise<void>((resolve) => { signalBatch = resolve; });
    const batchGate = new Promise<void>((resolve) => { releaseBatch = resolve; });
    let intercepted = false;
    const gatedDb = new Proxy(db, {
      get(target, property) {
        if (property === 'batch') return async (statements: Parameters<D1Database['batch']>[0]) => {
          if (!intercepted) { intercepted = true; signalBatch(); await batchGate; }
          return target.batch(statements);
        };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const confirming = new Client({ ...runtimeEnv, DB: gatedDb });
    confirming.cookie = `sparkchat_oidc_binding=${token}`;
    const confirmation = confirming.post('/api/auth/voidid/bind/confirm', {});
    await batchStarted;
    const cancelling = new Client();
    cancelling.cookie = `sparkchat_oidc_binding=${token}`;
    expect((await cancelling.post('/api/auth/voidid/bind/cancel', {})).status).toBe(204);
    releaseBatch();
    expect((await confirmation).status).toBe(409);
    expect(await db.prepare('SELECT COUNT(*) AS count FROM oidc_identities WHERE subject=?').bind(`cancel-race-${registrationSequence}`).first<{count:number}>()).toMatchObject({count:0});
    expect(await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(userId).first<{count:number}>()).toEqual(sessionsBefore);
  });
  it('only confirms a reauthenticated binding once when confirmation requests race', async () => {
    const user = await register(`bindconfirmrace${registrationSequence}`);
    const userId = (await account(user)).cryptoUserId;
    const transactionClient = new Client();
    const token = await pending(transactionClient, `confirm-race-${registrationSequence}`, 'reauthenticated');
    await db.prepare('UPDATE oidc_binding_transactions SET user_id=? WHERE browser_hash=?').bind(userId, await hashToken(token)).run();
    const sessionsBefore = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(userId).first<{count:number}>();
    let waiting = 0;
    let releaseBarrier!: () => void;
    let signalBarrier!: () => void;
    const barrierStarted = new Promise<void>((resolve) => { signalBarrier = resolve; });
    const barrier = new Promise<void>((resolve) => { releaseBarrier = resolve; });
    const gatedDb = new Proxy(db, {
      get(target, property) {
        if (property === 'batch') return async (statements: Parameters<D1Database['batch']>[0]) => {
          waiting += 1;
          if (waiting === 2) signalBarrier();
          await barrier;
          return target.batch(statements);
        };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const first = new Client({ ...runtimeEnv, DB: gatedDb });
    const second = new Client({ ...runtimeEnv, DB: gatedDb });
    first.cookie = `sparkchat_oidc_binding=${token}`;
    second.cookie = `sparkchat_oidc_binding=${token}`;
    const firstConfirmation = first.post('/api/auth/voidid/bind/confirm', {});
    const secondConfirmation = second.post('/api/auth/voidid/bind/confirm', {});
    await barrierStarted;
    releaseBarrier();
    const statuses = (await Promise.all([firstConfirmation, secondConfirmation])).map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409]);
    expect(await db.prepare('SELECT COUNT(*) AS count FROM oidc_identities WHERE subject=?').bind(`confirm-race-${registrationSequence}`).first<{count:number}>()).toMatchObject({count:1});
    const sessionsAfter = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id=?').bind(userId).first<{count:number}>();
    expect(sessionsAfter?.count).toBe((sessionsBefore?.count ?? 0) + 1);
  });
  it('rejects an already-bound subject and a second binding for the same user without overwriting either mapping', async () => {
    const firstClient = await register(`bindfirst${registrationSequence}`); const secondClient = await register(`bindsecond${registrationSequence}`);
    const firstUser = await account(firstClient); const secondUser = await account(secondClient);
    await db.prepare('INSERT INTO oidc_identities(issuer,subject,user_id) VALUES(?,?,?)').bind('https://account.boomdee.dpdns.org/api/auth', `occupied-${registrationSequence}`, firstUser.cryptoUserId).run();
    const browser = new Client(); const token = await pending(browser, `occupied-${registrationSequence}`, 'reauthenticated');
    await db.prepare('UPDATE oidc_binding_transactions SET user_id=? WHERE browser_hash=?').bind(secondUser.cryptoUserId, await hashToken(token)).run();
    expect((await browser.post('/api/auth/voidid/bind/confirm', {})).status).toBe(409);
    const count = await db.prepare('SELECT COUNT(*) AS count FROM oidc_identities WHERE subject=?').bind(`occupied-${registrationSequence}`).first<{count:number}>();
    expect(count?.count).toBe(1);
  });
  it('rejects expired and replayed pending transactions', async () => {
    const expired = new Client(); await pending(expired, `expired-${registrationSequence}`, 'pending', new Date(Date.now() - 1000).toISOString());
    expect((await expired.post('/api/auth/voidid/bind/reauth', { username: 'nobody', password: 'wrong' })).status).toBe(410);
    const replayUser = await register(`replayuser${registrationSequence}`); const replayAccount = await account(replayUser);
    const live = new Client(); await pending(live, `replay-${registrationSequence}`, 'reauthenticated');
    await db.prepare('UPDATE oidc_binding_transactions SET user_id=? WHERE subject=?').bind(replayAccount.cryptoUserId, `replay-${registrationSequence}`).run();
    expect((await live.post('/api/auth/voidid/bind/confirm', {})).status).toBe(200);
    expect((await live.post('/api/auth/voidid/bind/confirm', {})).status).toBe(401);
  });
});
