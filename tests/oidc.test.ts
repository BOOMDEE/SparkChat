import { describe, expect, it } from 'vitest';
import { fetchDiscovery, pkceChallenge, verifyIdToken, VOIDID_ISSUER, VOIDID_REDIRECT_URI } from '../src/worker/oidc.js';

describe('OIDC helpers', () => {
  it('uses the production SparkChat callback exactly', () => {
    expect(VOIDID_ISSUER).toBe('https://account.boomdee.dpdns.org/api/auth');
    expect(VOIDID_REDIRECT_URI).toBe('https://sparkchat.boomdee.dpdns.org/api/auth/voidid/callback');
  });
  it('uses discovery and validates the configured issuer and required endpoints', async () => {
    const response = await fetchDiscovery('https://issuer.example.test', async () => new Response(JSON.stringify({
      issuer: 'https://issuer.example.test', authorization_endpoint: 'https://issuer.example.test/authorize', token_endpoint: 'https://issuer.example.test/token', userinfo_endpoint: 'https://issuer.example.test/userinfo', jwks_uri: 'https://issuer.example.test/jwks',
    }), { status: 200 }));
    expect(response.authorization_endpoint).toContain('/authorize');
  });
  it('rejects discovery endpoints that are not HTTPS or contain URL credentials', async () => {
    await expect(fetchDiscovery('https://issuer.example.test', async () => new Response(JSON.stringify({
      issuer: 'https://issuer.example.test', authorization_endpoint: 'http://issuer.example.test/authorize', token_endpoint: 'https://issuer.example.test/token', jwks_uri: 'https://issuer.example.test/jwks',
    }), { status: 200 }))).rejects.toThrow('OIDC_DISCOVERY_INVALID');
    await expect(fetchDiscovery('https://issuer.example.test', async () => new Response(JSON.stringify({
      issuer: 'https://issuer.example.test', authorization_endpoint: 'https://issuer.example.test/authorize', token_endpoint: 'https://client:secret@issuer.example.test/token', jwks_uri: 'https://issuer.example.test/jwks',
    }), { status: 200 }))).rejects.toThrow('OIDC_DISCOVERY_INVALID');
  });

  it('generates the RFC 7636 S256 challenge', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('rejects a JWT with the wrong issuer, audience, nonce or expiry before session mapping', async () => {
    const header = btoa(JSON.stringify({ alg: 'RS256', kid: 'missing' })).replaceAll('=', '');
    const payload = btoa(JSON.stringify({ iss: 'https://wrong.example', sub: 'subject', aud: 'other', nonce: 'wrong', exp: 1 })).replaceAll('=', '');
    await expect(verifyIdToken(`${header}.${payload}.invalid`, { issuer: 'https://issuer.example.test', clientId: 'client', nonce: 'nonce', jwks: {} })).rejects.toThrow(/OIDC_ID_TOKEN/);
  });

  it('requires a matching authorized party for multiple audiences and requires issued-at', async () => {
    const now = 1_700_000_000;
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey) as JsonWebKey & { kid?: string };
    jwk.kid = 'test-key';
    const encode = (value: unknown) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    };
    const sign = async (claims: Record<string, unknown>) => {
      const input = `${encode({ alg: 'ES256', kid: 'test-key', typ: 'JWT' })}.${encode(claims)}`;
      const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, new TextEncoder().encode(input)));
      let binary = '';
      for (const byte of signature) binary += String.fromCharCode(byte);
      const encodedSignature = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      return `${input}.${encodedSignature}`;
    };
    const expected = { issuer: 'https://issuer.example.test', clientId: 'client', nonce: 'nonce', jwks: { 'test-key': jwk }, now };
    const claims = { iss: expected.issuer, sub: 'subject', exp: now + 300, iat: now, nonce: expected.nonce };

    await expect(verifyIdToken(await sign({ ...claims, aud: ['client', 'other'] }), expected)).rejects.toThrow('OIDC_ID_TOKEN_CLAIMS');
    await expect(verifyIdToken(await sign({ ...claims, aud: ['client', 'other'], azp: 'other' }), expected)).rejects.toThrow('OIDC_ID_TOKEN_CLAIMS');
    await expect(verifyIdToken(await sign({ ...claims, aud: ['client', 'other'], azp: 'client' }), expected)).resolves.toMatchObject({ sub: 'subject' });
    await expect(verifyIdToken(await sign({ iss: claims.iss, sub: claims.sub, aud: 'client', exp: claims.exp, nonce: claims.nonce }), expected)).rejects.toThrow('OIDC_ID_TOKEN_EXPIRED');
  });
});
