# Conectar sucursales al nodo central

## Elige las conexiones de tu tienda

| Si necesitas | Configura |
| --- | --- |
| Efectivo, registro SPEI, existencias, caja y tickets locales | Completa el asistente y carga el catálogo. Este flujo no pide claves de API. |
| Tarjeta con Point | Vincula la terminal y el token de Mercado Pago. En modo central, configura también el webhook y su firma. |
| Emitir CFDI | Configura la organización emisora en Facturapi, guarda la clave de pruebas o de producción y habilita CFDI. Los códigos SAT y los impuestos corresponden a los productos reales del comercio. |
| Sucursales sincronizadas | Configura Supabase en el nodo central y un secreto de sincronización en los equipos autorizados. |

En una instalación sin Docker, el backend lee `backend/.env`. En Docker Compose, usa el `.env` de la raíz. En Railway, agrega las variables directamente al servicio backend. Conserva las claves en el servidor.

## 1. Supabase

1. Crea un proyecto Supabase. Ejecuta `supabase/schema.sql` y luego `supabase/seed.sql` desde SQL Editor.
2. Copia el Project URL y la clave de servidor `service_role` para el backend central. El esquema limita el acceso por navegador a través de la API del servidor.
3. Conserva un código único por instalación de caja. El seed registra `CENTRO` y `PLAZA`.

## 2. Railway

1. Crea dos servicios desde el repositorio. En el backend selecciona `/backend` como Root Directory y en el frontend selecciona `/frontend`. Cada servicio usa su Dockerfile.
2. En el backend fija `PORT=4000`, `APP_MODE=cloud_central`, `DATABASE_URL=file:/app/data/pos.db`, `COOKIE_SECURE=true` y un `JWT_SECRET` estable. Monta un volumen en `/app/data`. Supabase persiste las ventas replicadas y las confirmaciones de Point. SQLite persiste los usuarios y la configuración del nodo central.
3. En el backend configura `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y un `SYNC_API_SECRET` aleatorio de al menos 32 caracteres. Usa el mismo secreto en las cajas autorizadas.
4. En el frontend configura `BACKEND_URL` con el origen privado del backend y el puerto 4000. Next.js incorpora ese origen durante el build. Publica solo el frontend y copia su dirección HTTPS a `FRONTEND_ORIGIN` y `PUBLIC_PORTAL_URL` del backend.
5. En ambos servicios configura `/api/health` como healthcheck. `railway.json` documenta este ajuste para servicios existentes con Config as Code. Para un servicio nuevo usa el panel o Infrastructure as Code. [Healthchecks](https://docs.railway.com/deployments/healthchecks) · [Config as Code](https://docs.railway.com/config-as-code).
6. Completa el alta inicial del administrador y la tienda en el frontend con el acceso restringido a tu equipo. Abre el acceso público al terminar el asistente. Configura la tienda en MXN. Habilita CFDI en Configuración → Facturapi y agrega `FACTURAPI_API_KEY` al backend. Empieza con una clave de prueba. [Facturapi](https://docs.facturapi.io/api-es/).

Para consultar ventas por sucursal, activa el rol hub del nodo central en Configuración → Sincronización y registra los mismos códigos de sucursal en el panel. Configura `TZ=America/Mexico_City` en Railway para agrupar ventas por día local.

## 3. Mercado Pago

1. En Tus integraciones copia el Access Token de la aplicación Point a `MERCADOPAGO_ACCESS_TOKEN`. Pégalo en los backends que inician cobros y en el central, que verifica las notificaciones.
2. Asocia la terminal a la caja de Mercado Pago. Para imprimir tickets personalizados desde la terminal, solicita la habilitación a Mercado Pago. Si la función no está habilitada, usa el ticket PDF o la impresora del navegador. [Impresión en Mercado Pago Point](https://www.mercadopago.com.mx/developers/es/docs/mp-point/configure-printings). Obtén su ID y cambia su modo a `PDV` desde el panel o mediante `PATCH /terminals/v1/setup` en la API de terminales. Reinicia la Point y selecciona el dispositivo en Configuración → Pagos de la tienda. [Configuración de Point con Orders](https://www.mercadopago.com.mx/developers/es/docs/mp-point/resources/migrate-payment-intent-to-orders?scope=prod).
3. En Webhooks de la aplicación registra el origen público de Railway seguido de `/api/mercadopago/webhook`. Selecciona Orders y copia la firma secreta a `MERCADOPAGO_WEBHOOK_SECRET` en el backend central. Envía una notificación de prueba y verifica los logs de Railway. [Detalles de la aplicación](https://www.mercadopago.com.mx/developers/es/docs/mp-point/resources/application-details).

## 4. Caja local

1. Copia `.env.example` a `.env` y define `BRANCH_CODE`, `CLOUD_SYNC_URL`, `SYNC_API_SECRET` y `PUBLIC_PORTAL_URL`. La URL central debe usar HTTPS.
2. Ejecuta `docker compose --profile https up -d --build`. Con Caddy, instala su CA en cada dispositivo donde uses la cámara. Si usas Cloudflare Tunnel, la cámara depende del acceso al túnel.
3. Completa el asistente de configuración local. Puedes cargar el catálogo de demostración con `node prisma/seed.js` en el contenedor del backend. Define costos, precios e inventario real antes de operar.
4. Registra un cobro de prueba, abre el folio desde la URL central y comprueba que el monto coincide. Desconecta Internet, registra una venta en efectivo y vuelve a conectar. El indicador debe mostrar la cola y permitir reintentar. Prueba Point, USB y el flujo de descarga de Facturapi con sus respectivos entornos de prueba.

La sincronización cubre ventas, partidas y confirmaciones de cobro de Point. Para usar el mismo catálogo en las dos cajas, administra `public.catalog_products` en Supabase y activa `CLOUD_SYNC_CATALOG=true` en cada caja. El catálogo central actualiza nombre, precio, código, unidad e impuestos por SKU. Los costos de demostración son cero y el stock se administra en cada caja. Si el código de barras pertenece a otro SKU, el worker registra el conflicto y conserva ambos registros locales. Los tamaños son SKU separados en el modelo actual. Los usuarios, los cortes y los pedidos se gestionan localmente.
