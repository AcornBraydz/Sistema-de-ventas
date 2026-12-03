<p align="center">
  <img src="docs/assets/comercio-esencial-pos.png" alt="Logo de Comercio Esencial POS, una tienda de esquina con toldo verde y blanco" width="144">
</p>

# Comercio Esencial POS

Punto de venta e inventario para pequeños comercios, desde tiendas de abarrotes y papelerías hasta panaderías y negocios especializados. Permite cobrar y consultar existencias sin Internet. El catálogo es configurable y el sistema puede operar en un solo equipo o sincronizar ventas de varias sucursales con un nodo central.

[Qué puedes hacer](#qué-puedes-hacer) · [Requisitos de la PC](#requisitos-de-la-pc) · [Hardware de caja](#hardware-de-caja) · [Métodos de pago](#métodos-de-pago) · [Tickets y facturas](#tickets-y-facturas-cfdi-40) · [Instalación](#instalación-local) · [Infraestructura](#infraestructura)

## Qué puedes hacer

| Área | Operaciones habituales |
| --- | --- |
| **Ventas** | Busca productos por nombre, SKU o código de barras. Aplica descuentos, cobra en MXN, consulta ventas anteriores y registra devoluciones. |
| **Inventario** | Da de alta productos con precio, costo y existencias. Consulta alertas de stock bajo, registra mercancía y genera etiquetas con código de barras. |
| **Compras** | Registra proveedores, prepara órdenes de compra y recibe mercancía para actualizar las existencias. |
| **Caja** | Abre un turno con fondo inicial, registra entradas y retiros de efectivo, realiza el corte ciego y comparte el resumen por WhatsApp. |
| **Clientes y equipo** | Mantén un directorio de clientes y administra las cuentas del personal y sus permisos. |
| **Tickets y facturas** | Imprime o descarga tickets en PDF. Con Facturapi configurado, tus clientes pueden emitir su CFDI 4.0 y descargar el PDF y el XML. |
| **Reportes** | Consulta ventas, márgenes y comparativas por periodo. Descarga los resúmenes fiscales disponibles en CSV para revisión contable. |
| **Pedidos y sucursales** | Gestiona pedidos en línea, conecta una tienda mediante la API y publica las ventas de cada sucursal a un nodo central cuando haya conexión. |

## Requisitos de la PC

Para una sola caja, puedes empezar con **una computadora y un navegador**. La computadora ejecuta el servidor y conserva la base SQLite. También puede servir el sistema a un celular, una tablet u otra computadora de la misma red.

Las cifras siguientes son una **referencia para dimensionar el equipo**, sin un mínimo de rendimiento certificado. El espacio necesario aumenta con las fotos de productos y los respaldos.

| Componente | Punto de partida para una caja | Para compilar con Docker o hacer varias tareas |
| --- | --- | --- |
| Procesador | Intel Core i3 de 8.ª generación (por ejemplo, i3-8100) o AMD Ryzen 3 serie 3000 (por ejemplo, 3200G), o equivalente superior | Intel Core i5 de 12.ª generación (por ejemplo, i5-12400) o AMD Ryzen 5 serie 5000 (por ejemplo, 5600G), o equivalente superior |
| Memoria | 8 GB de RAM | 16 GB de RAM recomendados |
| Almacenamiento | **SSD obligatorio**, con 10 GB libres para código, dependencias y datos iniciales | **SSD obligatorio**, con 20 GB libres o más para imágenes de contenedor, compilaciones y datos |
| Sistema y software | Windows 11 o Linux de 64 bits compatible con Node.js 24, Git y un navegador actualizado | Docker Engine y Compose en Linux para la instalación descrita abajo |
| Red | Wi-Fi o Ethernet si hay otros dispositivos de caja | Ethernet en el equipo servidor para una conexión local más estable |

Si eliges Docker Desktop en Windows con WSL 2, Docker exige al menos 8 GB de RAM y virtualización habilitada. Para la instalación local con Node.js puedes prescindir de Docker. [Requisitos de Docker Desktop para Windows](https://docs.docker.com/desktop/setup/install/windows-install/#system-requirements)

**Internet.** Lo necesitas para descargar dependencias, cobrar con Point, timbrar facturas y sincronizar con la nube. Las ventas en efectivo, la consulta del inventario local y el corte de caja pueden funcionar con el servidor local aunque se interrumpa Internet. Si usas una tablet como caja, debe seguir conectada por red a ese servidor.

## Hardware de caja

| Equipo | Cuándo usarlo | Qué revisar |
| --- | --- | --- |
| **PC, laptop o mini PC** | Aloja el sistema y la base de datos. También puede funcionar como caja. | Usa teclado y ratón o una pantalla táctil. Deja disponibles los puertos que necesiten tus accesorios. |
| **Celular o tablet con cámara** | Abre el POS desde el navegador y usa la cámara trasera para escanear productos. | Conéctalo a la misma red que el servidor. Para escanear desde otro dispositivo, abre el POS por HTTPS con un certificado que el navegador acepte y concede acceso a la cámara. |
| **Lector de códigos de barras Shawty S0122 o equivalente** | Útil para escanear muchos productos seguidos desde la caja. | El S0122 es un ejemplo. Comprueba en tu unidad que funcione en modo teclado HID por USB o Bluetooth y que envíe **Enter** o **Tab** al terminar. La prueba en un editor de texto se describe abajo. [Guía de lectores HID](docs/SCANNER.md) |
| **Mercado Pago Point Smart 2** | Cobra con tarjeta desde el POS y consulta el resultado del cobro. | Requiere conexión a Internet, cuenta de Mercado Pago, modo PDV y vincular el ID de la terminal en el sistema. [Configurar la terminal Point](https://www.mercadopago.com.mx/developers/es/docs/mp-point/configure-terminal) |
| **Impresora térmica de tickets** | Imprime comprobantes de 58 u 80 mm. | Puedes imprimir desde el navegador con una impresora instalada en el sistema operativo. Para envío directo por USB, usa una impresora compatible con ESC/POS conectada al equipo donde corre el backend y prueba la detección antes de operar. |
| **Cajón de efectivo** | Abre el cajón desde el sistema al configurar el pulso de caja. | Conéctalo al puerto de cajón de una impresora térmica compatible y verifica el cableado y voltaje indicados por el fabricante. |
| **Pantalla para el cliente** | Muestra el detalle y el total de la compra. | Abre el enlace de pantalla de cliente en un segundo monitor, una tablet u otro dispositivo de la red. |

### Prueba rápida del lector

1. Configura el lector según su manual en **USB HID Keyboard** o **Bluetooth HID**.
2. Escanea un producto en un editor de texto. Debe aparecer el código completo y el cursor debe saltar de línea o avanzar con Tab.
3. Guarda ese mismo código en **Inventario**, abre **Punto de venta** y vuelve a escanear. Comprueba que el producto se agregue al carrito.
4. Si todavía no tienes lector, busca el producto por nombre o escribe su código en el campo de búsqueda.

### Usar un celular o tablet como caja

1. Conecta el dispositivo al Wi-Fi del negocio y deja el servidor del POS encendido.
2. Abre `http://IP-DE-LA-PC:1994` para acceder desde la red local. Para usar la cámara, configura HTTPS con [Caddy](Caddyfile) o el túnel definido en [Docker Compose](docker-compose.yml).
3. En **Punto de venta → Escanear con cámara**, autoriza el acceso y apunta al código del producto. Si vas a dar acceso remoto a un cliente, usa la dirección pública configurada para la tienda.

## Métodos de pago

La configuración de cobro con terminal que se describe en esta guía usa únicamente **Mercado Pago Point Smart 2**. En caja puedes elegir entre tres métodos de pago:

| Método | Cómo se registra |
| --- | --- |
| **Efectivo** | Ingresa el monto recibido. El POS calcula el cambio y registra la venta directamente en caja. |
| **Transferencia SPEI** | Registra el pago y su referencia bancaria. Verifica el abono en tu banco antes de entregar la compra. |
| **Tarjeta** | Envía el cobro a la terminal Mercado Pago Point Smart 2 vinculada. También puedes registrar manualmente un pago ya realizado. |

El efectivo y las transferencias se registran en el POS sin pasar por Mercado Pago.

## Tickets y facturas CFDI 4.0

El **ticket de venta** se puede imprimir o descargar en PDF al terminar el cobro. Sirve como comprobante de la operación y contiene el folio que el cliente puede usar para solicitar su factura fiscal.

Para que el comercio genere **facturas electrónicas CFDI 4.0**, configura la organización emisora y la clave de Facturapi en el servidor, habilita la autofacturación y define la URL pública del portal si lo usarán clientes fuera de la red local. El timbrado se realiza a través de Facturapi y necesita Internet. [Configurar Facturapi en el POS](SETUP_CONEXIONES.md#2-railway) · [Referencia de Facturapi](https://docs.facturapi.io/api-es/)

1. Entrega al cliente el ticket con su folio de facturación o comparte el enlace del portal.
2. El cliente abre **`/facturar`**, ingresa el folio y el importe exacto de la compra.
3. Captura su RFC, nombre o razón social, código postal fiscal, régimen fiscal y uso del CFDI. Puede añadir un correo electrónico.
4. Al emitirse la factura, el portal permite descargar el **PDF** y el **XML** del CFDI.

### Ejemplo de una venta en la tienda

Escanea los artículos o búscalos por nombre. Revisa el total, elige el método de pago y registra el cobro. Entrega el ticket impreso, su PDF o el enlace para solicitar factura. Al terminar el turno, cuenta el efectivo, cierra la caja y revisa el reporte del periodo.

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
npm start
```

**Terminal 2 · Frontend (puerto 1994)**

```sh
cd frontend
npm ci
npm run build
npm start
```

Abre [http://localhost:1994](http://localhost:1994) y completa el asistente para crear el administrador y registrar la tienda. El backend prepara y migra `backend/data/pos.db` antes de aceptar ventas. Para configurar variables locales, copia `backend/.env.example` a `backend/.env` y vuelve a iniciar el backend. Si vas a modificar el código, usa `npm run dev` en cada terminal. El backend usa el puerto 4000 y el navegador accede a su API a través del frontend.

El catálogo de demostración es opcional. Para cargarlo, ejecuta `node prisma/seed.js` desde `backend` después de aplicar las migraciones. Ajusta los precios, costos y existencias antes de operar.

Al actualizar, vuelve a instalar las dependencias, ejecuta `npx prisma generate` en el backend y vuelve a compilar el frontend. El siguiente `npm start` del backend aplica las migraciones pendientes.

## Docker en Linux

En un equipo con Docker y Compose, clona el repositorio y ejecuta desde su raíz:

```sh
cp .env.example .env
docker compose build
docker compose up -d --pull never
```

Abre [http://localhost:1994](http://localhost:1994). El volumen `data` guarda SQLite. Para HTTPS en tu red, consulta el perfil `https` y la configuración de [Caddy](Caddyfile).

Para incorporar cambios de este repositorio, vuelve a compilar las imágenes locales. El actualizador queda deshabilitado en la instalación por defecto.

## Infraestructura

**Railway aloja la aplicación. Supabase es la base principal del consolidado en la nube. SQLite permite que cada sucursal venda aunque se caiga Internet.**

```mermaid
flowchart LR
    Caja["Caja de sucursal"] --> Local["SQLite local"]
    Local -->|"Ventas pendientes por HTTPS"| Web["Railway · Frontend público HTTPS"]
    Cliente["Cliente / administrador"] --> Web
    MercadoPago["Mercado Pago · Webhook"] --> Web
    Web -->|"Red privada"| Api["Railway · Backend central"]
    Api --> Supabase["Supabase · PostgreSQL central"]
    Api --> Volumen["Volumen Railway · SQLite central"]
    Api --> Facturapi["Facturapi · CFDI"]
```

| Componente | Qué ejecuta o guarda |
| --- | --- |
| **Railway · frontend** | Sirve el panel, la interfaz del POS y el portal `/facturar`. Publica HTTPS y reenvía `/api/*` y `/mcp` al backend por la red privada. |
| **Railway · backend** | Ejecuta Express en modo `cloud_central`. Recibe las ventas de las cajas, valida webhooks de Mercado Pago y solicita el timbrado a Facturapi. |
| **Supabase · PostgreSQL** | Guarda las ventas y partidas replicadas, las confirmaciones de Point y los CFDI de ventas replicadas. El catálogo central opcional distribuye productos y precios por SKU. |
| **SQLite local por sucursal** | Guarda las operaciones de caja, clientes, usuarios, inventario, turnos y ventas de la sucursal. La caja puede seguir cobrando y reintenta enviar ventas al recuperar Internet. |
| **SQLite central en el volumen de Railway** | Guarda usuarios, configuración y datos operativos del nodo central. Los usuarios, turnos, existencias y pedidos de las cajas se administran en la instalación correspondiente. |
| **Mercado Pago y Facturapi** | Point Smart 2 procesa tarjeta. Facturapi emite CFDI. Las claves permanecen en el backend. |

### Desplegar en Railway

1. Conecta este repositorio a un proyecto vacío de Railway y prepara el esquema de Supabase.
2. Configura la URL y la clave privada de Supabase, el secreto de sincronización y el código de alta inicial como variables de Railway.
3. Aplica [`.railway/railway.ts`](.railway/railway.ts) para crear los dos servicios y el volumen. Publica solo el frontend y completa el alta con el código de instalación.
4. Configura las claves de Mercado Pago y Facturapi si usas esos servicios. Conecta cada caja al dominio HTTPS de la central y verifica una venta de prueba.

Consulta la [guía de despliegue en Railway](SETUP_CONEXIONES.md#2-railway) para los comandos, las variables y la verificación. Respalda Supabase y los volúmenes SQLite según el tipo de datos que conserva cada uno.

## Primera puesta en servicio

1. Crea el administrador y registra la tienda desde el asistente inicial. Carga tu catálogo, existencias y precios, y comprueba los impuestos y claves SAT con el responsable fiscal de la tienda.
2. Abre una caja y registra una venta de prueba en efectivo. Comprueba las existencias, el ticket PDF y el corte. El POS local funciona sin claves externas para este flujo.
3. Si usarás tarjeta, guarda el token de Mercado Pago en **Configuración → Pagos**, vincula una Point Smart 2 en modo PDV y comprueba el cobro y su confirmación en tu cuenta de pruebas. Registra el webhook y su secreto en el nodo central cuando uses sincronización entre sucursales.
4. Si ofrecerás CFDI, vincula Facturapi y habilita **Configuración → Facturación**. Prueba en el entorno de pruebas la emisión y la descarga de PDF y XML. Para clientes fuera de tu red, comprueba también que la URL pública de autofacturación abre desde otro dispositivo.
5. Si usas accesorios, escanea una etiqueta real e imprime un ticket en cada equipo de caja. Si sincronizas sucursales, confirma que una venta registrada durante un corte de Internet llegue a la central al volver la conexión.

[Campos y claves por integración](SETUP_CONEXIONES.md)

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
