import { describe, expect, it } from 'vitest';
import configText from '../wrangler.jsonc?raw';
import { verifyD1DatabaseList } from '../scripts/verify-d1-database.mjs';

type WranglerConfig = {
  keep_vars?: boolean;
  workers_dev?: boolean;
  routes?: unknown;
  route?: unknown;
  d1_databases?: Array<{ binding: string; database_id?: string }>;
};

function parseJsonc(source: string): WranglerConfig {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  return JSON.parse(withoutComments) as WranglerConfig;
}

describe('production deployment configuration', () => {
  it('keeps dashboard variables and both existing delivery surfaces', () => {
    const config = parseJsonc(configText);

    expect(config.keep_vars).toBe(true);
    expect(config.workers_dev).toBe(true);
    expect(config.routes).toBeUndefined();
    expect(config.route).toBeUndefined();
  });

  it('keeps the production D1 ID out of the committed config', () => {
    const config = parseJsonc(configText);

    expect(config.d1_databases).toEqual([
      expect.objectContaining({ binding: 'DB' }),
    ]);
    expect(config.d1_databases?.[0]?.database_id).toBe('00000000-0000-0000-0000-000000000001');
  });

  it('accepts exactly the named D1 database with the expected ID', () => {
    expect(() => verifyD1DatabaseList([
      { name: 'other', uuid: '11111111-1111-1111-1111-111111111111' },
      { name: 'sparkchat', uuid: '22222222-2222-2222-2222-222222222222' },
    ], '22222222-2222-2222-2222-222222222222')).not.toThrow();
  });

  it('rejects a missing, duplicate, or mismatched sparkchat database', () => {
    expect(() => verifyD1DatabaseList([], '22222222-2222-2222-2222-222222222222')).toThrow();
    expect(() => verifyD1DatabaseList([
      { name: 'sparkchat', uuid: '22222222-2222-2222-2222-222222222222' },
      { name: 'sparkchat', uuid: '33333333-3333-3333-3333-333333333333' },
    ], '22222222-2222-2222-2222-222222222222')).toThrow();
    expect(() => verifyD1DatabaseList([
      { name: 'sparkchat', uuid: '33333333-3333-3333-3333-333333333333' },
    ], '22222222-2222-2222-2222-222222222222')).toThrow();
  });
});
