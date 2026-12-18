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
});
