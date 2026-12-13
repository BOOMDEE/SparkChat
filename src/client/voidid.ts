const VOIDID_ISSUER = 'https://account.boomdee.dpdns.org/api/auth';
const DISCOVERY_PATH = '/.well-known/openid-configuration';
const DISCOVERY_TIMEOUT_MS = 3500;
const STATE_KEY = 'sparkchat.voidid.oauth.state';
const VERIFIER_KEY = 'sparkchat.voidid.oauth.verifier';

type Discovery = { authorization_endpoint?: string; issuer?: string };

function configured(): boolean {
  return Boolean(import.meta.env.VITE_VOIDID_CLIENT_ID && import.meta.env.VITE_VOIDID_REDIRECT_URI);
}

function randomUrlSafe(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function fetchDiscovery(): Promise<Discovery> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  try {
    const response = await fetch(`${VOIDID_ISSUER}${DISCOVERY_PATH}`, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error('VOIDID_DISCOVERY_FAILED');
    const discovery = await response.json() as Discovery;
    if (discovery.issuer !== VOIDID_ISSUER || !discovery.authorization_endpoint) throw new Error('VOIDID_DISCOVERY_INVALID');
    return discovery;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isVoidIdConfigured(): boolean {
  return configured();
}

export async function startVoidIdLogin(): Promise<void> {
  if (!configured()) throw new Error('VOIDID_NOT_CONFIGURED');
  const discovery = await fetchDiscovery();
  const verifier = randomUrlSafe(48);
  const state = randomUrlSafe(32);
  sessionStorage.setItem(STATE_KEY, state);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const url = new URL(discovery.authorization_endpoint!);
  url.searchParams.set('client_id', import.meta.env.VITE_VOIDID_CLIENT_ID);
  url.searchParams.set('redirect_uri', import.meta.env.VITE_VOIDID_REDIRECT_URI);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile email');
  url.searchParams.set('code_challenge', await challenge(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  window.location.assign(url.toString());
}

export function voidIdStorageKeys(): { stateKey: string; verifierKey: string } {
  return { stateKey: STATE_KEY, verifierKey: VERIFIER_KEY };
}
