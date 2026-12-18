type AvailabilityResponse = { available?: unknown };

export async function checkVoidIdAvailability(fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher('/api/auth/voidid/availability', {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) return false;
    const result = await response.json() as AvailabilityResponse;
    return result.available === true;
  } catch {
    return false;
  }
}

export async function startVoidIdLogin(): Promise<void> {
  window.location.assign('/api/auth/voidid/start');
}
