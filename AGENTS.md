# AGENTS.md — NodeDR POS

La rama principal es `master`. Consulta [CONTRIBUTING.md](CONTRIBUTING.md). Omite los trailers Co-Authored-By.

## Arquitectura

- Next.js usa salida standalone y reescribe `/api/*` y `/mcp` al backend Express. El navegador usa el mismo origen.
- `store_local` registra operaciones en SQLite y puede imprimir por USB. Caddy y Cloudflare Tunnel proporcionan alternativas HTTPS.
- `cloud_central` recibe ventas con un secreto de sincronización y usa el esquema Supabase para las ventas recibidas y las confirmaciones de Point. La configuración de la aplicación central sigue en SQLite. Consulta [SETUP_CONEXIONES.md](SETUP_CONEXIONES.md).
- `backend/src/workers/cloudSync.js` intenta sincronizar cada 20 segundos, confirma solo los lotes aceptados consulta pagos para órdenes pendientes y replica catálogo por SKU cuando se habilita. El hub histórico sigue en `backend/src/lib/sync.js`.

## API externa y MCP

Lee [AI_INTEGRATION_PROMPT.md](prompts/AI_INTEGRATION_PROMPT.md), [API.md](docs/API.md) y [CUSTOM_STORE.md](docs/CUSTOM_STORE.md). La API REST vive en `/api/external` y MCP HTTP en `/mcp` con claves `nk_live_…` limitadas por ámbito. Los productos necesitan SKU. Usa las claves exclusivamente desde servidor. Los webhooks externos están firmados por HMAC. Solicita al usuario la URL y la clave de su instancia cuando se necesiten. El repositorio carece de OpenAPI y SDK.

## Verificación

- `backend/` — `npx prisma generate`, `node --test`
- `frontend/` — `npm run build`
