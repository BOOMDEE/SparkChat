export interface D1Meta {
  changes?: number;
  last_row_id?: number;
  duration?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success?: boolean;
  meta?: D1Meta;
  error?: string;
}

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(columnName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(sql: string): D1Statement;
  batch<T = Record<string, unknown>>(statements: D1Statement[]): Promise<D1Result<T>[]>;
}

export interface R2ObjectBody {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpEtag: string;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2Bucket {
  put(key: string, value: ArrayBuffer | ArrayBufferView | Blob | string | ReadableStream<Uint8Array>, options?: { httpMetadata?: { contentType?: string; contentDisposition?: string; cacheControl?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
  VOIDID_CLIENT_ID?: string;
  VOIDID_CLIENT_SECRET?: string;
  VOIDID_REDIRECT_URI?: string;
}

export interface UserRow {
  id: string;
  username: string;
  nickname: string;
  password_hash: string;
  encryption_public_key: string | null;
  signing_public_key: string | null;
  sparkcall_username: string | null;
  avatar_media_id: string | null;
  last_seen: string;
  created_at: string;
}

export interface MediaRow {
  id: string;
  owner_id: string;
  purpose: 'attachment' | 'avatar';
  original_name: string;
  mime_type: string;
  size_bytes: number;
  object_key: string;
  status: 'ready' | 'deleting';
  upload_state: 'uploading' | 'ready';
  created_at: string;
}

export async function first<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T | null> {
  const statement = db.prepare(sql);
  return (values.length ? statement.bind(...values) : statement).first<T>();
}

export async function all<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  const statement = db.prepare(sql);
  const result = await (values.length ? statement.bind(...values) : statement).all<T>();
  return result.results || [];
}

export async function run(db: D1Database, sql: string, ...values: unknown[]): Promise<D1Result> {
  const statement = db.prepare(sql);
  return (values.length ? statement.bind(...values) : statement).run();
}

export function statement(db: D1Database, sql: string, ...values: unknown[]): D1Statement {
  const prepared = db.prepare(sql);
  return values.length ? prepared.bind(...values) : prepared;
}

export function isConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:constraint|unique|foreign key)/i.test(message);
}
