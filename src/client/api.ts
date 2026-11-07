export class ApiFailure extends Error {
  constructor(public code: string, public status: number) { super(code); }
}

type ApiOptions = { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal };

export async function api<T>(url: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method || 'GET';
  const headers = new Headers();
  if (method !== 'GET' && method !== 'HEAD') headers.set('X-SparkChat-Request', '1');
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(options.body); }
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body, credentials: 'same-origin', signal: options.signal });
  } catch {
    throw new ApiFailure('NETWORK_ERROR', 0);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiFailure(typeof data.error === 'string' ? data.error : 'UNKNOWN_ERROR', response.status);
  return data as T;
}
