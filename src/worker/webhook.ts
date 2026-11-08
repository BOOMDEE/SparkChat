export type SafeWebhookEvent = {
  eventId: string;
  type: string;
  occurredAt: string;
  conversationId: string;
  messageId?: string;
  actorUserId: string;
  replyToMessageId?: string | null;
  reaction?: string;
  senderName?: string | null;
  clickUrl?: string;
  notification?: { title: string; body: string; actionLabel: string; actionUrl: string };
  notificationEnglish?: { title: string; body: string; actionLabel: string; actionUrl: string };
};

const forbiddenSuffixes = ['.localhost', '.local', '.internal', '.lan', '.home', '.home.arpa', '.corp', '.test', '.invalid', '.example', '.onion', '.arpa'];
const metadataHosts = new Set(['metadata', 'metadata.google.internal', 'metadata.azure.internal', 'instance-data.ec2.internal']);

function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d+$/.test(part))) return null;
  const octets = parts.map(Number);
  if (octets.some((octet) => octet < 0 || octet > 255)) return null;
  return octets;
}

function isBlockedIpv4(host: string): boolean {
  const ip = parseIpv4(host);
  if (!ip) return false;
  const [a, b, c] = ip;
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224;
}

function parseIpv6(host: string): number[] | null {
  if (!host.startsWith('[') || !host.endsWith(']')) return null;
  const address = host.slice(1, -1).toLowerCase();
  if (!address.includes(':') || address.includes('.')) return null;
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parseHalf = (half: string): number[] | null => {
    if (!half) return [];
    const groups = half.split(':');
    if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
    return groups.map((group) => Number.parseInt(group, 16));
  };
  const left = parseHalf(halves[0] ?? '');
  const right = parseHalf(halves[1] ?? '');
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const zeroCount = 8 - left.length - right.length;
  if (zeroCount < 1) return null;
  return [...left, ...Array<number>(zeroCount).fill(0), ...right];
}

function ipv4FromIpv6(groups: number[]): string {
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
}

function isBlockedIpv6(host: string): boolean {
  const groups = parseIpv6(host);
  if (!groups) return true;
  const [a, b, c, d, e, f] = groups;
  const first96AreZero = [a, b, c, d, e, f].every((group) => group === 0);
  const mappedIpv4 = [a, b, c, d, e].every((group) => group === 0) && f === 0xffff;
  return first96AreZero ||
    (a === 0xfc00 || a === 0xfd00 || (a & 0xfe00) === 0xfc00) ||
    (a & 0xffc0) === 0xfe80 ||
    (a & 0xff00) === 0xff00 ||
    (a === 0x2001 && b === 0x0db8) ||
    (a === 0x2001 && b === 0x0000) ||
    a === 0x2002 ||
    (a === 0x0064 && b === 0xff9b && [c, d, e, f].every((group) => group === 0)) ||
    (mappedIpv4 && isBlockedIpv4(ipv4FromIpv6(groups)));
}

function isAllowedPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || metadataHosts.has(host)) return false;
  if (host.startsWith('[')) return !isBlockedIpv6(host);
  if (/^[0-9.]+$/.test(host)) return !isBlockedIpv4(host);
  if (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host)) return false;
  if (host === 'localhost' || forbiddenSuffixes.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) return false;
  const labels = host.split('.');
  return labels.every((label) => label.length <= 63 && label.length > 0 && !label.startsWith('-') && !label.endsWith('-'));
}

export function safeWebhookUrl(value: string): string | null {
  if (value.length < 1 || value.length > 2048 || value !== value.trim()) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
  if (url.port && url.port !== '443') return null;
  if (!isAllowedPublicHost(url.hostname)) return null;
  return url.href;
}

export async function postWebhook(url: string, event: SafeWebhookEvent): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'SparkChat-Webhook/1.0', 'x-sparkchat-event': event.type },
    body: JSON.stringify(event),
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  try {
    if (!response.ok) throw new Error('Webhook endpoint returned a non-success status');
  } finally {
    await response.body?.cancel();
  }
}

export function dispatchWebhook(executionContext: ExecutionContext | undefined, url: string, event: SafeWebhookEvent): void {
  if (!executionContext) return;
  const delivery = postWebhook(url, event).catch(() => {
    // Webhook failures never change the chat operation result and never log URI or event data.
  });
  executionContext.waitUntil(delivery);
}
