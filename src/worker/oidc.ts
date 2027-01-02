export const VOIDID_ISSUER = 'https://account.boomdee.dpdns.org/api/auth';
export const VOIDID_REDIRECT_URI = 'https://sparkchat.boomdee.dpdns.org/api/auth/voidid/callback';
export const VOIDID_HEALTH_URL = 'https://account.boomdee.dpdns.org/api/health';
export const OIDC_STATE_COOKIE = 'sparkchat_oidc_state';
export const OIDC_NONCE_COOKIE = 'sparkchat_oidc_nonce';
export const OIDC_VERIFIER_COOKIE = 'sparkchat_oidc_verifier';
export const OIDC_BINDING_COOKIE = 'sparkchat_oidc_binding';
export const OIDC_MAX_AGE_SECONDS = 600;

type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; userinfo_endpoint?: string; jwks_uri: string };
type JwtHeader = { alg?: string; kid?: string; typ?: string };
export type OidcClaims = { iss?: string; sub?: string; aud?: string | string[]; azp?: string; exp?: number; iat?: number; nonce?: string; name?: string; preferred_username?: string; email?: string };

function isHttpsEndpoint(value: string | undefined, trustedOrigin?: string): value is string {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash && (!trustedOrigin || url.origin === trustedOrigin);
  } catch {
    return false;
  }
}

function b64urlBytes(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function b64urlJson<T>(value: string): T { return JSON.parse(new TextDecoder().decode(b64urlBytes(value))) as T; }
function b64url(value: Uint8Array): string { let binary = ''; for (const byte of value) binary += String.fromCharCode(byte); return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
export function randomUrlSafe(bytes = 32): string { return b64url(crypto.getRandomValues(new Uint8Array(bytes))); }
export async function pkceChallenge(verifier: string): Promise<string> { return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))); }

export async function fetchDiscovery(issuer = VOIDID_ISSUER, fetcher: typeof fetch = fetch): Promise<Discovery> {
  let issuerOrigin: string;
  try {
    const issuerUrl = new URL(issuer);
    if (!isHttpsEndpoint(issuer)) throw new Error('OIDC_DISCOVERY_INVALID');
    issuerOrigin = issuerUrl.origin;
  } catch {
    throw new Error('OIDC_DISCOVERY_INVALID');
  }
  const response = await fetcher(`${issuer}/.well-known/openid-configuration`, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    redirect: 'manual',
  });
  if (!response.ok) throw new Error('OIDC_DISCOVERY_FAILED');
  const discovery = await response.json() as Partial<Discovery>;
  if (
    discovery.issuer !== issuer ||
    !isHttpsEndpoint(discovery.authorization_endpoint, issuerOrigin) ||
    !isHttpsEndpoint(discovery.token_endpoint, issuerOrigin) ||
    !isHttpsEndpoint(discovery.jwks_uri, issuerOrigin) ||
    (discovery.userinfo_endpoint !== undefined && !isHttpsEndpoint(discovery.userinfo_endpoint, issuerOrigin))
  ) {
    throw new Error('OIDC_DISCOVERY_INVALID');
  }
  return discovery as Discovery;
}

function audienceMatches(aud: string | string[] | undefined, clientId: string): boolean { return Array.isArray(aud) ? aud.length > 0 && aud.every((value) => typeof value === 'string') && aud.includes(clientId) : aud === clientId; }
export async function verifyIdToken(token: string, expected: { issuer: string; clientId: string; nonce: string; jwks: Record<string, JsonWebKey>; now?: number }): Promise<OidcClaims> {
  const parts = token.split('.'); if (parts.length !== 3) throw new Error('OIDC_ID_TOKEN_INVALID');
  const header = b64urlJson<JwtHeader>(parts[0]); const claims = b64urlJson<OidcClaims>(parts[1]);
  if (!header.kid || !['RS256', 'ES256'].includes(header.alg || '')) throw new Error('OIDC_ID_TOKEN_ALG');
  if (claims.iss !== expected.issuer || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255 || !audienceMatches(claims.aud, expected.clientId) || claims.nonce !== expected.nonce) throw new Error('OIDC_ID_TOKEN_CLAIMS');
  if ((Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== expected.clientId) || (claims.azp !== undefined && claims.azp !== expected.clientId)) throw new Error('OIDC_ID_TOKEN_CLAIMS');
  const now = expected.now ?? Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= now || typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > now + 60) throw new Error('OIDC_ID_TOKEN_EXPIRED');
  const jwk = expected.jwks[header.kid]; if (!jwk) throw new Error('OIDC_JWK_NOT_FOUND');
  const algorithm = header.alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : { name: 'ECDSA', namedCurve: 'P-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  const signature = b64urlBytes(parts[2]) as Uint8Array<ArrayBuffer>;
  const valid = await crypto.subtle.verify(header.alg === 'RS256' ? algorithm : { name: 'ECDSA', hash: 'SHA-256' }, key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error('OIDC_ID_TOKEN_SIGNATURE');
  return claims;
}
export function oidcCookie(name: string, value: string, url: URL): string { const secure = url.protocol === 'https:' ? '; Secure' : ''; return `${name}=${value}; Path=/api/auth/voidid; Max-Age=${OIDC_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure}`; }
export function clearOidcCookie(name: string, url: URL): string { return oidcCookie(name, '', url) + '; Max-Age=0'; }
export function bindingCookie(value: string, url: URL): string { const secure = url.protocol === 'https:' ? '; Secure' : ''; return `${OIDC_BINDING_COOKIE}=${value}; Path=/api/auth/voidid/bind; Max-Age=${OIDC_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict${secure}`; }
export function clearBindingCookie(url: URL): string { return bindingCookie('', url) + '; Max-Age=0'; }
export function readCookie(request: Request, name: string): string | null { const raw = request.headers.get('cookie') || ''; for (const part of raw.split(';')) { const i = part.indexOf('='); if (i >= 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null; } return null; }
export { b64urlJson };
