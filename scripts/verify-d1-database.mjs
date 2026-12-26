import { readFile } from 'node:fs/promises';

export function verifyD1DatabaseList(payload, expectedId, expectedName = 'sparkchat') {
  if (!Array.isArray(payload)) {
    throw new Error('Cloudflare D1 list response must be an array.');
  }

  const matches = payload.filter((database) => database && database.name === expectedName);
  if (matches.length !== 1 || matches[0]?.uuid !== expectedId) {
    throw new Error(`Cloudflare D1 database identity check failed for ${expectedName}.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const expectedId = process.env.D1_DATABASE_ID?.trim();
  if (!expectedId) {
    throw new Error('D1_DATABASE_ID is required to verify the deployment database.');
  }

  const payload = JSON.parse(await readFile('/dev/stdin', 'utf8'));
  verifyD1DatabaseList(payload, expectedId);
}
