import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const sourcePath = resolve(process.argv[2] ?? 'wrangler.jsonc');
const outputPath = resolve(process.argv[3] ?? '.wrangler.generated.jsonc');
const databaseId = process.env.D1_DATABASE_ID?.trim();

if (!databaseId) {
  throw new Error('D1_DATABASE_ID is required to render the deployment configuration.');
}
if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(databaseId) || databaseId === '00000000-0000-0000-0000-000000000000') {
  throw new Error('D1_DATABASE_ID must be a real Cloudflare D1 UUID, not the local placeholder.');
}

const source = await readFile(sourcePath, 'utf8');
const withoutComments = source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');
const config = JSON.parse(withoutComments);
const databases = config.d1_databases;

if (!Array.isArray(databases) || databases.length !== 1 || !databases[0]?.binding) {
  throw new Error('wrangler.jsonc must define exactly one D1 binding; configure one explicit ID per binding before adding more.');
}

databases[0].database_id = databaseId;
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
