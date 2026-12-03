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
2. Copia el Project URL y una clave secreta `sb_secret_…` de **Settings → API Keys**. También se admite la clave `service_role` heredada. El esquema limita el acceso de los navegadores y el backend conserva la clave. [Claves de Supabase](https://supabase.com/docs/guides/getting-started/api-keys)
3. Conserva un código único por instalación de caja. El seed registra `CENTRO` y `PLAZA`.

## 2. Railway

La [configuración de infraestructura](.railway/railway.ts) crea dos servicios desde la rama `main`: `frontend` con Next.js y `backend` con Express. Configura sus Dockerfiles, la red privada, el volumen del backend y la comprobación `/api/health`. Usa un proyecto nuevo de Railway para este despliegue.

### 2.1 Preparar el proyecto

1. Conecta tu cuenta de GitHub a Railway y autoriza el repositorio `AcornBraydz/Sistema-de-ventas`. Crea un proyecto vacío y vincula el clon a ese proyecto con la CLI usando `railway login` y `railway link`.
2. Aplica el esquema de [Supabase](#1-supabase) antes de desplegar. El backend verifica la conexión y la tabla de sucursales en su healthcheck.
3. Crea estas variables **compartidas** en el entorno de Railway. El archivo de infraestructura las referencia únicamente desde el backend.

| Variable | Valor |
| --- | --- |
| `SUPABASE_URL` | Project URL HTTPS de tu proyecto Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave secreta `sb_secret_…` o `service_role` heredada |
| `SYNC_API_SECRET` | Secreto aleatorio de al menos 32 caracteres que comparten la central y las cajas autorizadas |
| `POS_SETUP_TOKEN` | Otro secreto aleatorio de al menos 32 caracteres para crear la primera cuenta administradora |

Para crear los dos secretos, ejecuta este comando dos veces y copia cada resultado en su variable correspondiente.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 2.2 Aplicar la infraestructura

Desde la raíz del clon y con el proyecto vacío seleccionado:

```sh
railway config plan
railway config apply
```

Confirma en el plan que se crearán los servicios `frontend` y `backend`, y el volumen `pos-central-data` en `/app/data`. El backend corre con una réplica y aplica sus migraciones al iniciar, con el volumen montado. Su archivo `/app/data/pos.db` guarda cuentas, configuración y datos operativos de ese nodo. El volumen también conserva la clave de sesiones y cifrado autogenerada. [Infraestructura como código en Railway](https://docs.railway.com/infrastructure-as-code/reference) · [Volúmenes en Railway](https://docs.railway.com/volumes)

### 2.3 Publicar el frontend y abrir el POS

1. Genera un dominio en **frontend → Settings → Networking** con puerto objetivo **3000**. La API queda privada en `http://backend.railway.internal:4000`. Las solicitudes del navegador y los webhooks entran por el dominio HTTPS del frontend. [Red privada de Railway](https://docs.railway.com/networking/private-networking/how-it-works)
2. Usa el origen público HTTPS, sin la ruta `/facturar`, como valor de `FRONTEND_ORIGIN`, `PUBLIC_BASE_URL` y `PUBLIC_PORTAL_URL` en las variables del **backend**. En el **frontend**, puedes usar el mismo origen como `NEXT_PUBLIC_SITE_URL` para la URL canónica. Deja que Railway vuelva a desplegar los servicios.
3. Abre el dominio y registra al administrador con el **Código de instalación**, que es el valor de `POS_SETUP_TOKEN`. Después configura la tienda en MXN y guarda sus datos. El modo central habilita el panel **Sucursales** al crear la tienda.
4. En **Sucursales**, registra los códigos que usan tus cajas. Usa los códigos `CENTRO` y `PLAZA` si cargaste el seed y quieres conservar esas sucursales de ejemplo.
5. Abre `/api/health` en el dominio público y comprueba que responde `status: ok`. Después prueba una venta local y confirma que aparece en el consolidado. [Comprobaciones de salud de Railway](https://docs.railway.com/deployments/healthchecks)

Si prefieres configurar desde el panel, crea ambos servicios desde este repositorio, selecciona **/backend** y **/frontend** como directorios raíz y replica los valores de [.railway/railway.ts](.railway/railway.ts). Conserva una réplica y el volumen `/app/data` en el backend. Para servicios nuevos usa esta configuración o la del panel. [Desplegar un monorepo en Railway](https://docs.railway.com/deployments/monorepo)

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
