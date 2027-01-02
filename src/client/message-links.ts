export const localEncryptedFile = /^\/api\/media\/([a-f0-9]{32})(?:\?name=([^#]*))?#sc-e2ee=v1\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{16})(?:\.([A-Za-z0-9_-]+))?$/i;

export function encodeBase64UrlText(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeBase64UrlText(value: string): string {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
