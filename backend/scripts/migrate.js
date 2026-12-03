const { spawnSync } = require('node:child_process');
const { closeSync, mkdirSync, openSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { backendRoot, databasePath, databaseUrl } = require('../src/config/runtime');

if (!databasePath) {
  console.error('DATABASE_URL debe ser una ruta SQLite con prefijo file:.');
  process.exitCode = 1;
} else {
  try {
    mkdirSync(dirname(databasePath), { recursive: true });
    try {
      // Prisma's SQLite engine can fail to create a new file on Windows.
      // Exclusive creation prevents truncating an existing database.
      closeSync(openSync(databasePath, 'wx', 0o600));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }

    const result = spawnSync(process.execPath, [
      resolve(backendRoot, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy',
    ], {
      cwd: backendRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error('No se pudo preparar la base SQLite:', error.message);
    process.exitCode = 1;
  }
}
