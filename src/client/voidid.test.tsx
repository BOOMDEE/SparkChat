import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthScreen } from './components/AuthScreen.js';
import { checkVoidIdAvailability } from './voidid.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VoidID runtime availability gate', () => {
  it('fails closed when the endpoint is unavailable, malformed, or reports false', async () => {
    expect(await checkVoidIdAvailability(async () => new Response(JSON.stringify({ available: true }), { status: 503 }))).toBe(false);
    expect(await checkVoidIdAvailability(async () => new Response('not-json', { status: 200 }))).toBe(false);
    expect(await checkVoidIdAvailability(async () => new Response(JSON.stringify({ available: false }), { status: 200 }))).toBe(false);
    expect(await checkVoidIdAvailability(async () => { throw new Error('network unavailable'); })).toBe(false);
  });

  it('accepts only an explicit available=true response without caching it', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ available: true }), { status: 200 }));
    expect(await checkVoidIdAvailability(request)).toBe(true);
    expect(request).toHaveBeenCalledWith('/api/auth/voidid/availability', expect.objectContaining({
      cache: 'no-store',
      credentials: 'same-origin',
    }));
  });

  it('hides VoidID when unavailable and keeps SparkChat ID/password login visible', () => {
    const props = {
      locale: 'en-US' as const,
      onLocale: () => {},
      onSubmit: async () => {},
      busy: false,
      error: '',
      voidIdBusy: false,
      onVoidId: async () => {},
    };
    const hidden = renderToStaticMarkup(createElement(AuthScreen, { ...props, voidIdAvailable: false }));
    expect(hidden).not.toContain('voidid-button');
    expect(hidden).toContain('autoComplete="username"');
    expect(hidden).toContain('autoComplete="current-password"');

    const available = renderToStaticMarkup(createElement(AuthScreen, { ...props, voidIdAvailable: true }));
    expect(available).toContain('voidid-button');
  });
});
