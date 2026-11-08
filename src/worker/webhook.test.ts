import { describe, expect, it, vi } from 'vitest';
import { dispatchWebhook, postWebhook, safeWebhookUrl } from './webhook.js';

describe('Webhook destination validation', () => {
  it('accepts user-selected public HTTPS endpoints without an operator allowlist', () => {
    expect(safeWebhookUrl('https://hooks.example.net/sparkchat/events?token=secret')).toBe('https://hooks.example.net/sparkchat/events?token=secret');
    expect(safeWebhookUrl('https://events.example.org/hook')).toBe('https://events.example.org/hook');
    expect(safeWebhookUrl('https://8.8.8.8/hooks/sparkchat')).toBe('https://8.8.8.8/hooks/sparkchat');
    expect(safeWebhookUrl('https://[2606:4700:4700::1111]/hook')).toBe('https://[2606:4700:4700::1111]/hook');
  });

  it('rejects non-HTTPS, credentials, fragments and non-default ports', () => {
    for (const uri of [
      'http://hooks.example.net/hook',
      'https://user:pass@hooks.example.net/hook',
      'https://hooks.example.net/hook#fragment',
      'https://hooks.example.net:8443/hook',
    ]) expect(safeWebhookUrl(uri)).toBeNull();
  });

  it('rejects local, private, reserved and metadata IPs and hostnames', () => {
    for (const uri of [
      'https://127.0.0.1/hook',
      'https://2130706433/hook',
      'https://192.168.1.2/hook',
      'https://10.0.0.8/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fe80::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://localhost/hook',
      'https://service.local/hook',
      'https://metadata/hook',
      'https://metadata.internal/hook',
      'https://instance-data.ec2.internal/hook',
      'https://service.test/hook',
    ]) expect(safeWebhookUrl(uri)).toBeNull();
  });

  it('rejects malformed or overlong URI strings', () => {
    expect(safeWebhookUrl('https://')).toBeNull();
    expect(safeWebhookUrl(`https://hooks.example.net/${'x'.repeat(2048)}`)).toBeNull();
    expect(safeWebhookUrl(' https://hooks.example.net/hook')).toBeNull();
  });

  it('treats empty 200 and 204 responses as success and non-2xx as failure without reading the response body', async () => {
    for (const status of [200, 204]) {
      const cancel = vi.fn(async () => undefined);
      const json = vi.fn();
      vi.stubGlobal('fetch', async () => ({ ok: status >= 200 && status < 300, status, body: { cancel }, json }) as unknown as Response);
      await expect(postWebhook('https://hooks.example.net/hook', {
        eventId: 'event-1', type: 'message.created', occurredAt: '2026-11-07T00:00:00.000Z',
        conversationId: 'conversation-id', actorUserId: 'user-id',
      })).resolves.toBeUndefined();
      expect(cancel).toHaveBeenCalledOnce();
      expect(json).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    }
    vi.stubGlobal('fetch', async () => new Response('ignored failure body', { status: 503 }));
    await expect(postWebhook('https://hooks.example.net/hook', {
      eventId: 'event-2', type: 'message.created', occurredAt: '2026-11-07T00:00:00.000Z',
      conversationId: 'conversation-id', actorUserId: 'user-id',
    })).rejects.toThrow('non-success status');
    vi.unstubAllGlobals();
  });

  it('sends a metadata-only payload and never follows redirects', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/private' } });
    });
    const pending: Promise<unknown>[] = [];
    const context = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;
    dispatchWebhook(context, 'https://hooks.example.net/hook', {
      eventId: 'event-1', type: 'message.created', occurredAt: '2026-11-07T00:00:00.000Z',
      conversationId: 'conversation-id', messageId: 'message-id', actorUserId: 'user-id',
    });
    await Promise.all(pending);
    vi.unstubAllGlobals();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.init.redirect).toBe('manual');
    const payload = JSON.parse(String(requests[0]?.init.body));
    expect(payload).toMatchObject({ type: 'message.created', conversationId: 'conversation-id', messageId: 'message-id' });
    expect(payload).not.toHaveProperty('body');
    expect(payload).not.toHaveProperty('encryptedPayload');
    expect(payload).not.toHaveProperty('key');
  });
});
