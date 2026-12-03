<p align="center">
  <img src="docs/assets/comercio-esencial-pos.png" alt="Logo de Comercio Esencial POS, una tienda de esquina con toldo verde y blanco" width="144">
</p>

# Comercio Esencial POS

Punto de venta e inventario para pequeños comercios, desde tiendas de abarrotes y papelerías hasta panaderías y negocios especializados. Permite cobrar y consultar existencias sin Internet. El catálogo es configurable y el sistema puede operar en un solo equipo o sincronizar ventas de varias sucursales con un nodo central.

[Métodos de pago](#métodos-de-pago) · [Instalación local](#instalación-local) · [Docker](#docker-en-linux) · [Sucursal y nube](#sucursal-y-nube) · [Documentación](#documentación)

## Funciones

- Ventas en MXN, descuentos, devoluciones, tickets y reportes.
- Catálogo e inventario por SKU, lector de códigos de barras y escaneo por cámara. La cámara requiere HTTPS al entrar desde otro dispositivo de la red.
- Apertura de caja, entradas y salidas de efectivo, corte ciego por denominaciones y resumen para compartir por WhatsApp.
- Portal de autofacturación CFDI 4.0 en `/facturar`, con timbrado mediante Facturapi.
- Sincronización opcional de ventas y catálogo, API para tiendas externas y servidor MCP.

## Métodos de pago

La configuración de cobro con terminal que se describe en esta guía usa únicamente **Mercado Pago Point Smart 2**. En caja puedes elegir entre tres métodos de pago:

| Método | Cómo se registra |
| --- | --- |
| **Efectivo** | Ingresa el monto recibido. El POS calcula el cambio y registra la venta directamente en caja. |
| **Transferencia SPEI** | Registra el pago y su referencia bancaria. Verifica el abono en tu banco antes de entregar la compra. |
| **Tarjeta** | Envía el cobro a la terminal Mercado Pago Point Smart 2 vinculada. También puedes registrar manualmente un pago ya realizado. |

El efectivo y las transferencias se registran en el POS sin pasar por Mercado Pago.

## Instalación local

Necesitas Git y Node.js 24. Clona este repositorio y abre dos terminales en la carpeta recién creada.

```sh
git clone https://github.com/AcornBraydz/Sistema-de-ventas.git
cd Sistema-de-ventas
```

**Terminal 1 · Backend (puerto 4000)**

```sh
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

**Terminal 2 · Frontend (puerto 1994)**

```sh
cd frontend
npm ci
npm run dev
```

Abre [http://localhost:1994](http://localhost:1994) y completa el asistente para crear el administrador y registrar la tienda. SQLite guarda los datos en `backend/data/pos.db`. El backend usa el puerto 4000 y el navegador accede a su API a través del frontend.

El catálogo de demostración es opcional. Para cargarlo, ejecuta `node prisma/seed.js` desde `backend` después de aplicar las migraciones. Ajusta los precios, costos y existencias antes de operar.

Si actualizas el código y Configuración muestra un error 500, ejecuta de nuevo `npx prisma generate` y `npx prisma migrate deploy` desde `backend` antes de reiniciar el servidor.

## Docker en Linux

En un equipo con Docker y Compose, clona el repositorio y ejecuta desde su raíz:

```sh
cp .env.example .env
docker compose build
docker compose up -d --pull never
```

Abre [http://localhost:1994](http://localhost:1994). El volumen `data` guarda SQLite. Para HTTPS en tu red, consulta el perfil `https` y la configuración de [Caddy](Caddyfile).

Para incorporar cambios de este repositorio, vuelve a compilar las imágenes locales. El actualizador incluido usa el registro del proyecto original.

## Sucursal y nube

| Componente | Función |
| --- | --- |
| `store_local` | Caja con SQLite, operaciones sin conexión y envío de ventas cuando vuelve Internet |
| `cloud_central` | API central para consolidar ventas, recibir confirmaciones de Point y servir el portal de autofacturación |
| Supabase | Almacena ventas replicadas, partidas y confirmaciones de pago. Puede distribuir precios y catálogo por SKU |
| SQLite central | Guarda los usuarios y la configuración del nodo central |

La [guía de conexiones](SETUP_CONEXIONES.md) describe Railway, Supabase, Point y Facturapi. Usa [`.env.example`](.env.example) como referencia. Las credenciales se configuran en el servidor. El código fuente se distribuye sin las bases operativas de las tiendas.

## Copias de seguridad

Respalda la carpeta `backend/data` con el backend detenido, o usa la operación de respaldo de SQLite mientras está activo. En Docker respalda el volumen `data`. La carpeta de datos incluye la base, las imágenes de productos y archivos de configuración locales. Guarda los respaldos en un lugar privado.

## Documentación

- [Guía de conexiones y despliegue](SETUP_CONEXIONES.md)
- [API externa y permisos de las claves](docs/API.md)
- [Conectar una tienda en línea](docs/CUSTOM_STORE.md)
- [Guía para agentes y MCP](prompts/AI_INTEGRATION_PROMPT.md)

## Verificación

| Carpeta | Comandos |
| --- | --- |
| `backend` | `npx prisma generate` y `node --test` |
| `frontend` | `npm run build` |

## Origen y licencia

Comercio Esencial POS deriva de [NodeDR POS](https://github.com/Raktim94/nodedr-pos), creado por Raktim Ranjit y sus colaboradores. El código se distribuye bajo la [GNU AGPL v3](LICENSE).
