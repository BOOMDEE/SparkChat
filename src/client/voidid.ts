export function isVoidIdConfigured(): boolean {
  return Boolean(import.meta.env.VITE_VOIDID_ENABLED !== 'false');
}

export async function startVoidIdLogin(): Promise<void> {
  window.location.assign('/api/auth/voidid/start');
}
