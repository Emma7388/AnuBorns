# Guía de arquitectura

Actualizado el 19 de diciembre de 2026.

AnuBorns es una aplicación Astro 7 desplegada en Vercel. Supabase provee autenticación, base de datos y almacenamiento; Mercado Pago procesa cobros de productos por medio de OAuth por vendedor.

## Estado de evolución

La etapa 1 de implementación funcional se cerró en código el 11 de octubre de 2026 con el commit `e7b9f66`. El proyecto se encuentra actualmente en la etapa 2: base de datos, panel administrativo, seguridad operativa y validación de producción. La subetapa 2A está desplegada y su migración fue aplicada y auditada; la subetapa 2B fue validada visualmente en producción el 15 de octubre. La primera entrega de 2C también fue desplegada y contrastada ese día: su vista global read-only revisó cuatro órdenes y quedó en cero registros a revisar después de retirar un falso positivo de stock agotado. La Etapa 2D fue desplegada y su primer contraste confirmó dos vendedores conectados, la excepción `1157622469`, una identidad coincidente, tokens vigentes y ausencia de intentos locales pendientes. La Etapa 2E fue desplegada y validada el 15 de octubre: el rechazo visual ocultó controles y datos administrativos, conservó el 403 y el evento deduplicado de mejor esfuerzo quedó visible en Trazabilidad. El hotfix de la RPC atómica fue aplicado y auditado el 12 de octubre y una compra posterior quedó aprobada, persistida y sin alertas locales. La etapa 3 de madurez comercial permanece aplazada hasta estabilizar producción.

El 16 de octubre se realizó una estabilización local transversal sin despliegue: se centralizaron formato de datos y acceso tolerante a storage, se consolidaron reglas CSS administrativas, se reforzó la navegación del panel contra módulos ligados a DOM obsoleto y se añadieron defensas HTTP globales. La suite completa aprobó 146 pruebas y el build Astro/Vercel finalizó correctamente.

La siguiente mejora reemplazó el rate limit por una RPC atómica compartida entre instancias. El backend persiste sólo claves HMAC/SHA-256, reintenta después de una indisponibilidad y usa memoria únicamente como modo degradado. La migración incremental v2 corrigió una colisión entre una variable PL/pgSQL y `CURRENT_TIME`, reafirmó permisos server-only y agregó una prueba funcional. El 17 de octubre el panel de producción confirmó la fuente distribuida con 34 chequeos correctos, sin advertencias ni errores.

## Stack acordado

- HTML, CSS, JavaScript y Astro.
- Sin framework de cliente: no React, Vue, Svelte ni librerías UI salvo decisión explícita del usuario.
- Mantener CSS propio y scripts del navegador en `src/scripts/` siguiendo los patrones existentes.
- Todo código nuevo o modificado debe quedar comentado: documentar cada bloque, función y decisión necesaria para comprender su propósito, validaciones y efectos; mantener los comentarios actualizados junto con el código.
- Backend en rutas API de Astro sobre Vercel; Supabase Auth, PostgreSQL, Storage y Realtime para identidad y datos; Mercado Pago SDK y Checkout Pro para pagos.
- Node.js `26.x` y pnpm como entorno del proyecto. No sustituir el stack ni incorporar un framework o librería UI sin una decisión explícita del usuario.

## Backend

- Supabase Auth administra registro y sesión. Los datos privados de perfil viven en `public.profiles`; sólo nombre y apellido se sincronizan a `user_metadata` para identificación visual en Auth. El teléfono de contacto no se asigna a `auth.users.phone`, porque la aplicación autentica por email.
- Supabase Database guarda categorías, productos, carritos, órdenes, ventas y despachos.
- Supabase Storage almacena imágenes de productos y avatares. Ambos circuitos aceptan JPG/JPEG, PNG y WebP, validan que el navegador pueda decodificar el contenido y fuerzan rutas propietarias. Productos limita 20 MB y ya fue auditado remotamente. El hardening de `avatar` también fue aplicado y auditado: límite de 5 MB, cuatro políticas `authenticated`, 12 objetos históricos compatibles y cero anomalías de extensión, profundidad o políticas.
- Las rutas de `src/pages/api/` autentican al usuario y usan el cliente admin sólo en el servidor.
- `src/lib/serverRateLimit.js` protege las APIs mediante `consume_api_rate_limit(...)`, una RPC atómica de Supabase. La tabla no guarda identificadores en claro y sólo `service_role` puede leerla o consumir la función. Un fallback local de 30 segundos mantiene disponibilidad durante una caída, pero el panel administrativo lo expone como estado degradado.
- `src/lib/serverAuth.js` consulta `public.admin_user_controls` después de validar el Bearer token y rechaza cuentas suspendidas antes de ejecutar la operación solicitada. La ausencia temporal de la tabla se tolera sólo para permitir el despliegue gradual; los botones administrativos permanecen bloqueados hasta aplicar la migración.
- `src/lib/adminAuth.js`, `src/lib/adminAccess.js` y `src/lib/adminAudit.js` separan autenticación, reglas de rol/suspensión y escritura auditada. Los permisos pueden venir de `admin_users` o Vercel, pero sólo los roles persistidos en base son removibles desde el panel. Un usuario autenticado sin rol conserva la respuesta 403; cada instancia intenta generar como máximo un evento `admin_permission_denied` por ruta cada cinco minutos, y un fallo de auditoría nunca habilita el acceso. `src/lib/adminPageAccess.js` unifica la respuesta visual de las cinco vistas administrativas y retira sus controles y datos vacíos cuando la sesión no existe o el rol es insuficiente.
- `security.csp` en `astro.config.mjs` hace que el render SSR entregue una política por encabezado HTTP. Astro 7 calcula hashes SHA-256 y separa estilos de elementos y atributos: `unsafe-inline` se concede únicamente a `style-src-attr`. Cloudflare queda limitado a script, frame y conexión para el modal explícito de Turnstile; Supabase conserva sus orígenes de conexión.
- El checkout permite un vendedor por orden y la preferencia se crea con su conexión Mercado Pago.
- La preferencia recibe una vigencia explícita igual al TTL local de la reserva. La migración `supabase-abandoned-checkouts-cron.sql`, aplicada y auditada el 12 de octubre, programa una cancelación horaria de órdenes vencidas sin `payment_id`; el cambio de estado libera stock mediante los triggers existentes y conserva el historial. Si el comprador quita del carrito un producto de un checkout pendiente y sin pago, `/api/checkout-pending-cancel` cancela de inmediato la orden correspondiente, conserva su traza y libera su reserva.
- `src/pages/api/my-sales-list.js` usa la RPC `get_seller_sales_page(...)` si existe en Supabase para paginar ventas desde Postgres, con fallback al camino anterior.
- El webhook firmado y la sincronización de retorno actualizan el pago de forma idempotente, incluyendo reembolsos y cancelaciones informados por Mercado Pago.

## Capas principales

### Layouts y componentes

- `src/components/AdvertisingSection.astro`: panel reutilizable de Nuestras firmas en Compra; sólo muestra publicidades aprobadas y vigentes, con imagen propia y enlace limpio al catálogo cuando el anunciante posee stock activo. Las firmas se consultan por páginas y se muestran de a una; `src/scripts/advertising-carousel.js` avanza cada tres segundos, permite pausar y respeta movimiento reducido.
- `src/lib/publicSellerCatalog.js`: consulta los productos públicos del vendedor con su categoría y conserva un respaldo si la relación no está disponible.
- Posventa en preparación: `docs/POSVENTA_CAMBIOS_REEMBOLSOS.md` describe solicitudes, reservas, reembolsos y mediación; requiere migración y pruebas coordinadas antes de usarlo.
- `src/layouts/BaseLayout.astro`: documento HTML y metadatos base.
- `src/layouts/MainLayout.astro`: header, footer, estilos globales y navegación de regreso segura.
- `src/components/Header.astro`: sesión, carrito, avatar y cierre de sesión.
- `src/components/AdminNavigation.astro`: navegación única de las cinco superficies administrativas; lateral y fija en escritorio, horizontal en tablet y compacta en móvil. Marca la sección actual, fuerza recarga segura y desaparece ante acceso restringido.
- `src/components/Footer.astro`: pie de página y navegación móvil.
- `src/components/ActionSwitch.astro`: acceso a productos en los flujos de compra y venta; genera dinámicamente las variantes visuales de las categorías.
- `public/theme-init.js` aplica el tema guardado de forma síncrona antes del primer pintado; `src/scripts/theme.js` gestiona el selector persistente `light`/`dark`.
- `src/components/DeferredListControls.astro`: controles de carga diferida y fechas; evita búsquedas sin fechas y permite ocultar encabezados repetidos.
- `src/components/ConfirmationModal.astro`: estructura común de confirmación en carrito, checkout y ventas, conservando los identificadores de eventos.
- `src/components/AccountNavigation.astro`: menú compartido de Mi perfil, Mis compras, Mis ventas y Publicidad. Marca la sección activa y fuerza recarga completa entre superficies privadas.
- `src/pages/mis-datos.astro`: superficie visible **Mi perfil**. Conserva la ruta estable para autenticación y retornos, y utiliza la navegación de cuenta compartida.
- `ab-transaction-list` en `global.css`: presentación compartida de compras y ventas, independiente de las tarjetas compactas del catálogo.
- Las cards de producto comparten `ab-provider-product-card__image`; en mobile el catálogo general mantiene un alto uniforme de 190px con `object-fit: contain`. `featured-products.css` usa 162px en destacados para conservar su escala reducida y oculta las flechas del carrusel en pantallas chicas.

### Datos y lógica

- `src/data/categories.js`: catálogo canónico de categorías.
- `src/lib/productTitle.js`: normalización de presentación y persistencia para títulos de productos escritos íntegramente en minúscula.
- `docs/supabase-product-catalog-reset.sql`: reinicio manual de datos comerciales y carga del catálogo vigente. El usuario confirmó el 10 de octubre de 2026 que este procedimiento ya se había ejecutado, aunque no quedó registrada la fecha exacta de ejecución. Elimina productos, carritos, órdenes, ítems, despachos, lecturas de estado y auditoría comercial; preserva Auth, perfiles, administradores y conexiones OAuth de Mercado Pago. Por eso la base actual no conserva trazabilidad local de pagos anteriores al reinicio.
- `src/lib/supabaseClient.js`: cliente Supabase de navegador con validación de variables públicas.
- `src/lib/turnstile.js` y `src/components/TurnstileModal.astro`: verificación anti-bot bajo demanda. El iframe se crea sólo cuando se intenta registro, ingreso o recuperación; su callback cierra el modal y entrega `captchaToken` a Supabase Auth.
- `src/lib/supabaseServer.js`: cliente admin de servidor.
- `src/lib/cart.js`: carrito de usuario y sincronización al iniciar sesión; deduplica altas, conserva una fila por producto, suma cantidades reales y limita cada cantidad al stock. La migración nueva consolida además un único carrito por usuario.
- `src/pages/api/products.js` y `src/pages/api/products/[id].js`: altas, edición y borrado de publicaciones con autenticación, autorización por propietario y validación server-side.
- `src/lib/mercadopagoIdentity.js`: compara nombre/apellido, email y DNI normalizados contra `/users/me`; mantiene la excepción explícita para MP User ID `1157622469`.
- `src/lib/mercadopagoTokenCrypto.js`: cifrado autenticado AES-256-GCM de access/refresh tokens OAuth. Permite leer filas legadas durante la migración, pero todo alta o refresh nuevo se persiste cifrado.
- `src/lib/publicationPayments.js`, `src/lib/publicationTiming.js`, `/api/publication-checkout` y `/api/publication-payment-sync`: cobro directo a plataforma, contador, renovación sólo en los últimos 7 días, idempotencia y extensión por 30 días después del vencimiento vigente.
- `src/lib/advertisementPayments.js`, `/api/advertisement-checkout` y `/api/advertisement-payment-sync`: circuito independiente de Nuestras firmas. Cobra $5.000 a la cuenta de plataforma, conserva comprobantes propios y nunca publica automáticamente: el pago acreditado exige imagen y aprobación administrativa antes de activar 30 días de visibilidad.
- **Publicidad: migración instalada; integración completa pendiente.** La reserva y aplicación atómicas y la tabla de intentos están instaladas en el Supabase compartido. Se auditaron permisos de servidor y la publicidad aprobada conservó su comprobante. Las pruebas SQL aisladas y las pruebas simuladas locales pasaron; aún falta verificar el flujo integrado y desplegar el código compatible. Evitar cobros de publicidad durante la transición.
- **Código compatible pendiente de despliegue:** `docs/supabase-advertisement-payment-atomic.sql` fue aplicado y auditado. Las rutas locales usan esas RPC; la versión anterior puede crear pagos sin asociar el ciclo. Mantener pausada la operatoria de publicidad hasta terminar las pruebas y coordinar el despliegue.
- La implementación atómica incorpora `advertisement_payment_attempts` para conservar los distintos intentos de un ciclo. El ensayo secuencial con rollback cubrió rechazo seguido de aprobación y eventos tardíos; se probaron también la concurrencia de reservas y la revisión frente a un reembolso con datos ficticios. Estas pruebas no sustituyen el flujo completo con Mercado Pago.
- `docs/supabase-advertisement-payment-atomic-test.sql` contiene pruebas secuenciales de ejemplo con `ROLLBACK`, diseñadas para un entorno aislado una vez instalada la migración. No cubren concurrencia real ni sustituyen una prueba de Mercado Pago.
- `docs/supabase-advertisement-payment-dry-run.sql` ensaya la migración y los casos secuenciales en una sola transacción que termina con `ROLLBACK`. Puede bloquear temporalmente las tablas; ejecutarlo íntegro durante una ventana de pruebas y, si devuelve un error, verificar que la sesión haya revertido la transacción. No demuestra concurrencia ni instala la migración.
- La prueba de concurrencia usa `docs/supabase-advertisement-concurrency-setup.sql` y los archivos `concurrency-session-a`, `concurrency-session-b` y `concurrency-audit`: crea un esquema persistente aislado con tablas y usuario ficticios y copia el cuerpo de la reserva. Debe retirarse el esquema de prueba tras revisar resultados. No usa publicidad real, no llama a Mercado Pago y no verifica toda la integración productiva ni sus claves foráneas.
- Si el SQL Editor impide ejecutar las dos sesiones, `docs/supabase-advertisement-concurrency-rpc-setup.sql` instala dos RPC temporales sin argumentos y exclusivas de `service_role` para el mismo esquema ficticio. `scripts/advertisement-concurrency-check.mjs` puede lanzar ambas solicitudes en paralelo usando variables locales, sin imprimirlas. Las RPC y el esquema de ensayo deben retirarse después; no garantizan el comportamiento completo de Mercado Pago.
- `/publicidad` se mantiene oculta hasta resolver la sesión del navegador y, si no existe, reemplaza la ruta por `/login?returnTo=%2Fpublicidad`. El redireccionamiento mejora la experiencia, pero no es el control de seguridad: las APIs validan el Bearer token, el propietario de cada registro y el checkout recién consulta la configuración de Mercado Pago después de autenticar.
- `docs/supabase-advertisements.sql`: migración idempotente de publicidades, comprobantes, RLS server-only y bucket público limitado a JPG/PNG/WebP de hasta 2 MB. Debe ejecutarse manualmente después del despliegue compatible.
- `docs/supabase-advertisement-image-path-fix.sql`: corrección incremental de la política de subida para la ruta `usuario/publicidad/archivo`. Debe ejecutarse manualmente en el proyecto de Supabase afectado; no modifica imágenes ni pagos existentes.
- `docs/supabase-public-catalog-security.sql`: reemplaza la lectura pública completa de `products` por `catalog_products`, una vista con los datos estrictamente necesarios para vender. Teléfono, email y dirección de retiro no son parte del catálogo ni pueden obtenerse con la clave anónima.
- `docs/supabase-product-stock-publications.sql`: stock 1–100, reservas atómicas por cantidad, reposición, contratos de publicación, snapshots de vendedor, RLS y carrito único.
- `docs/supabase-admin-control.sql`: tabla server-only de suspensiones, endurecimiento de permisos de `admin_users`, trigger de actualización, RPC serializadas para coordinar roles/suspensiones y no eliminar concurrentemente al último admin, más la auditoría final de la Etapa 2A.
- `docs/supabase-profiles-search-path-hardening.sql`: endurecimiento idempotente de `set_profiles_updated_at()` con `search_path` vacío. Fue aplicado y auditado remotamente el 15 de octubre de 2026 sin modificar perfiles.
- `docs/supabase-checkout-ordinality-hotfix.sql`: reemplazo idempotente de `create_checkout_order_atomic(...)` que corrige la combinación de `jsonb_to_recordset` y `WITH ORDINALITY`, restaura permisos server-only y devuelve una auditoría sin escribir datos comerciales.
- `docs/supabase-abandoned-checkouts-cron.sql`: función server-only y tarea `pg_cron` horaria para regularizar checkouts vencidos sin borrar órdenes; aplicada y auditada con `jobid=1`, cero vencidas restantes y permisos exclusivos de `service_role`.
- `docs/supabase-distributed-rate-limit.sql`: tabla RLS, RPC atómica server-only y limpieza diaria de claves opacas del rate limit. Fue ejecutada y auditada remotamente el 16 de octubre de 2026.
- `docs/supabase-distributed-rate-limit-v2.sql`: migración incremental correctiva de la RPC, con nombres `p_`/`v_`, permisos reafirmados, prueba funcional como `service_role` y limpieza del bucket de prueba. Aplicada y validada en producción el 17 de octubre de 2026.
- `src/lib/adminUserOverview.js` y `/api/admin/users/[userId]/overview`: agregación read-only de publicaciones, pagos mensuales, compras, ventas, cumplimiento, actividad e identidad Mercado Pago para la Etapa 2B. La API se consulta sólo al seleccionar o actualizar una ficha y nunca devuelve tokens OAuth.
- `src/lib/adminOperations.js`, `/api/admin/operations` y `/admin/operaciones`: clasificación global read-only de órdenes, pagos incompletos, movimientos auditados, entregas demoradas y publicaciones inconsistentes para la Etapa 2C.
- `src/lib/adminMercadoPago.js`, `/api/admin/mercadopago` y `/admin/mercadopago`: control central read-only de vendedores, OAuth, identidad e intentos pendientes para la Etapa 2D. La carga inicial no consulta Mercado Pago; la verificación en vivo requiere una acción manual y nunca devuelve tokens.
- `src/lib/userProfile.js`: perfil privado del usuario con caché corta e invalidación al editar para evitar lecturas repetidas de `profiles` en navegación Astro.
- `src/lib/browserStorage.js`: acceso compartido y tolerante a `localStorage`/`sessionStorage`, con fallbacks para SSR, modo privado, cuotas agotadas y JSON inválido.
- `src/lib/displayFormat.js`: escape HTML, referencias cortas y formateadores `Intl` cacheados para evitar implementaciones duplicadas en el panel.
- `src/lib/sessionToken.js`: validación liviana de tokens de sesión antes de lanzar consultas privadas de fondo.
- `src/lib/checkoutServer.js`: validación de productos, vendedor, entrega y total antes de cobrar.
- `src/lib/checkoutPendingOrders.js`: TTL compartido, vencimiento explícito de la preferencia y limpieza por actividad como respaldo del cron.
- `src/lib/atomicOrders.js`: invoca la RPC transaccional que vuelve a validar snapshots del servidor y crea la orden con sus ítems bajo una reserva única por producto.
- `src/lib/marketplaceFee.js`: calcula la comisión sobre la base recibida; checkout le pasa únicamente el subtotal de publicaciones permanentes. Prioriza importe fijo cuando es positivo y, en caso contrario, aplica el porcentaje con redondeo al peso entero.
- `src/lib/productLocation.js`: normaliza Campana, Zárate, Lima y la cobertura conjunta de las tres ciudades.
- `src/lib/shippingPreference.js`: interpreta retiro o envío como modalidades excluyentes. El retiro es el valor seguro por defecto y una publicación con envío requiere esa modalidad.
- `src/lib/sellerShipping.js`: conserva la lectura correcta de envíos nuevos con costo cero y de importes históricos ya registrados.
- `src/lib/paymentStatus.js`: normaliza estados de Mercado Pago, define qué estados bloquean producto, cuáles son visibles en ventas y cuáles permiten despacho; además conserva por separado la comisión de AnuBorns y el costo real de procesamiento informado por Mercado Pago para mostrarlo sólo al vendedor.
- `src/lib/paymentMovement.js`: registra cambios reales de estado de pago en `audit_logs`.
- `src/lib/serverRequest.js`: lectura JSON server-side con límite de bytes y errores controlados.
- `src/lib/saleDispatches.js` y `src/lib/fulfillmentStatus.js`: estados de venta, retiro y entrega.
- `src/lib/purchaseDetail.js`: HTML de detalle de compra compartido por historial y confirmación; escape de contenido, vendedor, referencia y presentación de cancelaciones/reembolsos.
- `src/lib/purchaseDetailStyles.js`: estilo imprimible compartido por detalles de compra y venta.
- El detalle de venta se construye con los datos cargados por la API autenticada de ventas; no abre la publicación pública del producto vendido.
- `src/pages/api/purchase-fulfillment.js` acepta lectura por `POST` con `orderIds` en JSON para evitar URLs largas; el `GET` queda como compatibilidad liviana.
- `docs/supabase-performance-indexes.sql` y `docs/supabase-seller-sales-rpc.sql` documentan la primera tanda de optimización de consultas Supabase.

### Verificación

`node --test` valida la suite completa; la ejecución final del 24 de octubre de 2026 aprobó 179 pruebas sin fallos, auditoría de producción sin vulnerabilidades conocidas, control de secretos limpio y build Astro/Vercel correcto. Producción quedó desplegada desde `V0.8`/`7c03326`. Las regresiones cubren CAPTCHA, PKCE, Storage de avatar, cifrado OAuth, persistencia segura de tokens, sinks HTML, formateadores, encabezados, navegación administrativa y rate limit distribuido. La compra posterior al hotfix cerró su validación de ejecución; el reembolso con Mercado Pago continúa pendiente.

La preparación local de `0.9.0` del 19 de diciembre aprobó 192 pruebas,
verificó sintaxis en 128 módulos JavaScript no administrativos y no encontró
secretos versionados. El build y el despliegue no se ejecutaron en esta etapa:
permanecen bajo control del usuario.

### Flujos visibles

1. `comprar` muestra categorías y catálogo de productos.
2. El usuario puede conservar productos de varios vendedores en el carrito, pero completa un checkout independiente por vendedor. Las modalidades incompatibles se separan antes de pagar.
3. Mercado Pago confirma el pago y la orden pasa al historial de compras y ventas; si luego informa reembolso o cancelación, la orden conserva historial pero pausa despacho/entrega según estado.
4. `mis-ventas` permite administrar productos publicados y despachos.
5. El perfil público de vendedor se genera desde productos y perfiles reales de Supabase.

## Convención visual

Las cards comerciales usan una sola capa visual: los paneles y cards principales
no acumulan bordes verdes, sino que se separan por superficie y profundidad. Las
variables `--card-depth-*` y `--card-subtle-*` centralizan las sombras aplicadas
en catálogo, compras, ventas, perfil y carrito. Los bordes internos se reservan
para separar datos relacionados, encabezados o campos de formulario.

En modo oscuro, las tarjetas comerciales y administrativas usan el mismo negro del fondo y sombras del mismo tono mediante `--dark-card-surface`, `--dark-card-shadow` y `--dark-card-hover-shadow`. Las reglas conservan los indicadores de estado y foco.

### Responsabilidad de estilos y scripts (base V0.9)

La interfaz no administrativa se organiza por responsabilidad, no por la página
que se modificó por última vez. Esto evita que un ajuste visual de una card,
botón o formulario se replique de forma accidental en otra superficie.

- `src/styles/global.css` contiene tokens, reset, tipografía, paneles, cards de
  producto, acciones comerciales y sus reglas responsive compartidas.
- `src/styles/featured-products.css` es dueño exclusivamente de Destacados y
  Nuestras firmas.
- `src/styles/commerce-flow.css` contiene carrito, checkout, confirmaciones y
  avisos de compra.
- `src/styles/account-flow.css` contiene navegación y controles propios de Mi
  perfil, Mis compras, Mis ventas y Publicidad. No redefine los botones base de
  cards: esos viven en la capa global.
- Los bloques `<style>` de páginas y componentes quedan reservados para una
  geometría que sólo existe en ese markup (por ejemplo, el hero, el detalle de
  producto o el modal de Turnstile). No deben usarse para cambiar el patrón
  general de cards ni botones.
- Los scripts de navegador se inicializan de forma idempotente: usan marcas
  `data-*-bound` por control y una sola suscripción global cuando deben sobrevivir
  a las transiciones de Astro. Las páginas no dependen de controles de otra ruta.

El panel administrativo conserva `admin.css` y sus scripts propios; queda fuera
de esta unificación visual para que los ajustes comerciales no afecten la
operación interna.

## Navegación

Las pantallas de detalle preservan la ruta de origen mediante el parámetro interno `from`. `MainLayout` valida que sea una ruta local antes de usarla. El carrito es un destino canónico: no conserva ese parámetro y normaliza enlaces históricos con `from` a `/carrito`. Las rutas antiguas de funciones retiradas redirigen a una pantalla vigente, sin mostrar contenido ni formularios obsoletos.

Las entradas y enlaces internos de `/admin` usan recarga completa de forma deliberada. Así cada superficie vuelve a enlazar sus referencias DOM y revalida sesión, suspensión y rol en el servidor, evitando conservar controles o datos de una visita administrativa anterior. La navegación pública mantiene las transiciones de Astro.

## Seguridad

- Las claves con privilegios se mantienen sólo en variables privadas de Vercel y en el servidor.
- Las claves públicas de Supabase se usan únicamente en el navegador con RLS activo.
- Las operaciones sensibles validan sesión y propietario en API antes de modificar datos.
- Las APIs que reciben JSON usan límite de cuerpo y errores controlados para evitar cargas excesivas.
- Las respuestas JSON comunes salen con `Cache-Control: no-store` y `X-Content-Type-Options: nosniff`.
- `vercel.json` aplica además `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` y una `Permissions-Policy` que deshabilita cámara, micrófono y geolocalización.
- El estado OAuth de Mercado Pago se firma con secreto privado y no tiene fallback fijo de desarrollo.
- El reemplazo distribuido del rate limit está activo en producción. El panel confirmó la fuente distribuida; `memory-fallback` queda reservado como modo degradado observable ante una indisponibilidad de Supabase.
- Las configuraciones y políticas de Supabase se documentan en los scripts de seguridad bajo `docs/`.
- El detalle operativo de pagos y reembolsos está en `docs/PAGOS_REEMBOLSOS_SEGURIDAD.md`.
