const { existsSync } = require('node:fs');
const { resolve, sep } = require('node:path');

const backendRoot = resolve(__dirname, '../..');
const envPath = resolve(backendRoot, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

// The Prisma CLI and the SQLite adapter resolve relative file URLs
// differently. Resolve them once, relative to the backend directory.
const configuredUrl = process.env.DATABASE_URL || 'file:./data/pos.db';
const databasePath = configuredUrl.startsWith('file:')
  ? resolve(backendRoot, configuredUrl.slice('file:'.length)).split(sep).join('/')
  : null;
const databaseUrl = databasePath ? `file:${databasePath}` : configuredUrl;

module.exports = { backendRoot, databasePath, databaseUrl };
