import { z } from 'zod';
import {
  all, first, run, statement, isConstraintError, type Env, type D1Statement, type MediaRow, type UserRow,
} from './platform.js';
import {
  ApiError, buildSparkCallUrl, hashPassword, hashToken,
  newId, newSessionToken, normalizeUsername, readCookie, safeOriginalName,
  validateSparkCallUsername, validateUsername, verifyPassword, setSessionCookie,
  clearSessionCookie, detectImageMime,
} from './domain.js';
import { isPublicEcKey, unsignedMessagePayload, type EncryptedMessage, type PublicEcKey } from '../shared/e2ee.js';
import {
  areFriends, canInviteToGroup, canSendDirectMessage, canSendFriendRequest,
  getPrivacy, groupMemberStatus, isBlockedEitherWay, mayView, type PrivacyRow,
} from './policy.js';
import { dispatchWebhook, safeWebhookUrl } from './webhook.js';
import { bindingCookie, clearBindingCookie, clearOidcCookie, fetchDiscovery, OIDC_BINDING_COOKIE, OIDC_NONCE_COOKIE, OIDC_STATE_COOKIE, OIDC_VERIFIER_COOKIE, oidcCookie, pkceChallenge, randomUrlSafe, readCookie as readOidcCookie, verifyIdToken, VOIDID_HEALTH_URL, VOIDID_ISSUER, VOIDID_REDIRECT_URI } from './oidc.js';

const COOKIE = 'sparkchat_session';
const MAX_ATTACHMENT = 20 * 1024 * 1024;
const MAX_AVATAR = 5 * 1024 * 1024;
const MAX_JSON_BODY = 256 * 1024;
const jsonHeaders = { 'content-type': 'application/json; charset=utf-8' };
const publicKeySchema = z.object({ kty:z.literal('EC'),crv:z.literal('P-256'),x:z.string().regex(/^[A-Za-z0-9_-]{43}$/),y:z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const wrappedKeySchema = z.object({ userId:z.string().regex(/^[a-f0-9]{32}$/),ephemeralPublicKey:publicKeySchema,iv:z.string().regex(/^[A-Za-z0-9_-]{16}$/),encryptedKey:z.string().regex(/^[A-Za-z0-9_-]{64}$/) }).strict();
const encryptedPayloadSchema = z.object({ version:z.literal(1),epoch:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),iv:z.string().regex(/^[A-Za-z0-9_-]{16}$/),ciphertext:z.string().regex(/^[A-Za-z0-9_-]{1,14000}$/),recipients:z.array(wrappedKeySchema).min(1).max(50),signature:z.string().regex(/^[A-Za-z0-9_-]{86}$/) }).strict();
const encryptedMessageSchema = z.object({ messageId:z.string().regex(/^[a-f0-9]{32}$/),encryptedPayload:encryptedPayloadSchema,attachmentIds:z.array(z.string().regex(/^[a-f0-9]{32}$/)).max(20),replyToMessageId:z.string().regex(/^[a-f0-9]{32}$/).nullable().optional().default(null) }).strict();
const privacyPatch = z.object({
  idVisibility: z.enum(['all','friends','self']).optional(), idDiscoverable: z.boolean().optional(),
  nicknameVisibility: z.enum(['all','friends','self']).optional(), avatarVisibility: z.enum(['all','friends','self']).optional(),
  sparkCallVisibility: z.enum(['all','friends','self']).optional(), presenceVisibility: z.enum(['all','friends','self']).optional(),
  friendsVisibility: z.enum(['all','friends','self']).optional(), directMessages: z.enum(['all','friends','closed']).optional(),
  friendRequests: z.enum(['all','closed']).optional(), groupInvites: z.enum(['all','friends','closed']).optional(),
}).strict();
const registerSchema = z.object({ username:z.string().min(3).max(32), nickname:z.string().trim().min(1).max(40), password:z.string().min(12).max(128), sparkCallUsername:z.string().trim().max(64).optional().default(''),encryptionPublicKey:publicKeySchema,signingPublicKey:publicKeySchema }).strict();

type Ctx = { request: Request; env: Env; url: URL; userId: string | null; executionContext?: ExecutionContext };
function err(status:number, code:string):never { throw new ApiError(status, code); }
function reply(data:unknown, status=200, headers?:HeadersInit) { const h=new Headers(jsonHeaders); if(headers) new Headers(headers).forEach((v,k)=>h.set(k,v)); return new Response(JSON.stringify(data),{status,headers:h}); }
function empty(status=204, headers?:HeadersInit) { return new Response(null,{status,headers}); }
function parse<T>(schema:z.ZodType<T>, value:unknown):T { const r=schema.safeParse(value); if(!r.success) err(400,'INVALID_INPUT'); return r.data; }
async function body(ctx: Ctx): Promise<unknown> {
  const declaredLength = Number(ctx.request.headers.get('content-length') || 0);
  if (declaredLength > MAX_JSON_BODY) err(413, 'REQUEST_TOO_LARGE');
  const bytes = await readBoundedBody(ctx.request, MAX_JSON_BODY, 'REQUEST_TOO_LARGE');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { err(400, 'INVALID_INPUT'); }
}
async function readBoundedBody(request: Request, maxBytes: number, tooLargeCode = 'FILE_TOO_LARGE'): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* the request is already over the limit */ }
        err(413, tooLargeCode);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    err(400, 'INVALID_INPUT');
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
function uid(ctx:Ctx):string { if(!ctx.userId) err(401,'AUTH_REQUIRED'); return ctx.userId; }
function pair(a:string,b:string):[string,string] { return a<b?[a,b]:[b,a]; }
function now(){return new Date().toISOString();}
async function userSummary(ctx: Ctx, user: UserRow, privacy: PrivacyRow, friend = false) {
  const self = ctx.userId === user.id;
  const viewerId = ctx.userId || user.id;
  let friendRequest: 'incoming' | 'outgoing' | null = null;
  if (!self && ctx.userId) {
    const request = await first<{ from_user_id: string }>(ctx.env.DB,
      "SELECT from_user_id FROM friend_requests WHERE status='pending' AND pair_low=? AND pair_high=? LIMIT 1",
      ...pair(ctx.userId, user.id));
    if (request) friendRequest = request.from_user_id === ctx.userId ? 'outgoing' : 'incoming';
  }
  return {
    username: await mayView(ctx.env.DB, privacy.id_visibility, viewerId, user.id) ? user.username : null,
    nickname: await mayView(ctx.env.DB, privacy.nickname_visibility, viewerId, user.id) ? user.nickname : null,
    avatarUrl: await mayView(ctx.env.DB, privacy.avatar_visibility, viewerId, user.id) && user.avatar_media_id ? `/api/media/${user.avatar_media_id}` : null,
    sparkCallUrl: await mayView(ctx.env.DB, privacy.sparkcall_visibility, viewerId, user.id) ? buildSparkCallUrl(user.sparkcall_username) : null,
    presence: await mayView(ctx.env.DB, privacy.presence_visibility, viewerId, user.id) ? presence(user.last_seen) : null,
    isFriend: friend, friendRequest,
    canMessage: !self && Boolean(ctx.userId) && await canSendDirectMessage(ctx.env.DB, ctx.userId || '', user.id),
    canSendFriendRequest: !self && Boolean(ctx.userId) && await canSendFriendRequest(ctx.env.DB, ctx.userId || '', user.id),
    canDiscoverById: Boolean(privacy.id_discoverable),
  };
}
function presence(last:string):'online'|'recent'|null { const age=Date.now()-Date.parse(last); return age<=120000?'online':age<=86400000?'recent':null; }
function publicKeyFromStorage(value:string|null|undefined):PublicEcKey|null { try { const parsed=JSON.parse(value||'null'); return isPublicEcKey(parsed)?parsed:null; } catch { return null; } }
async function validPublicKeys(encryption:PublicEcKey,signing:PublicEcKey):Promise<boolean> { try { await crypto.subtle.importKey('jwk',encryption,{name:'ECDH',namedCurve:'P-256'},false,[]); await crypto.subtle.importKey('jwk',signing,{name:'ECDSA',namedCurve:'P-256'},false,['verify']); return true; } catch { return false; } }
function decodeBase64url(value:string):Uint8Array<ArrayBuffer> { const padded=value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4); const binary=atob(padded); const bytes=new Uint8Array(new ArrayBuffer(binary.length));for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes; }
async function selfUser(ctx:Ctx) { const u=await first<UserRow>(ctx.env.DB,'SELECT * FROM users WHERE id=?',uid(ctx)); if(!u) err(401,'AUTH_REQUIRED'); const p=await getPrivacy(ctx.env.DB,u.id); return {cryptoUserId:u.id,encryptionPublicKey:publicKeyFromStorage(u.encryption_public_key),signingPublicKey:publicKeyFromStorage(u.signing_public_key),username:u.username,nickname:u.nickname,sparkCallUsername:u.sparkcall_username,avatarUrl:u.avatar_media_id?`/api/media/${u.avatar_media_id}`:null,createdAt:u.created_at,privacy:privacyView(p)}; }
function privacyView(p:any){return {idVisibility:p.id_visibility,idDiscoverable:Boolean(p.id_discoverable),nicknameVisibility:p.nickname_visibility,avatarVisibility:p.avatar_visibility,sparkCallVisibility:p.sparkcall_visibility,presenceVisibility:p.presence_visibility,friendsVisibility:p.friends_visibility,directMessages:p.direct_messages,friendRequests:p.friend_requests,groupInvites:p.group_invites};}
async function resolve(ctx:Ctx,name:string){return first<UserRow>(ctx.env.DB,'SELECT * FROM users WHERE username=? COLLATE NOCASE',normalizeUsername(name));}
async function authenticate(ctx: Ctx): Promise<string | null> {
  const token = readCookie(ctx.request, COOKIE);
  if (!token || token.length < 40 || token.length > 100) return null;
  const tokenHash = await hashToken(token);
  const session = await first<{ user_id: string; expires_at: string }>(ctx.env.DB,
    'SELECT user_id,expires_at FROM sessions WHERE token_hash=?', tokenHash);
  if (!session) return null;
  if (Date.parse(session.expires_at) <= Date.now()) {
    await run(ctx.env.DB, 'DELETE FROM sessions WHERE token_hash=?', tokenHash);
    return null;
  }
  await run(ctx.env.DB, "UPDATE users SET last_seen=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND last_seen < strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 seconds')", session.user_id);
  return session.user_id;
}
async function limit(ctx:Ctx,key:string,max:number,seconds:number){ const t=Math.floor(Date.now()/1000); const w=t-t%seconds; const r=await first<{count:number}>(ctx.env.DB,`INSERT INTO rate_limits(key,window_start,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.window_start=? THEN rate_limits.count+1 ELSE 1 END, window_start=? RETURNING count`,key,w,w,w); if(!r||r.count>max)err(429,'RATE_LIMITED'); }
async function emitReceivedMessageWebhooks(ctx:Ctx,recipientIds:string[],conversationId:string,messageId:string,sender:UserRow):Promise<void>{
  if(!ctx.executionContext)return;
  const privacy=await getPrivacy(ctx.env.DB,sender.id);
  const clickUrl=new URL('/',ctx.url.origin);
  clickUrl.searchParams.set('conversation',conversationId);
  for(const recipientId of new Set(recipientIds.filter((id)=>id!==sender.id))){
    const config=await first<{endpoint_url:string}>(ctx.env.DB,'SELECT endpoint_url FROM user_webhooks WHERE user_id=?',recipientId);
    const endpoint=config&&safeWebhookUrl(config.endpoint_url);
    if(!endpoint)continue;
    const viewer={...ctx,userId:recipientId};
    const senderSummary=await userSummary(viewer,sender,privacy,await areFriends(ctx.env.DB,recipientId,sender.id));
    const senderName=senderSummary.nickname||senderSummary.username||null;
    const body=senderName?`你收到了来自${senderName}的新消息。点击链接查看`:`你收到了一条新消息。点击链接查看`;
    dispatchWebhook(ctx.executionContext,endpoint,{
      eventId:newId(),type:'message.received',occurredAt:now(),conversationId,messageId,
      actorUserId:sender.id,senderName,clickUrl:clickUrl.href,
      notification:{title:'新消息',body,actionLabel:'点击查看',actionUrl:clickUrl.href},
      notificationEnglish:{title:'New message',body:senderName?`You received a new message from ${senderName}. Click the link to view it.`:'You received a new message. Click the link to view it.',actionLabel:'View message',actionUrl:clickUrl.href},
    });
  }
}
function sameOrigin(ctx: Ctx) {
  if (ctx.request.method === 'GET' || ctx.request.method === 'HEAD') return;
  if (ctx.request.headers.get('X-SparkChat-Request') !== '1') err(403, 'CSRF_REJECTED');
  const origin = ctx.request.headers.get('Origin');
  if (!origin) err(403, 'ORIGIN_REJECTED');
  try {
    if (new URL(origin).origin !== ctx.url.origin) err(403, 'ORIGIN_REJECTED');
  } catch { err(403, 'ORIGIN_REJECTED'); }
}
function security(response: Response) {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-frame-options', 'DENY');
  headers.set('cache-control', 'no-store');
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function oidcConfigured(env: Env): env is Env & { VOIDID_CLIENT_ID: string; VOIDID_CLIENT_SECRET: string; VOIDID_REDIRECT_URI: string } { return Boolean(env.VOIDID_CLIENT_ID?.trim() && env.VOIDID_CLIENT_SECRET?.trim() && env.VOIDID_REDIRECT_URI === VOIDID_REDIRECT_URI); }
async function oidcAvailability(ctx: Ctx): Promise<Response> {
  await limit(ctx, `oidc-availability:${requestIp(ctx)}`, 10, 60);
  if (!oidcConfigured(ctx.env)) return security(reply({ available: false }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  const timedFetch: typeof fetch = (input, init = {}) => fetch(input, { ...init, signal: controller.signal, redirect: 'manual' });
  try {
    const [discovery, healthResponse] = await Promise.all([
      fetchDiscovery(VOIDID_ISSUER, timedFetch),
      timedFetch(VOIDID_HEALTH_URL, { headers: { accept: 'application/json' }, cache: 'no-store' }),
    ]);
    const health = await healthResponse.json().catch(() => null) as { ok?: unknown; service?: unknown; identity?: unknown } | null;
    const available = healthResponse.ok && health?.ok === true && health.service === 'VoidNexus' && health.identity === 'VoidID' && discovery.issuer === VOIDID_ISSUER;
    return security(reply({ available }));
  } catch {
    controller.abort();
    return security(reply({ available: false }));
  } finally {
    clearTimeout(timer);
  }
}
function oidcFailure(url: URL, code: string): Response { const target = new URL('/', url.origin); target.searchParams.set('auth_error', code); return Response.redirect(target, 303); }
function appendCookies(response: Response, cookies: string[]): Response { const headers = new Headers(response.headers); for (const cookie of cookies) headers.append('set-cookie', cookie); return new Response(response.body, { status: response.status, headers }); }
function formEncode(value: string): string { return new URLSearchParams([['value', value]]).toString().slice('value='.length); }
function basicAuth(clientId: string, clientSecret: string): string { const encoded = `${formEncode(clientId)}:${formEncode(clientSecret)}`; let binary = ''; for (const byte of new TextEncoder().encode(encoded)) binary += String.fromCharCode(byte); return `Basic ${btoa(binary)}`; }
async function createSession(ctx: Ctx, userId: string): Promise<Response> {
  const token = newSessionToken();
  const tokenHash = await hashToken(token);
  const expires = new Date(Date.now() + 604800000).toISOString();
  await run(ctx.env.DB, 'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', tokenHash, userId, expires);
  return security(appendCookies(Response.redirect(new URL('/', ctx.url.origin), 303), [setSessionCookie(token, ctx.url)]));
}
async function startOidc(ctx: Ctx): Promise<Response> {
  await limit(ctx, `oidc-start:${requestIp(ctx)}`, 10, 600);
  if (!oidcConfigured(ctx.env)) return oidcFailure(ctx.url, 'oidc_unavailable');
  try {
    const discovery = await fetchDiscovery();
    const state = randomUrlSafe();
    const nonce = randomUrlSafe();
    const verifier = randomUrlSafe(48);
    const target = new URL(discovery.authorization_endpoint);
    target.searchParams.set('client_id', ctx.env.VOIDID_CLIENT_ID);
    target.searchParams.set('redirect_uri', ctx.env.VOIDID_REDIRECT_URI);
    target.searchParams.set('response_type', 'code');
    target.searchParams.set('scope', 'openid profile email');
    target.searchParams.set('state', state);
    target.searchParams.set('nonce', nonce);
    target.searchParams.set('code_challenge', await pkceChallenge(verifier));
    target.searchParams.set('code_challenge_method', 'S256');
    return appendCookies(Response.redirect(target, 303), [
      oidcCookie(OIDC_STATE_COOKIE, state, ctx.url),
      oidcCookie(OIDC_NONCE_COOKIE, nonce, ctx.url),
      oidcCookie(OIDC_VERIFIER_COOKIE, verifier, ctx.url),
    ]);
  } catch {
    return oidcFailure(ctx.url, 'oidc_unavailable');
  }
}
async function callbackOidc(ctx: Ctx): Promise<Response> {
  await limit(ctx, `oidc-callback:${requestIp(ctx)}`, 10, 600);
  if (!oidcConfigured(ctx.env)) return oidcFailure(ctx.url, 'oidc_unavailable');
  const state = ctx.url.searchParams.get('state');
  const code = ctx.url.searchParams.get('code');
  const expectedState = readOidcCookie(ctx.request, OIDC_STATE_COOKIE);
  const verifier = readOidcCookie(ctx.request, OIDC_VERIFIER_COOKIE);
  const nonce = readOidcCookie(ctx.request, OIDC_NONCE_COOKIE);
  const clear = [
    clearOidcCookie(OIDC_STATE_COOKIE, ctx.url),
    clearOidcCookie(OIDC_NONCE_COOKIE, ctx.url),
    clearOidcCookie(OIDC_VERIFIER_COOKIE, ctx.url),
  ];
  if (!state || !expectedState || state !== expectedState) {
    return appendCookies(oidcFailure(ctx.url, state ? 'oidc_invalid_state' : 'oidc_cancelled'), clear);
  }
  if (ctx.url.searchParams.get('error')) return appendCookies(oidcFailure(ctx.url, 'oidc_denied'), clear);
  if (!code || !verifier || !nonce) return appendCookies(oidcFailure(ctx.url, 'oidc_invalid_state'), clear);
  try {
    const discovery = await fetchDiscovery();
    const tokenResponse = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: basicAuth(ctx.env.VOIDID_CLIENT_ID, ctx.env.VOIDID_CLIENT_SECRET),
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: ctx.env.VOIDID_REDIRECT_URI, code_verifier: verifier }),
      redirect: 'manual',
    });
    if (!tokenResponse.ok) throw new Error('OIDC_TOKEN_FAILED');
    const tokens = await tokenResponse.json() as { id_token?: string; access_token?: string; token_type?: string };
    if (!tokens.id_token || !tokens.access_token) throw new Error('OIDC_TOKEN_INVALID');

    const jwksResponse = await fetch(discovery.jwks_uri, { headers: { accept: 'application/json' }, redirect: 'manual' });
    if (!jwksResponse.ok) throw new Error('OIDC_JWKS_FAILED');
    const jwks = await jwksResponse.json() as { keys?: (JsonWebKey & { kid?: string })[] };
    const keyMap: Record<string, JsonWebKey> = {};
    for (const key of jwks.keys || []) if (key.kid) keyMap[key.kid] = key;
    const claims = await verifyIdToken(tokens.id_token, { issuer: VOIDID_ISSUER, clientId: ctx.env.VOIDID_CLIENT_ID, nonce, jwks: keyMap });

    if (discovery.userinfo_endpoint) {
      const userinfo = await fetch(discovery.userinfo_endpoint, {
        headers: { authorization: `${tokens.token_type || 'Bearer'} ${tokens.access_token}`, accept: 'application/json' },
        redirect: 'manual',
      });
      if (!userinfo.ok) throw new Error('OIDC_USERINFO_FAILED');
      const userinfoBody = await userinfo.json() as { sub?: string };
      if (userinfoBody.sub !== claims.sub) throw new Error('OIDC_USERINFO_SUB');
    }

    const mapped = await first<{ user_id: string }>(ctx.env.DB, 'SELECT user_id FROM oidc_identities WHERE issuer=? AND subject=?', VOIDID_ISSUER, claims.sub);
    if (!mapped) {
      const browserToken = randomUrlSafe(32);
      const browserHash = await hashToken(browserToken);
      const transactionId = newId();
      await run(ctx.env.DB, "UPDATE oidc_binding_transactions SET status='cancelled' WHERE browser_hash=? AND status IN ('pending','reauthenticated')", browserHash);
      await run(ctx.env.DB, "INSERT INTO oidc_binding_transactions(id,browser_hash,issuer,subject,status,expires_at) VALUES(?,?,?,?,'pending',?)", transactionId, browserHash, VOIDID_ISSUER, claims.sub, new Date(Date.now() + 10 * 60 * 1000).toISOString());
      const target = new URL('/', ctx.url.origin);
      target.searchParams.set('auth_bind', '1');
      return appendCookies(Response.redirect(target, 303), [...clear, bindingCookie(browserToken, ctx.url)]);
    }
    if (ctx.userId && ctx.userId !== mapped.user_id) return appendCookies(oidcFailure(ctx.url, 'oidc_session_preserved'), clear);
    if (ctx.userId) return appendCookies(security(Response.redirect(new URL('/', ctx.url.origin), 303)), clear);
    return appendCookies(await createSession(ctx, mapped.user_id), clear);
  } catch (error) {
    const code = error instanceof Error && error.message.startsWith('OIDC_ID_TOKEN') ? 'oidc_invalid_token' : 'oidc_unavailable';
    return appendCookies(oidcFailure(ctx.url, code), clear);
  }
}
type BindingRow = { id:string; issuer:string; subject:string; user_id:string|null; status:'pending'|'reauthenticated'|'consumed'|'cancelled'; expires_at:string };
async function binding(ctx:Ctx):Promise<BindingRow>{ const token=readOidcCookie(ctx.request, OIDC_BINDING_COOKIE); if(!token||token.length<40||token.length>100)err(401,'OIDC_BINDING_REQUIRED'); const row=await first<BindingRow>(ctx.env.DB, 'SELECT id,issuer,subject,user_id,status,expires_at FROM oidc_binding_transactions WHERE browser_hash=?', await hashToken(token)); if(!row||Date.parse(row.expires_at)<=Date.now()||!['pending','reauthenticated'].includes(row.status)){ if(row) await run(ctx.env.DB,"UPDATE oidc_binding_transactions SET status='cancelled' WHERE id=? AND status IN ('pending','reauthenticated')",row.id); err(410,'OIDC_BINDING_EXPIRED'); } return row; }
async function reauthenticateBinding(ctx:Ctx):Promise<Response>{ await limit(ctx,`oidc-bind-reauth:${requestIp(ctx)}`,10,600); const row=await binding(ctx); const b=parse(z.object({username:z.string().min(1).max(64),password:z.string().min(1).max(128)}).strict(),await body(ctx)); const user=await resolve(ctx,b.username); if(!user||!await verifyPassword(b.password,user.password_hash)|| (ctx.userId&&ctx.userId!==user.id))err(401,'INVALID_CREDENTIALS'); const changed=await run(ctx.env.DB,"UPDATE oidc_binding_transactions SET user_id=?,status='reauthenticated' WHERE id=? AND status='pending' AND expires_at>?",user!.id,row.id,now()); if(!changed.meta?.changes)err(409,'OIDC_BINDING_STATE_MISMATCH'); return security(reply({ready:true,username:user!.username})); }
async function confirmBinding(ctx:Ctx):Promise<Response>{
 const row=await binding(ctx);
 if(row.status!=='reauthenticated'||!row.user_id)err(409,'OIDC_BINDING_CONFIRM_REQUIRED');
 if(ctx.userId&&ctx.userId!==row.user_id)err(409,'OIDC_BINDING_STATE_MISMATCH');
 const token=ctx.userId?null:newSessionToken(); const tokenHash=token?await hashToken(token):null; const expires=new Date(Date.now()+604800000).toISOString();
 try {
  const statements=[
   statement(ctx.env.DB,"UPDATE oidc_binding_transactions SET status='consumed' WHERE id=? AND status='reauthenticated' AND user_id=? AND expires_at>?",row.id,row.user_id,now()),
   statement(ctx.env.DB,"INSERT INTO oidc_identities(issuer,subject,user_id) SELECT issuer,subject,user_id FROM oidc_binding_transactions WHERE id=? AND status='consumed' AND user_id=?",row.id,row.user_id),
  ];
  if(tokenHash) statements.push(statement(ctx.env.DB,"INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,user_id,? FROM oidc_binding_transactions WHERE id=? AND status='consumed' AND user_id=?",tokenHash,expires,row.id,row.user_id));
  const results=await ctx.env.DB.batch(statements);
  if(results.some((result)=>!result.success)||!results[0]?.meta?.changes||!results[1]?.meta?.changes||(tokenHash&&!results[2]?.meta?.changes))err(409,'OIDC_BINDING_CONFLICT');
 } catch(error){if(isConstraintError(error))err(409,'OIDC_BINDING_CONFLICT');throw error;}
 const headers=token?{'set-cookie':setSessionCookie(token,ctx.url)}:undefined;
 return appendCookies(security(reply({user:await selfUser({...ctx,userId:row.user_id})},200,headers)),[clearBindingCookie(ctx.url)]);
}
async function cancelBinding(ctx:Ctx):Promise<Response>{ const row=await binding(ctx); await run(ctx.env.DB,"UPDATE oidc_binding_transactions SET status='cancelled' WHERE id=? AND status IN ('pending','reauthenticated')",row.id); return security(empty(204,{'set-cookie':clearBindingCookie(ctx.url)})); }
function requestIp(ctx:Ctx):string{return ctx.request.headers.get('CF-Connecting-IP')||'unknown';}

async function member(ctx:Ctx,id:string){ const c=await first<any>(ctx.env.DB,'SELECT * FROM conversations WHERE id=?',id); if(!c||await groupMemberStatus(ctx.env.DB,id,uid(ctx))!=='active')err(404,'NOT_FOUND'); return c; }
async function blockCascade(ctx:Ctx,a:string,b:string):Promise<D1Statement[]>{
  const t=now();
  const inv=await all<any>(ctx.env.DB,"SELECT conversation_id,invitee_id FROM group_invites WHERE status='pending' AND ((inviter_id=? AND invitee_id=?) OR (inviter_id=? AND invitee_id=?))",a,b,b,a);
  const s=[
    statement(ctx.env.DB,'INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES(?,?)',a,b),
    statement(ctx.env.DB,"UPDATE conversations SET crypto_epoch=crypto_epoch+1 WHERE kind='group' AND id IN (SELECT a.conversation_id FROM conversation_members a JOIN conversation_members b ON b.conversation_id=a.conversation_id WHERE a.user_id=? AND b.user_id=? AND a.status='active' AND b.status='active')",a,b),
    statement(ctx.env.DB,"UPDATE friend_requests SET status=CASE WHEN status='accepted' THEN 'removed' ELSE 'cancelled' END,updated_at=? WHERE status IN ('pending','accepted') AND pair_low=? AND pair_high=?",t,...pair(a,b)),
    statement(ctx.env.DB,"UPDATE group_invites SET status='cancelled',updated_at=? WHERE status='pending' AND ((inviter_id=? AND invitee_id=?) OR (inviter_id=? AND invitee_id=?))",t,a,b,b,a),
  ];
  for(const i of inv)s.push(statement(ctx.env.DB,"UPDATE conversation_members SET status='left' WHERE conversation_id=? AND user_id=? AND status='invited'",i.conversation_id,i.invitee_id));
  return s;
}

async function expectedRecipientIds(ctx:Ctx,conversation:any):Promise<string[]> {
  const members=await all<{user_id:string}>(ctx.env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND status='active'",conversation.id);
  const ids:string[]=[];
  for(const item of members) if(item.user_id===ctx.userId||!await isBlockedEitherWay(ctx.env.DB,ctx.userId!,item.user_id)) ids.push(item.user_id);
  return ids.sort();
}

async function verifyEncryptedMessageSignature(sender:UserRow,conversationId:string,messageId:string,attachmentIds:string[],payload:EncryptedMessage,replyToMessageId:string|null=null):Promise<boolean> {
  const publicKey=publicKeyFromStorage(sender.signing_public_key);
  if(!publicKey)return false;
  try {
    const key=await crypto.subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    const signature=decodeBase64url(payload.signature);
    return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,new TextEncoder().encode(unsignedMessagePayload(conversationId,messageId,sender.id,payload,attachmentIds,replyToMessageId)));
  } catch { return false; }
}

export async function handleApi(request:Request, env:Env, executionContext?:ExecutionContext):Promise<Response>{
 const url=new URL(request.url); const ctx:Ctx={request,env,url,userId:null,executionContext}; try {
  sameOrigin(ctx); const path=url.pathname.replace(/\/$/,'')||'/'; const method=request.method;
  if(path==='/api/auth/voidid/availability'&&method==='GET')return await oidcAvailability(ctx);
  ctx.userId=await authenticate(ctx);
  if(path==='/api/health'&&method==='GET')return security(reply({ok:true}));
  if(path==='/api/auth/voidid/start'&&method==='GET')return await startOidc(ctx);
  if(path==='/api/auth/voidid/callback'&&method==='GET')return await callbackOidc(ctx);
  if(path==='/api/auth/voidid/bind/reauth'&&method==='POST')return await reauthenticateBinding(ctx);
  if(path==='/api/auth/voidid/bind/confirm'&&method==='POST')return await confirmBinding(ctx);
  if(path==='/api/auth/voidid/bind/cancel'&&method==='POST')return await cancelBinding(ctx);
  if(path==='/api/auth/me'&&method==='GET')return security(reply({user:ctx.userId?await selfUser(ctx):null}));
  if(path==='/api/auth/session'&&method==='DELETE'){if(ctx.userId){const t=readCookie(request,COOKIE);if(t)await run(env.DB,'DELETE FROM sessions WHERE token_hash=?',await hashToken(t));}return security(empty(204,{'set-cookie':clearSessionCookie(url)}));}
	 if(path==='/api/auth/register'&&method==='POST'){
    await limit(ctx,`register:${request.headers.get('CF-Connecting-IP')||'unknown'}`,5,600);
    const b=parse(registerSchema,await body(ctx)); const username=normalizeUsername(b.username);
    if(!validateUsername(username)||!validateSparkCallUsername(b.sparkCallUsername)||!await validPublicKeys(b.encryptionPublicKey,b.signingPublicKey))err(400,'INVALID_INPUT');
    if(await first(env.DB,'SELECT 1 FROM users WHERE username=? COLLATE NOCASE',username))err(409,'USERNAME_TAKEN');
    const id=newId(),token=newSessionToken(),hash=await hashPassword(b.password),th=await hashToken(token),exp=new Date(Date.now()+604800000).toISOString();
    const rs=await env.DB.batch([
      statement(env.DB,'INSERT INTO users(id,username,nickname,password_hash,sparkcall_username,encryption_public_key,signing_public_key) VALUES(?,?,?,?,?,?,?)',id,username,b.nickname,hash,b.sparkCallUsername||null,JSON.stringify(b.encryptionPublicKey),JSON.stringify(b.signingPublicKey)),
      statement(env.DB,'INSERT INTO privacy_settings(user_id) VALUES(?)',id),
      statement(env.DB,'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',th,id,exp),
    ]);
    if(rs.some(x=>x.success===false))err(500,'INTERNAL_ERROR');
    return security(reply({user:await selfUser({...ctx,userId:id})},201,{'set-cookie':setSessionCookie(token,url)}));
  }
  if(path==='/api/auth/login'&&method==='POST'){await limit(ctx,`login:${request.headers.get('CF-Connecting-IP')||'unknown'}`,10,600);const b=parse(z.object({username:z.string().min(1).max(64),password:z.string().min(1).max(128)}).strict(),await body(ctx));const u=await resolve(ctx,b.username);if(!await verifyPassword(b.password,u?.password_hash||''))err(401,'INVALID_CREDENTIALS');const token=newSessionToken(),th=await hashToken(token),exp=new Date(Date.now()+604800000).toISOString();await run(env.DB,'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',th,u!.id,exp);return security(reply({user:await selfUser({...ctx,userId:u!.id})},200,{'set-cookie':setSessionCookie(token,url)}));}
  if(!ctx.userId)err(401,'AUTH_REQUIRED');
	  if(path==='/api/me/webhook'&&method==='GET'){
    const config=await first<{updated_at:string}>(env.DB,'SELECT updated_at FROM user_webhooks WHERE user_id=?',ctx.userId);
    return security(reply({configured:Boolean(config),updatedAt:config?.updated_at||null}));
  }
	  if(path==='/api/me/webhook'&&method==='PUT'){
    await limit(ctx,`webhook-config:${ctx.userId}`,5,600);
    const b=parse(z.object({uri:z.string().trim().min(1).max(2048)}).strict(),await body(ctx));
    const endpoint=safeWebhookUrl(b.uri);
    if(!endpoint)err(400,'INVALID_WEBHOOK_URL');
    await run(env.DB,"INSERT INTO user_webhooks(user_id,endpoint_url,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET endpoint_url=excluded.endpoint_url,updated_at=excluded.updated_at",ctx.userId,endpoint,now());
    return security(reply({configured:true}));
  }
	  if(path==='/api/me/webhook'&&method==='DELETE'){
    await run(env.DB,'DELETE FROM user_webhooks WHERE user_id=?',ctx.userId);
    return security(reply({configured:false}));
  }
	  if(path==='/api/me'&&method==='GET')return security(reply({user:await selfUser(ctx)}));
	  if(path==='/api/me/crypto-key'&&method==='POST'){
    const b=parse(z.object({encryptionPublicKey:publicKeySchema,signingPublicKey:publicKeySchema}).strict(),await body(ctx));
    if(!await validPublicKeys(b.encryptionPublicKey,b.signingPublicKey))err(400,'INVALID_INPUT');
    const current=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',ctx.userId);
    if(!current)err(401,'AUTH_REQUIRED');
    if(current.encryption_public_key||current.signing_public_key){
      if(current.encryption_public_key!==JSON.stringify(b.encryptionPublicKey)||current.signing_public_key!==JSON.stringify(b.signingPublicKey))err(409,'IDENTITY_ALREADY_SET');
      return security(reply({user:await selfUser(ctx)}));
    }
    await run(env.DB,'UPDATE users SET encryption_public_key=?,signing_public_key=? WHERE id=? AND encryption_public_key IS NULL AND signing_public_key IS NULL',JSON.stringify(b.encryptionPublicKey),JSON.stringify(b.signingPublicKey),ctx.userId);
    const updated=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',ctx.userId);
    if(updated?.encryption_public_key!==JSON.stringify(b.encryptionPublicKey)||updated?.signing_public_key!==JSON.stringify(b.signingPublicKey))err(409,'IDENTITY_ALREADY_SET');
    return security(reply({user:await selfUser(ctx)}));
  }
  if(path==='/api/me'&&method==='PATCH'){const b=parse(z.object({nickname:z.string().trim().min(1).max(40).optional(),sparkCallUsername:z.string().trim().max(64).optional(),avatarMediaId:z.string().regex(/^[a-f0-9]{32}$/i).nullable().optional()}).strict(),await body(ctx));if(!Object.keys(b).length)err(400,'INVALID_INPUT');if(b.sparkCallUsername!==undefined&&!validateSparkCallUsername(b.sparkCallUsername))err(400,'INVALID_INPUT');if(b.avatarMediaId&&!(await first(env.DB,"SELECT id FROM media WHERE id=? AND owner_id=? AND purpose='avatar' AND status='ready'",b.avatarMediaId,ctx.userId)))err(400,'INVALID_AVATAR');const a:string[]=[];const v:any[]=[];if(b.nickname!==undefined){a.push('nickname=?');v.push(b.nickname)}if(b.sparkCallUsername!==undefined){a.push('sparkcall_username=?');v.push(b.sparkCallUsername||null)}if(b.avatarMediaId!==undefined){a.push('avatar_media_id=?');v.push(b.avatarMediaId)}await run(env.DB,`UPDATE users SET ${a.join(',')} WHERE id=?`,...v,ctx.userId);return security(reply({user:await selfUser(ctx)}));}
  if(path==='/api/me/privacy'&&method==='GET')return security(reply({privacy:(await selfUser(ctx)).privacy}));
  if(path==='/api/me/privacy'&&method==='PATCH'){const b=parse(privacyPatch,await body(ctx));if(!Object.keys(b).length)err(400,'INVALID_INPUT');const map:any={idVisibility:'id_visibility',idDiscoverable:'id_discoverable',nicknameVisibility:'nickname_visibility',avatarVisibility:'avatar_visibility',sparkCallVisibility:'sparkcall_visibility',presenceVisibility:'presence_visibility',friendsVisibility:'friends_visibility',directMessages:'direct_messages',friendRequests:'friend_requests',groupInvites:'group_invites'};const a:string[]=[];const v:any[]=[];for(const [k,x] of Object.entries(b)){a.push(`${map[k]}=?`);v.push(typeof x==='boolean'?Number(x):x)}await run(env.DB,`UPDATE privacy_settings SET ${a.join(',')},updated_at=? WHERE user_id=?`,...v,now(),ctx.userId);return security(reply({privacy:(await selfUser(ctx)).privacy}));}
  if(path==='/api/users'&&method==='GET'){const q=normalizeUsername(url.searchParams.get('q')||'');if(!/^[a-z0-9_]{3,32}$/.test(q))return security(reply({users:[]}));const rows=await all<UserRow>(env.DB,"SELECT u.* FROM users u JOIN privacy_settings p ON p.user_id=u.id WHERE p.id_discoverable=1 AND u.username LIKE ? ESCAPE '\\' AND u.id<>? ORDER BY u.username COLLATE NOCASE LIMIT 30",`%${q.replace(/[\\%_]/g,'\\$&')}%`,ctx.userId);const out=[];for(const u of rows)if(!await isBlockedEitherWay(env.DB,ctx.userId,u.id)){const p=await getPrivacy(env.DB,u.id);const s=await await userSummary(ctx,u,p,await areFriends(env.DB,ctx.userId,u.id));if(s.username)out.push(s)}return security(reply({users:out}));}
  if (path.startsWith('/api/users/') && method === 'GET') {
    let username: string;
    try { username = decodeURIComponent(path.slice('/api/users/'.length)); } catch { err(400, 'INVALID_INPUT'); }
    const user = await resolve(ctx, username!);
    if (!user || (user.id !== ctx.userId && await isBlockedEitherWay(env.DB, ctx.userId!, user.id))) err(404, 'NOT_FOUND');
    const privacy = await getPrivacy(env.DB, user!.id);
    const isFriend = await areFriends(env.DB, ctx.userId!, user!.id);
    if (user!.id !== ctx.userId && !privacy.id_discoverable && !isFriend) err(404, 'NOT_FOUND');
    const profile: Record<string, unknown> = { ...await userSummary(ctx, user!, privacy, isFriend), canViewProfile: true, createdAt: user!.created_at };
    if (await mayView(env.DB, privacy.friends_visibility, ctx.userId!, user!.id)) {
      const friendRows = await all<UserRow>(env.DB, "SELECT u.* FROM friend_requests f JOIN users u ON u.id=CASE WHEN f.from_user_id=? THEN f.to_user_id ELSE f.from_user_id END WHERE f.status='accepted' AND (f.from_user_id=? OR f.to_user_id=?) ORDER BY u.username COLLATE NOCASE", user!.id, user!.id, user!.id);
      const visibleFriends = [];
      for (const friend of friendRows) {
        if (await isBlockedEitherWay(env.DB, user!.id, friend.id) || await isBlockedEitherWay(env.DB, ctx.userId!, friend.id)) continue;
        visibleFriends.push(await userSummary(ctx, friend, await getPrivacy(env.DB, friend.id), true));
      }
      profile.friends = visibleFriends;
    }
    return security(reply({ profile }));
  }
  if(path==='/api/friends'&&method==='GET'){const rows=await all<UserRow>(env.DB,"SELECT u.* FROM friend_requests f JOIN users u ON u.id=CASE WHEN f.from_user_id=? THEN f.to_user_id ELSE f.from_user_id END WHERE f.status='accepted' AND (f.from_user_id=? OR f.to_user_id=?) ORDER BY u.username COLLATE NOCASE",ctx.userId,ctx.userId,ctx.userId);const friends=[];for(const u of rows)if(!await isBlockedEitherWay(env.DB,ctx.userId,u.id))friends.push(await await userSummary(ctx,u,await getPrivacy(env.DB,u.id),true));return security(reply({friends}));}
  if(path.startsWith('/api/friends/')&&method==='DELETE'){const u=await resolve(ctx,decodeURIComponent(path.slice(13)));if(!u)err(404,'NOT_FOUND');const r=await run(env.DB,"UPDATE friend_requests SET status='removed',updated_at=? WHERE status='accepted' AND pair_low=? AND pair_high=?",now(),...pair(ctx.userId,u.id));if(!r.meta?.changes)err(404,'NOT_FOUND');return security(empty());}
  if(path==='/api/friend-requests'&&method==='GET'){const rows=await all<any>(env.DB,"SELECT id,from_user_id,to_user_id,created_at FROM friend_requests WHERE status='pending' AND (from_user_id=? OR to_user_id=?) ORDER BY created_at DESC",ctx.userId,ctx.userId);const requests=[];for(const r of rows){const other=r.from_user_id===ctx.userId?r.to_user_id:r.from_user_id;if(await isBlockedEitherWay(env.DB,ctx.userId,other))continue;const u=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',other);const s=await await userSummary(ctx,u!,await getPrivacy(env.DB,other));requests.push({id:r.id,direction:r.from_user_id===ctx.userId?'outgoing':'incoming',username:s.username,nickname:s.nickname,createdAt:r.created_at})}return security(reply({requests}));}
  if(path==='/api/friend-requests'&&method==='POST'){await limit(ctx,`friend:${ctx.userId}`,20,60);const b=parse(z.object({username:z.string().min(3).max(32)}).strict(),await body(ctx));const u=await resolve(ctx,b.username);if(!u||!await canSendFriendRequest(env.DB,ctx.userId,u.id))err(403,'REQUEST_NOT_ALLOWED');const id=newId();await run(env.DB,'INSERT INTO friend_requests(id,from_user_id,to_user_id,pair_low,pair_high,status) VALUES(?,?,?,?,? ,?)',id,ctx.userId,u.id,...pair(ctx.userId,u.id),'pending');return security(reply({id,status:'pending'},201));}
  if (path.startsWith('/api/friend-requests/') && method === 'POST') {
    const match = path.match(/^\/api\/friend-requests\/([^/]+)\/(accept|decline)$/);
    if (!match) err(404, 'NOT_FOUND');
    const request = await first<{ id: string; from_user_id: string; to_user_id: string }>(env.DB, "SELECT id,from_user_id,to_user_id FROM friend_requests WHERE id=? AND to_user_id=? AND status='pending'", match![1], ctx.userId);
    if (!request) err(404, 'NOT_FOUND');
    if (await isBlockedEitherWay(env.DB, request!.from_user_id, request!.to_user_id)) err(403, 'BLOCKED');
    const status = match![2] === 'accept' ? 'accepted' : 'declined';
    const result = await run(env.DB, "UPDATE friend_requests SET status=?,updated_at=? WHERE id=? AND to_user_id=? AND status='pending'", status, now(), request!.id, ctx.userId);
    if (!result.meta?.changes) err(404, 'NOT_FOUND');
    return security(reply({ status }));
  }
  if(path==='/api/blocks'&&method==='GET'){const rows=await all<any>(env.DB,'SELECT u.username,u.nickname,b.created_at FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC',ctx.userId);return security(reply({blocks:rows.map(x=>({username:x.username,nickname:x.nickname,createdAt:x.created_at}))}));}
  if(path==='/api/blocks'&&method==='POST'){const b=parse(z.object({username:z.string().min(3).max(32)}).strict(),await body(ctx));const u=await resolve(ctx,b.username);if(!u||u.id===ctx.userId)err(404,'NOT_FOUND');const rs=await env.DB.batch(await blockCascade(ctx,ctx.userId,u!.id));if(rs.some(x=>x.success===false))err(500,'INTERNAL_ERROR');return security(reply({blocked:true},201));}
	  if(path.startsWith('/api/blocks/')&&method==='DELETE'){
    const u=await resolve(ctx,decodeURIComponent(path.slice(13)));if(!u)err(404,'NOT_FOUND');
    const results=await env.DB.batch([
      statement(env.DB,'DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?',ctx.userId,u.id),
      statement(env.DB,"UPDATE conversations SET crypto_epoch=crypto_epoch+1 WHERE kind='group' AND id IN (SELECT a.conversation_id FROM conversation_members a JOIN conversation_members b ON b.conversation_id=a.conversation_id WHERE a.user_id=? AND b.user_id=? AND a.status='active' AND b.status='active')",ctx.userId,u.id),
    ]);
    if(!results[0]?.meta?.changes)err(404,'NOT_FOUND');return security(empty());
  }
  if (path === '/api/conversations' && method === 'GET') {
    const rows = await all<any>(env.DB, "SELECT c.id,c.kind,c.title,c.created_at,cm.role FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id WHERE cm.user_id=? AND cm.status='active'", ctx.userId);
    const conversations = [];
    for (const conversation of rows) {
      let other = null;
      if (conversation.kind === 'direct') {
        const user = await first<UserRow>(env.DB, "SELECT u.* FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id=? AND cm.user_id<>? AND cm.status='active'", conversation.id, ctx.userId);
        if (!user || await isBlockedEitherWay(env.DB, ctx.userId, user.id)) continue;
        other = await userSummary(ctx, user, await getPrivacy(env.DB, user.id), true);
      }
      const last = await first<any>(env.DB, "SELECT m.body,m.encrypted_payload,m.created_at FROM messages m WHERE m.conversation_id=? AND m.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=m.sender_id) OR (b.blocker_id=m.sender_id AND b.blocked_id=?)) ORDER BY m.created_at DESC,m.id DESC LIMIT 1", conversation.id, ctx.userId, ctx.userId);
      conversations.push({ id:conversation.id, kind:conversation.kind, title:conversation.kind==='group'?conversation.title:null, other, createdAt:conversation.created_at, lastMessageAt:last?.created_at||conversation.created_at, lastMessage:last?.encrypted_payload?'':last?.body?.slice(0,160)||'', lastMessageEncrypted:Boolean(last?.encrypted_payload) });
    }
    conversations.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt) || b.createdAt.localeCompare(a.createdAt));
    return security(reply({ conversations }));
  }
  if (path === '/api/conversations/direct' && method === 'POST') {
    const input = parse(z.object({ username: z.string().min(3).max(32) }).strict(), await body(ctx));
    const user = await resolve(ctx, input.username);
    if (!user || !await canSendDirectMessage(env.DB, ctx.userId!, user.id)) err(403, 'MESSAGE_NOT_ALLOWED');
    const [low, high] = pair(ctx.userId!, user.id);
    const existing = await first<{ id: string }>(env.DB, "SELECT id FROM conversations WHERE kind='direct' AND direct_user_low=? AND direct_user_high=?", low, high);
    if (existing) return security(reply({ conversationId: existing.id }));
    const id = newId(); const timestamp = now();
    try {
      const results = await env.DB.batch([
        statement(env.DB, 'INSERT INTO conversations(id,kind,created_by,direct_user_low,direct_user_high) VALUES(?,?,?,?,?)', id, 'direct', ctx.userId, low, high),
        statement(env.DB, "INSERT INTO conversation_members(conversation_id,user_id,role,status,joined_at) VALUES(?,?,'owner','active',?),(?,?,'member','active',?)", id, ctx.userId, timestamp, id, user.id, timestamp),
      ]);
      if (results.some((result) => result.success === false)) err(500, 'INTERNAL_ERROR');
    } catch (error) {
      if (isConstraintError(error)) {
        const raced = await first<{ id: string }>(env.DB, "SELECT id FROM conversations WHERE kind='direct' AND direct_user_low=? AND direct_user_high=?", low, high);
        if (raced) return security(reply({ conversationId: raced.id }));
      }
      throw error;
    }
    return security(reply({ conversationId: id }, 201));
  }
  const cm=path.match(/^\/api\/conversations\/([^/]+)(?:\/block|\/messages)?$/); if(cm&&path.endsWith('/block')&&method==='POST'){const c=await member(ctx,cm[1]);if(c.kind!=='direct')err(404,'NOT_FOUND');const o=await first<any>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId);if(!o)err(404,'NOT_FOUND');const rs=await env.DB.batch(await blockCascade(ctx,ctx.userId,o.user_id));if(rs.some(x=>x.success===false))err(500,'INTERNAL_ERROR');return security(reply({blocked:true},201));}
  if(path==='/api/groups'&&method==='POST'){const b=parse(z.object({title:z.string().trim().min(1).max(80)}).strict(),await body(ctx));const id=newId(),t=now();const rs=await env.DB.batch([statement(env.DB,'INSERT INTO conversations(id,kind,title,created_by) VALUES(?,?,?,?)',id,'group',b.title,ctx.userId),statement(env.DB,"INSERT INTO conversation_members(conversation_id,user_id,role,status,joined_at) VALUES(?,?, 'owner','active',?)",id,ctx.userId,t)]);if(rs.some(x=>x.success===false))err(500,'INTERNAL_ERROR');return security(reply({conversationId:id,title:b.title},201));}
  const groupMembersPath = path.match(/^\/api\/groups\/([^/]+)\/members$/);
  if (groupMembersPath && method === 'GET') {
    const conversation = await member(ctx, groupMembersPath[1]);
    if (conversation.kind !== 'group') err(404, 'NOT_FOUND');
    const rows = await all<UserRow & { role: 'owner' | 'member' }>(env.DB, "SELECT u.*,cm.role FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id=? AND cm.status='active' ORDER BY CASE cm.role WHEN 'owner' THEN 0 ELSE 1 END,cm.joined_at,u.username COLLATE NOCASE", conversation.id);
    const members = [];
    for (const user of rows) {
      if (user.id !== ctx.userId && await isBlockedEitherWay(env.DB, ctx.userId!, user.id)) continue;
      const summary = await userSummary(ctx, user, await getPrivacy(env.DB, user.id));
      members.push({ username:summary.username, nickname:summary.nickname, avatarUrl:summary.avatarUrl, role:user.role, isSelf:user.id===ctx.userId });
    }
    return security(reply({ members }));
  }
  const groupLeavePath = path.match(/^\/api\/groups\/([^/]+)\/leave$/);
  if (groupLeavePath && method === 'POST') {
    const conversation = await member(ctx, groupLeavePath[1]);
    if (conversation.kind !== 'group') err(404, 'NOT_FOUND');
    const results = await env.DB.batch([
      statement(env.DB, "UPDATE conversation_members SET status='left',joined_at=NULL WHERE conversation_id=? AND user_id=? AND status='active' AND role='member'", conversation.id, ctx.userId),
      statement(env.DB, "UPDATE conversations SET crypto_epoch=crypto_epoch+1 WHERE id=? AND kind='group' AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='left')", conversation.id, conversation.id, ctx.userId),
    ]);
    if (!results[0]?.meta?.changes) {
      const owner = await first(env.DB, "SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active' AND role='owner'", conversation.id, ctx.userId);
      if (owner) err(409, 'OWNER_CANNOT_LEAVE');
      err(404, 'NOT_FOUND');
    }
    return security(reply({ left:true }));
  }
  const groupRemovePath = path.match(/^\/api\/groups\/([^/]+)\/members\/([^/]+)$/);
  if (groupRemovePath && method === 'DELETE') {
    const conversation = await member(ctx, groupRemovePath[1]);
    if (conversation.kind !== 'group') err(404, 'NOT_FOUND');
    const owner = await first(env.DB, "SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active' AND role='owner'", conversation.id, ctx.userId);
    if (!owner) err(403, 'FORBIDDEN');
    let username: string;
    try { username = decodeURIComponent(groupRemovePath[2]); } catch { err(400, 'INVALID_INPUT'); }
    const target = await resolve(ctx, username!);
    if (!target || target.id === ctx.userId) err(404, 'NOT_FOUND');
    const results = await env.DB.batch([
      statement(env.DB, "UPDATE conversation_members SET status='left',joined_at=NULL WHERE conversation_id=? AND user_id=? AND status='active' AND role='member'", conversation.id, target.id),
      statement(env.DB, "UPDATE conversations SET crypto_epoch=crypto_epoch+1 WHERE id=? AND kind='group' AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='left')", conversation.id, conversation.id, target.id),
    ]);
    if (!results[0]?.meta?.changes) err(404, 'NOT_FOUND');
    return security(reply({ removed:true }));
  }

  if (path.startsWith('/api/groups/') && path.endsWith('/invites') && method === 'POST') {
    await limit(ctx, `invite:${ctx.userId}`, 20, 60);
    const conversationId = path.split('/')[3] || '';
    const conversation = await member(ctx, conversationId);
    if (conversation.kind !== 'group') err(404, 'NOT_FOUND');
    const input = parse(z.object({ usernames: z.array(z.string().min(3).max(32)).min(1).max(20) }).strict(), await body(ctx));
    const invitees: Array<{ user: UserRow; id: string }> = [];
    for (const username of [...new Set(input.usernames.map(normalizeUsername))]) {
      const user = await resolve(ctx, username);
      if (!user || !await canInviteToGroup(env.DB, ctx.userId!, user.id)) err(403, 'INVITE_NOT_ALLOWED');
      const memberStatus = await groupMemberStatus(env.DB, conversationId, user!.id);
      if (memberStatus === 'active' || memberStatus === 'invited') continue;
      const pending = await first(env.DB, "SELECT 1 FROM group_invites WHERE conversation_id=? AND invitee_id=? AND status='pending'", conversationId, user!.id);
      if (pending) continue;
      invitees.push({ user: user!, id: newId() });
    }
    if (!invitees.length) return security(reply({ invited: [] }, 201));
    const count = await first<{ count: number }>(env.DB, "SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id=? AND status IN ('active','invited')", conversationId);
    if ((count?.count || 0) + invitees.length > 50) err(409, 'GROUP_LIMIT');
    const saveInvites = async (items: typeof invitees) => {
      const statements: D1Statement[] = [];
      for (const invitee of items) {
        statements.push(statement(env.DB, "INSERT INTO group_invites(id,conversation_id,inviter_id,invitee_id,status) VALUES(?,?,?,?, 'pending')", invitee.id, conversationId, ctx.userId, invitee.user.id));
        statements.push(statement(env.DB, "INSERT INTO conversation_members(conversation_id,user_id,role,status) VALUES(?,?, 'member','invited') ON CONFLICT(conversation_id,user_id) DO UPDATE SET status='invited',joined_at=NULL", conversationId, invitee.user.id));
      }
      const results = await env.DB.batch(statements);
      if (results.some((result) => result.success === false)) err(500, 'INTERNAL_ERROR');
    };
    try {
      await saveInvites(invitees);
    } catch (error) {
      if (isConstraintError(error)) {
        const message = error instanceof Error ? error.message : String(error);
        if (/member limit/i.test(message)) err(409, 'GROUP_LIMIT');
        const alreadyPending: typeof invitees = [];
        const remaining: typeof invitees = [];
        for (const invitee of invitees) {
          const pending = await first(env.DB, "SELECT 1 AS ok FROM group_invites WHERE conversation_id=? AND invitee_id=? AND status='pending'", conversationId, invitee.user.id);
          (pending ? alreadyPending : remaining).push(invitee);
        }
        if (alreadyPending.length) {
          if (remaining.length) {
            const latestCount = await first<{ count: number }>(env.DB, "SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id=? AND status IN ('active','invited')", conversationId);
            if ((latestCount?.count || 0) + remaining.length > 50) err(409, 'GROUP_LIMIT');
            try { await saveInvites(remaining); }
            catch (retryError) {
              const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
              if (isConstraintError(retryError) && /member limit/i.test(retryMessage)) err(409, 'GROUP_LIMIT');
              throw retryError;
            }
          }
          return security(reply({ invited: [...alreadyPending, ...remaining].map((invitee) => invitee.user.username) }, 201));
        }
      }
      throw error;
    }
    return security(reply({ invited: invitees.map((invitee) => invitee.user.username) }, 201));
  }
  if (path === '/api/group-invites' && method === 'GET') {
    const rows = await all<{ id: string; conversation_id: string; created_at: string; title: string | null; inviter_id: string }>(env.DB, "SELECT i.id,i.conversation_id,i.created_at,c.title,i.inviter_id FROM group_invites i JOIN conversations c ON c.id=i.conversation_id WHERE i.invitee_id=? AND i.status='pending' ORDER BY i.created_at DESC", ctx.userId);
    const invites = [];
    for (const row of rows) {
      if (await isBlockedEitherWay(env.DB, ctx.userId!, row.inviter_id)) continue;
      const inviter = await first<UserRow>(env.DB, 'SELECT * FROM users WHERE id=?', row.inviter_id);
      if (!inviter) continue;
      const summary = await userSummary(ctx, inviter, await getPrivacy(env.DB, inviter.id));
      invites.push({ id: row.id, conversationId: row.conversation_id, title: row.title, inviter: { username: summary.username, nickname: summary.nickname }, createdAt: row.created_at });
    }
    return security(reply({ invites }));
  }
  if (path.startsWith('/api/group-invites/') && method === 'POST') {
    const match = path.match(/^\/api\/group-invites\/([^/]+)\/(accept|decline)$/);
    if (!match) err(404, 'NOT_FOUND');
    const invite = await first<{ id: string; conversation_id: string; inviter_id: string; invitee_id: string }>(env.DB, "SELECT id,conversation_id,inviter_id,invitee_id FROM group_invites WHERE id=? AND invitee_id=? AND status='pending'", match![1], ctx.userId);
    if (!invite) err(404, 'NOT_FOUND');
    if (await isBlockedEitherWay(env.DB, ctx.userId!, invite!.inviter_id)) err(403, 'BLOCKED');
    const memberStatus = await groupMemberStatus(env.DB, invite!.conversation_id, ctx.userId!);
    const inviterActive = await first(env.DB, "SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active'", invite!.conversation_id, invite!.inviter_id);
    if (match![2] === 'accept' && (memberStatus !== 'invited' || !inviterActive)) err(409, 'INVITE_EXPIRED');
    const accept = match![2] === 'accept'; const timestamp = now();
    try {
      const results = await env.DB.batch([
        statement(env.DB, "UPDATE group_invites SET status=?,updated_at=? WHERE id=? AND invitee_id=? AND status='pending' AND (?=0 OR (EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='invited') AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active')))", accept ? 'accepted' : 'declined', timestamp, invite!.id, ctx.userId, accept ? 1 : 0, invite!.conversation_id, ctx.userId, invite!.conversation_id, invite!.inviter_id),
        statement(env.DB, "UPDATE conversation_members SET status=?,joined_at=? WHERE conversation_id=? AND user_id=? AND status='invited' AND EXISTS (SELECT 1 FROM group_invites WHERE id=? AND status=?)", accept ? 'active' : 'left', accept ? timestamp : null, invite!.conversation_id, ctx.userId, invite!.id, accept ? 'accepted' : 'declined'),
        statement(env.DB, "UPDATE conversations SET crypto_epoch=crypto_epoch+1 WHERE id=? AND ?=1 AND EXISTS (SELECT 1 FROM group_invites WHERE id=? AND status='accepted') AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active')", invite!.conversation_id, accept ? 1 : 0, invite!.id, invite!.conversation_id, ctx.userId),
      ]);
      if (!results[0]?.meta?.changes) err(404, 'NOT_FOUND');
      if (accept && !results[1]?.meta?.changes) err(409, 'INVITE_EXPIRED');
      if (accept && !results[2]?.meta?.changes) err(409, 'INVITE_EXPIRED');
    } catch (error) {
      if (isConstraintError(error) && /member limit/i.test(error instanceof Error ? error.message : String(error))) err(409, 'GROUP_LIMIT');
      throw error;
    }
    return security(reply({ status: accept ? 'accepted' : 'declined', conversationId: accept ? invite!.conversation_id : null }));
  }
	  const keysPath=path.match(/^\/api\/conversations\/([^/]+)\/keys$/);
  if(keysPath&&method==='GET'){
    const c=await member(ctx,keysPath[1]);
    if(c.kind==='direct'){
      const other=await first<{user_id:string}>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId);
      if(!other||await isBlockedEitherWay(env.DB,ctx.userId!,other.user_id))err(404,'NOT_FOUND');
    }
    const rows=await all<UserRow>(env.DB,"SELECT u.* FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id=? AND cm.status='active' ORDER BY u.id",c.id);
    const members=[];
    for(const user of rows){
      if(user.id!==ctx.userId&&await isBlockedEitherWay(env.DB,ctx.userId!,user.id))continue;
      const encryptionPublicKey=publicKeyFromStorage(user.encryption_public_key);
      const signingPublicKey=publicKeyFromStorage(user.signing_public_key);
      if(!encryptionPublicKey||!signingPublicKey)err(409,'E2EE_SETUP_REQUIRED');
      const summary=await userSummary(ctx,user,await getPrivacy(env.DB,user.id));
      members.push({userId:user.id,encryptionPublicKey,signingPublicKey,label:summary.nickname||summary.username||''});
    }
    return security(reply({epoch:c.kind==='group'?c.crypto_epoch:0,members}));
  }
	  const messageItem=path.match(/^\/api\/conversations\/([^/]+)\/messages\/([a-f0-9]{32})$/);
	  if(messageItem&&(method==='PUT'||method==='DELETE')){
    const c=await member(ctx,messageItem[1]);
    if(c.kind==='direct'){
      const other=await first<{user_id:string}>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId);
      if(!other||await isBlockedEitherWay(env.DB,ctx.userId!,other.user_id))err(404,'NOT_FOUND');
    }
    const existing=await first<{sender_id:string;reply_to_message_id:string|null;deleted_at:string|null}>(env.DB,'SELECT sender_id,reply_to_message_id,deleted_at FROM messages WHERE id=? AND conversation_id=?',messageItem[2],c.id);
    if(!existing||existing.sender_id!==ctx.userId||existing.deleted_at)err(404,'MESSAGE_NOT_FOUND');
    if(method==='DELETE'){
      await limit(ctx,`message-delete:${ctx.userId}`,30,60);
      const deletedAt=now();
      const results=await env.DB.batch([
        statement(env.DB,"UPDATE messages SET body='',encrypted_payload=NULL,deleted_at=? WHERE id=? AND conversation_id=? AND sender_id=? AND deleted_at IS NULL",deletedAt,messageItem[2],c.id,ctx.userId),
        statement(env.DB,'DELETE FROM message_media WHERE message_id=? AND EXISTS (SELECT 1 FROM messages WHERE id=? AND deleted_at=?)',messageItem[2],messageItem[2],deletedAt),
        statement(env.DB,'DELETE FROM message_reactions WHERE message_id=? AND EXISTS (SELECT 1 FROM messages WHERE id=? AND deleted_at=?)',messageItem[2],messageItem[2],deletedAt),
      ]);
      if(!results[0]?.meta?.changes)err(404,'MESSAGE_NOT_FOUND');
      return security(reply({messageId:messageItem[2],deletedAt}));
    }
    await limit(ctx,`message-edit:${ctx.userId}`,30,60);
    const b=parse(encryptedMessageSchema,await body(ctx));
    if(b.messageId!==messageItem[2]||b.replyToMessageId!==(existing.reply_to_message_id||null))err(400,'INVALID_INPUT');
    if(new Set(b.attachmentIds).size!==b.attachmentIds.length||new Set(b.encryptedPayload.recipients.map((entry)=>entry.userId)).size!==b.encryptedPayload.recipients.length)err(400,'INVALID_INPUT');
    const epoch=c.kind==='group'?c.crypto_epoch:0;
    if(b.encryptedPayload.epoch!==epoch)err(409,'KEY_EPOCH_CHANGED');
    const expected=await expectedRecipientIds(ctx,c);
    const supplied=b.encryptedPayload.recipients.map((entry)=>entry.userId).sort();
    if(expected.length!==supplied.length||expected.some((id,index)=>id!==supplied[index]))err(409,'KEY_EPOCH_CHANGED');
    const recipientKeys=await all<{id:string;encryption_public_key:string|null;signing_public_key:string|null}>(env.DB,`SELECT id,encryption_public_key,signing_public_key FROM users WHERE id IN (${expected.map(()=>'?').join(',')})`,...expected);
    if(recipientKeys.length!==expected.length||recipientKeys.some((user)=>!publicKeyFromStorage(user.encryption_public_key)||!publicKeyFromStorage(user.signing_public_key)))err(409,'E2EE_SETUP_REQUIRED');
    for(const recipient of b.encryptedPayload.recipients){try{await crypto.subtle.importKey('jwk',recipient.ephemeralPublicKey,{name:'ECDH',namedCurve:'P-256'},false,[]);}catch{err(400,'INVALID_INPUT');}}
    for(const id of b.attachmentIds)if(!await first(env.DB,"SELECT id FROM media WHERE id=? AND owner_id=? AND purpose='attachment' AND status='ready' AND upload_state='ready'",id,ctx.userId))err(400,'INVALID_FILE_REFERENCE');
    const sender=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',ctx.userId);
    if(!sender?.signing_public_key)err(409,'E2EE_SETUP_REQUIRED');
    if(!await verifyEncryptedMessageSignature(sender,c.id,b.messageId,b.attachmentIds,b.encryptedPayload,b.replyToMessageId))err(400,'INVALID_MESSAGE_SIGNATURE');
    const editedAt=now();
    const results=await env.DB.batch([
      statement(env.DB,"UPDATE messages SET body='',encrypted_payload=?,edited_at=? WHERE id=? AND conversation_id=? AND sender_id=? AND deleted_at IS NULL AND reply_to_message_id IS ? AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active') AND EXISTS (SELECT 1 FROM conversations WHERE id=? AND crypto_epoch=?)",JSON.stringify(b.encryptedPayload),editedAt,b.messageId,c.id,ctx.userId,existing.reply_to_message_id,c.id,ctx.userId,c.id,epoch),
      statement(env.DB,'DELETE FROM message_media WHERE message_id=? AND EXISTS (SELECT 1 FROM messages WHERE id=? AND sender_id=? AND edited_at=?)',b.messageId,b.messageId,ctx.userId,editedAt),
      ...b.attachmentIds.map((id)=>statement(env.DB,'INSERT INTO message_media(message_id,media_id) SELECT ?,? WHERE EXISTS (SELECT 1 FROM messages WHERE id=? AND sender_id=? AND edited_at=?)',b.messageId,id,b.messageId,ctx.userId,editedAt)),
    ]);
    if(!results[0]?.meta?.changes)err(409,'KEY_EPOCH_CHANGED');
    if(results.some((result)=>result.success===false))err(500,'INTERNAL_ERROR');
    return security(reply({messageId:b.messageId,editedAt}));
  }
	  const reactionPath=path.match(/^\/api\/conversations\/([^/]+)\/messages\/([a-f0-9]{32})\/reactions$/);
	  if(reactionPath&&(method==='POST'||method==='DELETE')){
    const c=await member(ctx,reactionPath[1]);
    if(c.kind==='direct'){
      const other=await first<{user_id:string}>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId);
      if(!other||await isBlockedEitherWay(env.DB,ctx.userId!,other.user_id))err(404,'NOT_FOUND');
    }
    const message=await first<{sender_id:string}>(env.DB,'SELECT sender_id FROM messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL',reactionPath[2],c.id);
    if(!message||(c.kind==='group'&&await isBlockedEitherWay(env.DB,ctx.userId!,message.sender_id)))err(404,'MESSAGE_NOT_FOUND');
    const b=parse(z.object({emoji:z.enum(['👍','❤️','😂','😮','😢','🎉'])}).strict(),await body(ctx));
    await limit(ctx,`reaction:${ctx.userId}`,120,60);
    if(method==='POST')await run(env.DB,'INSERT OR IGNORE INTO message_reactions(message_id,user_id,emoji) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL)',reactionPath[2],ctx.userId,b.emoji,reactionPath[2],c.id);
    else await run(env.DB,'DELETE FROM message_reactions WHERE message_id=? AND user_id=? AND emoji=?',reactionPath[2],ctx.userId,b.emoji);
    return security(reply({messageId:reactionPath[2],emoji:b.emoji,reacted:method==='POST'}));
  }
	  const msg=path.match(/^\/api\/conversations\/([^/]+)\/messages$/);
  if(msg){
    const c=await member(ctx,msg[1]);
    if(c.kind==='direct'){
      const other=await first<{user_id:string}>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId);
      if(!other||await isBlockedEitherWay(env.DB,ctx.userId!,other.user_id))err(404,'NOT_FOUND');
    }
    if(method==='GET'){
      let rows=await all<any>(env.DB,'SELECT m.id,m.body,m.encrypted_payload,m.created_at,m.sender_id,m.reply_to_message_id,m.edited_at,m.deleted_at FROM messages m WHERE m.conversation_id=? ORDER BY m.created_at DESC,m.id DESC LIMIT 100',c.id);
      rows=rows.reverse(); const messages=[];
      for(const m of rows){
        if(c.kind==='group'&&await isBlockedEitherWay(env.DB,ctx.userId!,m.sender_id))continue;
        const sender=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',m.sender_id);
        if(!sender)continue;
        const summary=await userSummary(ctx,sender,await getPrivacy(env.DB,sender.id));
        const refs=await all<{media_id:string}>(env.DB,'SELECT media_id FROM message_media WHERE message_id=? ORDER BY media_id',m.id);
        let encryptedPayload:EncryptedMessage|null=null;
        if(m.encrypted_payload){try{encryptedPayload=JSON.parse(m.encrypted_payload) as EncryptedMessage;}catch{encryptedPayload=null;}}
        const reactions=await all<{emoji:string;count:number;reacted_by_me:number}>(env.DB,'SELECT emoji,COUNT(*) AS count,MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS reacted_by_me FROM message_reactions WHERE message_id=? GROUP BY emoji ORDER BY emoji',ctx.userId,m.id);
        messages.push({id:m.id,body:m.deleted_at?'':encryptedPayload?'':m.body,encryptedPayload:m.deleted_at?null:encryptedPayload,attachmentIds:m.deleted_at?[]:refs.map((ref)=>ref.media_id),createdAt:m.created_at,isMine:m.sender_id===ctx.userId,senderUserId:m.sender_id,sender:{username:summary.username,nickname:summary.nickname,avatarUrl:summary.avatarUrl},replyToMessageId:m.reply_to_message_id||null,editedAt:m.edited_at||null,deletedAt:m.deleted_at||null,reactions:reactions.map((reaction)=>({emoji:reaction.emoji,count:reaction.count,reactedByMe:Boolean(reaction.reacted_by_me)}))});
      }
      return security(reply({messages}));
    }
    if(method==='POST'){
      if(c.kind==='direct'){
        const otherId=(await first<{user_id:string}>(env.DB,"SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? AND status='active'",c.id,ctx.userId))?.user_id;
        if(!otherId||!await canSendDirectMessage(env.DB,ctx.userId!,otherId))err(403,'MESSAGE_NOT_ALLOWED');
      }
      await limit(ctx,`message:${ctx.userId}`,120,60);
      const b=parse(encryptedMessageSchema,await body(ctx));
      const existing=await first<{conversation_id:string;sender_id:string;encrypted_payload:string|null;reply_to_message_id:string|null;created_at:string}>(env.DB,'SELECT conversation_id,sender_id,encrypted_payload,reply_to_message_id,created_at FROM messages WHERE id=?',b.messageId);
      if(existing){
        if(existing.conversation_id!==c.id||existing.sender_id!==ctx.userId||existing.encrypted_payload!==JSON.stringify(b.encryptedPayload)||(existing.reply_to_message_id||null)!==b.replyToMessageId)err(409,'MESSAGE_ID_CONFLICT');
        const refs=await all<{media_id:string}>(env.DB,'SELECT media_id FROM message_media WHERE message_id=? ORDER BY media_id',b.messageId);
        const storedIds=refs.map((ref)=>ref.media_id).sort();const requestedIds=[...b.attachmentIds].sort();
        if(storedIds.length!==requestedIds.length||storedIds.some((id,index)=>id!==requestedIds[index]))err(409,'MESSAGE_ID_CONFLICT');
        return security(reply({messageId:b.messageId,createdAt:existing.created_at},200));
      }
      if(new Set(b.attachmentIds).size!==b.attachmentIds.length||new Set(b.encryptedPayload.recipients.map((entry)=>entry.userId)).size!==b.encryptedPayload.recipients.length)err(400,'INVALID_INPUT');
      if(b.encryptedPayload.epoch!==(c.kind==='group'?c.crypto_epoch:0))err(409,'KEY_EPOCH_CHANGED');
      const expected=await expectedRecipientIds(ctx,c);
      const supplied=b.encryptedPayload.recipients.map((entry)=>entry.userId).sort();
      if(expected.length!==supplied.length||expected.some((id,index)=>id!==supplied[index]))err(409,'KEY_EPOCH_CHANGED');
      const recipientKeys=await all<{id:string;encryption_public_key:string|null;signing_public_key:string|null}>(env.DB,`SELECT id,encryption_public_key,signing_public_key FROM users WHERE id IN (${expected.map(()=>'?').join(',')})`,...expected);
      if(recipientKeys.length!==expected.length||recipientKeys.some((user)=>!publicKeyFromStorage(user.encryption_public_key)||!publicKeyFromStorage(user.signing_public_key)))err(409,'E2EE_SETUP_REQUIRED');
      for(const recipient of b.encryptedPayload.recipients){
        try{await crypto.subtle.importKey('jwk',recipient.ephemeralPublicKey,{name:'ECDH',namedCurve:'P-256'},false,[]);}catch{err(400,'INVALID_INPUT');}
      }
      if(b.replyToMessageId&&!await first(env.DB,'SELECT id FROM messages WHERE id=? AND conversation_id=? AND deleted_at IS NULL',b.replyToMessageId,c.id))err(404,'MESSAGE_NOT_FOUND');
      for(const id of b.attachmentIds)if(!await first(env.DB,"SELECT id FROM media WHERE id=? AND owner_id=? AND purpose='attachment' AND status='ready' AND upload_state='ready'",id,ctx.userId))err(400,'INVALID_FILE_REFERENCE');
      const sender=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=?',ctx.userId);
      if(!sender?.signing_public_key)err(409,'E2EE_SETUP_REQUIRED');
      if(!await verifyEncryptedMessageSignature(sender,c.id,b.messageId,b.attachmentIds,b.encryptedPayload,b.replyToMessageId))err(400,'INVALID_MESSAGE_SIGNATURE');
      const serialized=JSON.stringify(b.encryptedPayload);
      const statements=[
        statement(env.DB,"INSERT INTO messages(id,conversation_id,sender_id,body,encrypted_payload,reply_to_message_id) SELECT ?,?,?, '', ?,? WHERE EXISTS (SELECT 1 FROM conversations WHERE id=? AND crypto_epoch=?) AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=? AND status='active') AND (? IS NULL OR EXISTS (SELECT 1 FROM messages target WHERE target.id=? AND target.conversation_id=? AND target.deleted_at IS NULL))",b.messageId,c.id,ctx.userId,serialized,b.replyToMessageId,c.id,c.kind==='group'?c.crypto_epoch:0,c.id,ctx.userId,b.replyToMessageId,b.replyToMessageId,c.id),
        ...b.attachmentIds.map((id)=>statement(env.DB,'INSERT INTO message_media(message_id,media_id) SELECT ?,? WHERE EXISTS (SELECT 1 FROM messages WHERE id=?)',b.messageId,id,b.messageId)),
      ];
      const results=await env.DB.batch(statements);
      if(!results[0]?.meta?.changes)err(409,'KEY_EPOCH_CHANGED');
      if(results.some((result)=>result.success===false))err(500,'INTERNAL_ERROR');
      try {
        const notificationWork=emitReceivedMessageWebhooks(ctx,expected,c.id,b.messageId,sender).catch(()=>undefined);
        ctx.executionContext?.waitUntil(notificationWork);
      } catch { /* notification preparation or delivery never changes the saved message result */ }
      return security(reply({messageId:b.messageId,createdAt:now()},201));
    }
  }
  if (path === '/api/media' && method === 'POST') {
    await limit(ctx, `media:${ctx.userId}`, 30, 60);
    const maxBodyBytes = MAX_ATTACHMENT + 16 + 64 * 1024;
    const declaredLength = Number(request.headers.get('content-length') || 0);
    if (declaredLength > maxBodyBytes) err(413, 'FILE_TOO_LARGE');
    const rawBody = await readBoundedBody(request, maxBodyBytes);
    const formHeaders = new Headers(request.headers);
    formHeaders.delete('content-length');
    const parseBody = new ArrayBuffer(rawBody.byteLength);
    new Uint8Array(parseBody).set(rawBody);
    let form: FormData;
    try { form = await new Request(request.url, { method: 'POST', headers: formHeaders, body: parseBody }).formData(); }
    catch { err(400, 'INVALID_INPUT'); }
    const fileParts = form.getAll('file'); const purposeParts = form.getAll('purpose'); const mediaIdParts = form.getAll('mediaId');
    if (fileParts.length !== 1 || purposeParts.length !== 1 || mediaIdParts.length > 1 || [...form.keys()].some((key) => !['file','purpose','mediaId'].includes(key))) err(400, 'INVALID_INPUT');
    const file = fileParts[0]; const requestedPurpose = purposeParts[0]; const requestedMediaId = mediaIdParts[0];
    if (!(file instanceof File)) err(400, 'FILE_REQUIRED');
    if (requestedPurpose !== 'attachment' && requestedPurpose !== 'avatar') err(400, 'INVALID_INPUT');
    if (requestedMediaId !== undefined && (typeof requestedMediaId !== 'string' || !/^[a-f0-9]{32}$/i.test(requestedMediaId))) err(400, 'INVALID_INPUT');
    const purposeType = requestedPurpose as 'attachment' | 'avatar';
    const maxSize = purposeType === 'avatar' ? MAX_AVATAR : MAX_ATTACHMENT + 16;
    if (file.size <= 0 || file.size > maxSize) err(413, 'FILE_TOO_LARGE');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const imageMime = purposeType === 'avatar' ? detectImageMime(bytes) : null;
    if (purposeType === 'avatar' && !imageMime) err(400, 'INVALID_AVATAR_FILE');
    const id = typeof requestedMediaId === 'string' ? requestedMediaId.toLowerCase() : newId(); const objectKey = `media/${crypto.randomUUID().replaceAll('-', '')}`;
    const originalName = safeOriginalName(file.name); const contentType = imageMime || 'application/octet-stream';
    const oldAvatar = purposeType === 'avatar' ? await first<MediaRow>(env.DB, "SELECT * FROM media WHERE id=(SELECT avatar_media_id FROM users WHERE id=?) AND owner_id=? AND purpose='avatar' AND status='ready'", ctx.userId, ctx.userId) : null;
    const reserved = await run(env.DB, "INSERT INTO media(id,owner_id,purpose,original_name,mime_type,size_bytes,object_key,status,upload_state) VALUES(?,?,?,?,?,?,?,'deleting','uploading')", id, ctx.userId, purposeType, originalName, contentType, file.size, objectKey);
    if (reserved.success === false || reserved.meta?.changes !== 1) err(500, 'INTERNAL_ERROR');
    try {
      await env.MEDIA.put(objectKey, bytes, { httpMetadata: { contentType } });
      const statements = [statement(env.DB, "UPDATE media SET status='ready',upload_state='ready' WHERE id=? AND owner_id=? AND status='deleting' AND upload_state='uploading'", id, ctx.userId)];
      if (purposeType === 'avatar') {
        statements.push(statement(env.DB, 'UPDATE users SET avatar_media_id=? WHERE id=? AND avatar_media_id IS ?', id, ctx.userId, oldAvatar?.id ?? null));
        if (oldAvatar) statements.push(statement(env.DB, "UPDATE media SET status='deleting' WHERE id=? AND owner_id=? AND status='ready'", oldAvatar.id, ctx.userId));
      }
      const results = await env.DB.batch(statements);
      if (results.some((result) => result.success === false) || !results[0]?.meta?.changes || (purposeType === 'avatar' && !results[1]?.meta?.changes)) throw new Error('Media metadata transaction failed');
    } catch (error) {
      try { await run(env.DB, "UPDATE media SET upload_state='ready' WHERE id=? AND owner_id=? AND status='deleting' AND upload_state='uploading'", id, ctx.userId); } catch { /* the reservation remains available for a later retry */ }
      try {
        await env.MEDIA.delete(objectKey);
        await run(env.DB, "DELETE FROM media WHERE id=? AND owner_id=? AND status='deleting'", id, ctx.userId);
      } catch { /* retain the D1 row and deleting status so the object can be retried */ }
      throw error;
    }
    if (oldAvatar) {
      try { await env.MEDIA.delete(oldAvatar.object_key); await run(env.DB, "DELETE FROM media WHERE id=? AND status='deleting'", oldAvatar.id); } catch { /* a later delete request can retry the deleting object */ }
    }
    const url = `/api/media/${id}${purposeType === 'attachment' ? `?name=${encodeURIComponent(originalName)}` : ''}`;
    return security(reply({ mediaId: id, url, name: originalName, size: file.size, purpose: purposeType }, 201));
  }
  const media=path.match(/^\/api\/media\/([a-f0-9]{32})$/i);if(media&&method==='GET'){const id=media[1].toLowerCase();const m=await first<MediaRow>(env.DB,"SELECT * FROM media WHERE id=? AND status='ready'",id);if(!m)err(404,'NOT_FOUND');if(m.purpose==='avatar'){const owner=await first<UserRow>(env.DB,'SELECT * FROM users WHERE id=? AND avatar_media_id=?',m!.owner_id,id);if(!owner||!await mayView(env.DB,(await getPrivacy(env.DB,owner.id)).avatar_visibility,ctx.userId,owner.id))err(404,'NOT_FOUND');}else{const refs=await all<any>(env.DB,"SELECT c.kind,mm.media_id,m.sender_id FROM message_media mm JOIN messages m ON m.id=mm.message_id JOIN conversations c ON c.id=m.conversation_id JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=? AND cm.status='active' WHERE mm.media_id=?",ctx.userId,id);let ok=false;for(const r of refs)if(!await isBlockedEitherWay(env.DB,ctx.userId,r.sender_id))ok=true;if(!ok)err(404,'NOT_FOUND')}const o=await env.MEDIA.get(m!.object_key);if(!o)err(404,'NOT_FOUND');const h=new Headers();h.set('content-type',m!.purpose==='avatar'?m!.mime_type:'application/octet-stream');h.set('content-disposition',m!.purpose==='avatar'?'inline':`attachment; filename*=UTF-8''${encodeURIComponent(m!.original_name)}`);h.set('x-content-type-options','nosniff');h.set('cache-control','private, no-store');h.set('content-security-policy',"default-src 'none'; sandbox");return new Response(o!.body,{status:200,headers:h});}
  if (path.startsWith('/api/media/') && method === 'DELETE') {
    const id = path.slice('/api/media/'.length);
    if (!/^[a-f0-9]{32}$/i.test(id)) err(404, 'NOT_FOUND');
    let media = await first<MediaRow>(env.DB, 'SELECT * FROM media WHERE id=? AND owner_id=?', id.toLowerCase(), ctx.userId);
    if (!media) err(404, 'NOT_FOUND');
    if (media!.upload_state === 'uploading') {
      if (!Number.isFinite(Date.parse(media!.created_at)) || Date.now() - Date.parse(media!.created_at) < 15 * 60 * 1000) err(409, 'UPLOAD_IN_PROGRESS');
      const released = await run(env.DB, "UPDATE media SET upload_state='ready' WHERE id=? AND owner_id=? AND status='deleting' AND upload_state='uploading'", id.toLowerCase(), ctx.userId);
      if (released.meta?.changes) media = { ...media!, upload_state: 'ready' };
      else media = await first<MediaRow>(env.DB, 'SELECT * FROM media WHERE id=? AND owner_id=?', id.toLowerCase(), ctx.userId);
      if (!media || media.upload_state === 'uploading') err(409, 'UPLOAD_IN_PROGRESS');
    }
    if (media!.status === 'ready') {
      if (await first(env.DB, 'SELECT 1 FROM message_media WHERE media_id=? LIMIT 1', id.toLowerCase()) || await first(env.DB, 'SELECT 1 FROM users WHERE avatar_media_id=? LIMIT 1', id.toLowerCase())) err(409, 'FILE_IN_USE');
    }
    if (media!.status === 'ready') {
      try {
        const changed = await run(env.DB, "UPDATE media SET status='deleting' WHERE id=? AND owner_id=? AND status=?", id.toLowerCase(), ctx.userId, media!.status);
        if (!changed.meta?.changes) { const current = await first<{ status: string }>(env.DB, 'SELECT status FROM media WHERE id=? AND owner_id=?', id.toLowerCase(), ctx.userId); if (current?.status !== 'deleting') err(404, 'NOT_FOUND'); }
      } catch (error) { if (isConstraintError(error)) err(409, 'FILE_IN_USE'); throw error; }
    }
    try {
      await env.MEDIA.delete(media!.object_key);
      await run(env.DB, "DELETE FROM media WHERE id=? AND owner_id=? AND status='deleting'", id.toLowerCase(), ctx.userId);
    } catch { err(503, 'MEDIA_DELETE_RETRY'); }
    return security(empty());
  }
  err(404,'NOT_FOUND');
 }catch(e){if(e instanceof ApiError)return security(reply({error:e.code},e.status));if(e instanceof z.ZodError)return security(reply({error:'INVALID_INPUT'},400));return security(reply({error:'INTERNAL_ERROR'},500));}
}
