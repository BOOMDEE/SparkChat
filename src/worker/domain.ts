export type Visibility = 'all' | 'friends' | 'self';
export type InteractionScope = 'all' | 'friends' | 'closed';

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
    this.name = 'ApiError';
  }
}

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID().replaceAll('-', '');

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function validateUsername(value: string): boolean {
  return /^[a-z0-9_]{3,32}$/.test(value);
}

export function validateSparkCallUsername(value: string): boolean {
  return value.length === 0 || /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}

export function buildSparkCallUrl(value: string | null | undefined): string | null {
  if (!value || !validateSparkCallUsername(value)) return null;
  return `https://call.eg.com/makecall/${encodeURIComponent(value)}`;
}

const MEDIA_PATH = /^\/api\/media\/([a-f0-9]{32})(?:\?name=[^?&#\s<>\\]{1,600})?$/i;
export type FileReference = { raw: string; url: string; mediaId: string | null };

export function validateFileUrl(raw: string): FileReference | null {
  if (!raw || raw.length > 2048 || /[\s<>\\\u0000-\u001f]/.test(raw)) return null;
  const local = MEDIA_PATH.exec(raw);
  if (local) return { raw, url: raw, mediaId: local[1].toLowerCase() };
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return { raw, url: url.toString(), mediaId: null };
  } catch {
    return null;
  }
}

export function extractFileReferences(body: string): FileReference[] {
  const refs: FileReference[] = [];
  for (const match of body.matchAll(/file<([^<>]*)>/g)) {
    const reference = validateFileUrl(match[1]);
    if (reference) refs.push(reference);
  }
  return refs;
}

export function safeDisplayName(value: string): string {
  try {
    const parsed = new URL(value, 'https://sparkchat.invalid');
    const last = parsed.pathname.split('/').filter(Boolean).at(-1) || parsed.hostname || 'file';
    return decodeURIComponent(last).replace(/[\u0000-\u001f<>]/g, '').slice(0, 100) || 'file';
  } catch {
    return 'file';
  }
}

const PASSWORD_ITERATIONS = 600_000;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function derivePasswordKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations }, material, 512));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derivePasswordKey(password, salt, PASSWORD_ITERATIONS);
  return `pbkdf2$${PASSWORD_ITERATIONS}$sha256$${toHex(salt)}$${toHex(key)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [scheme, iterationText, digest, saltHex, keyHex] = stored.split('$');
    const iterations = Number(iterationText);
    if (scheme !== 'pbkdf2' || digest !== 'sha256' || iterations !== PASSWORD_ITERATIONS || !/^[a-f0-9]{32}$/i.test(saltHex || '') || !/^[a-f0-9]{128}$/i.test(keyHex || '')) return false;
    const expected = fromHex(keyHex!);
    const actual = await derivePasswordKey(password, fromHex(saltHex!), iterations);
    let difference = 0;
    for (let i = 0; i < expected.length; i++) difference |= expected[i] ^ actual[i];
    return difference === 0;
  } catch {
    return false;
  }
}

export async function hashToken(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('cookie');
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export function setSessionCookie(token: string, requestUrl: URL): string {
  const secure = requestUrl.protocol === 'https:' ? '; Secure' : '';
  return `sparkchat_session=${token}; Path=/; Max-Age=604800; HttpOnly; SameSite=Strict${secure}`;
}

export function clearSessionCookie(requestUrl: URL): string {
  const secure = requestUrl.protocol === 'https:' ? '; Secure' : '';
  return `sparkchat_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}`;
}

export function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6) {
    const signature = String.fromCharCode(...bytes.slice(0, 6));
    if (signature === 'GIF87a' || signature === 'GIF89a') return 'image/gif';
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export function safeOriginalName(value: string): string {
  return value.replaceAll('\\', '/').split('/').at(-1)?.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180) || 'file';
}
