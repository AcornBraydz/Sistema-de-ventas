// Prisma 7 moved the Migrate/CLI connection URL out of schema.prisma and
// into this config file; the PrismaClient constructor at runtime gets its
// own adapter instance separately (see src/lib/prisma.js).
const { databaseUrl } = require('./src/config/runtime');
const { defineConfig } = require('prisma/config');

module.exports = defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: databaseUrl,
  },
});
