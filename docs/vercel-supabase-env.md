# Vercel + Supabase environment

Para que el bundle del navegador tenga Supabase disponible en produccion, configurar estas variables en Vercel para el proyecto:

```text
PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
PUBLIC_SUPABASE_ANON_KEY=<anon-public-key>
PUBLIC_TURNSTILE_SITE_KEY=<site-key-publica-de-cloudflare>
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
RATE_LIMIT_HASH_SECRET=<secreto-aleatorio-largo>
SUPABASE_PROJECT_REF=<project-ref>
SUPABASE_METRICS_SECRET_KEY=<secret-api-key-sb_secret>
```

Para que el panel interno pueda consultar visitas y paginas vistas desde Vercel Web Analytics, configurar:

```text
VERCEL_ANALYTICS_TOKEN=<token-privado-de-vercel>
VERCEL_ANALYTICS_PROJECT_ID=<project-id-de-vercel>
VERCEL_ANALYTICS_TEAM_ID=<team-id-si-el-proyecto-es-de-un-team>
```

`VERCEL_ANALYTICS_TOKEN` es privado y server-side. No usar prefijo `PUBLIC_`. `VERCEL_ANALYTICS_PROJECT_ID` puede omitirse solo si el runtime de Vercel expone `VERCEL_PROJECT_ID`, pero es mas claro cargarlo explicitamente. `VERCEL_ANALYTICS_TEAM_ID` es opcional; usarlo si el token consulta un proyecto dentro de un team.

Para administradores de respaldo definidos en el entorno:

```text
ADMIN_USER_IDS=<uuid-1,uuid-2>
ADMIN_EMAILS=<correo-1,correo-2>
```

Son variables privadas y opcionales. `ADMIN_USER_IDS` es preferible porque no cambia si se edita el correo. `ADMIN_EMAILS` sirve como respaldo operativo. Los roles cotidianos se administran de forma auditada en `public.admin_users`; una cuenta otorgada por Vercel no puede perder ese acceso desde el panel hasta retirar también la variable y redesplegar.

Para que el checkout pueda crear preferencias validas de Mercado Pago, configurar tambien:

```text
SITE_URL=https://<dominio-publico-de-produccion>
MERCADOPAGO_ACCESS_TOKEN=<access-token-plataforma>
MERCADOPAGO_WEBHOOK_SECRET=<webhook-secret>
MERCADOPAGO_CLIENT_ID=<client-id-app>
MERCADOPAGO_CLIENT_SECRET=<client-secret-app>
MERCADOPAGO_TOKEN_ENCRYPTION_KEY=<32-bytes-base64url-o-64-hex>
MERCADOPAGO_OAUTH_REDIRECT_URI=https://<dominio-publico-de-produccion>/api/mp-oauth
MERCADOPAGO_MARKETPLACE_ID=<marketplace-id-si-corresponde>
MERCADOPAGO_SEND_MARKETPLACE_FIELD=false
MERCADOPAGO_MARKETPLACE_FEE_AMOUNT=0
MERCADOPAGO_MARKETPLACE_FEE_PERCENT=1.5
MERCADOPAGO_DIAGNOSTIC_MODE=false
MERCADOPAGO_DIAGNOSTIC_ALLOWED_SELLER_USER_IDS=
MERCADOPAGO_DIAGNOSTIC_ALLOWED_MP_USER_IDS=
CHECKOUT_PENDING_ORDER_TTL_MINUTES=1440
```

`SITE_URL` debe ser HTTPS y apuntar al dominio publico real. No dejarlo vacio: el checkout lo usa para `back_urls` y `notification_url`.

`PUBLIC_TURNSTILE_SITE_KEY` es pública y se incrusta durante el build. La secret key correspondiente se configura directamente en Supabase Auth > protección CAPTCHA/Turnstile y nunca se guarda como `PUBLIC_*` ni se versiona. El widget se renderiza dentro de un modal sólo cuando el usuario intenta continuar.

`MERCADOPAGO_TOKEN_ENCRYPTION_KEY` es privada y debe marcarse como `Sensitive`. Si Preview y Production apuntan a la misma base deben compartir la misma clave; de lo contrario una instancia no podrá descifrar los tokens escritos por la otra. Después del primer despliegue, usar `Cifrar tokens OAuth` en `/admin/mercadopago` para migrar los registros legados.

La comision comercial objetivo es el 1,5% sobre las publicaciones permanentes. Las publicaciones mensuales pagan ARS 2.000 por 30 días y quedan fuera de la base porcentual al vender. `MERCADOPAGO_MARKETPLACE_FEE_AMOUNT` debe quedar en `0`: si contiene un numero positivo, el checkout aplica ese importe fijo y no utiliza `MERCADOPAGO_MARKETPLACE_FEE_PERCENT`. Después de actualizar estas variables en Vercel se necesita un redeploy. Una compra real del 10 de octubre de 2026 confirmó que el despliegue aplicó el porcentaje: ARS 500 produjeron ARS 8 para AnuBorns.

El cálculo vigente redondea al peso entero más cercano. Por eso ARS 7,50 se convierten en ARS 8. Mantener ese redondeo o admitir centavos es una decisión pendiente; no cambiarla sin volver a validar el desglose en Mercado Pago.

`CHECKOUT_PENDING_ORDER_TTL_MINUTES` es opcional y vale 1440 minutos por defecto. Ese plazo define la vigencia explícita de las preferencias nuevas de Mercado Pago y la limpieza por actividad. `docs/supabase-abandoned-checkouts-cron.sql` programa en Supabase la cancelación global con un intervalo fijo de 24 horas; si se modifica la variable de Vercel, también debe modificarse el intervalo de ese SQL para evitar reglas distintas. Una orden local `pending` sin `payment_id` no demuestra que exista un pago pendiente en Mercado Pago.

Despues de guardar las variables, hacer un redeploy. Las variables `PUBLIC_*` se incrustan durante `astro build`, asi que un despliegue anterior seguira fallando aunque las variables se agreguen despues.

La `SUPABASE_SERVICE_ROLE_KEY` es solo para APIs server-side en Vercel. No debe exponerse en codigo del navegador ni en variables con prefijo `PUBLIC_`.

`RATE_LIMIT_HASH_SECRET` es privada y recomendada para el contador distribuido. Debe ser aleatoria, larga y estable entre despliegues; nunca debe usar prefijo `PUBLIC_`. Si no está configurada, el backend usa `SUPABASE_SERVICE_ROLE_KEY` como material criptográfico de respaldo. La variable está configurada como `Sensitive` en producción y las migraciones `docs/supabase-distributed-rate-limit.sql` y `docs/supabase-distributed-rate-limit-v2.sql` ya fueron aplicadas. El 17 de octubre de 2026 `/admin` confirmó que el límite opera con la fuente distribuida; si cae al respaldo temporal en memoria, el mismo panel lo informa como advertencia.

`SUPABASE_PROJECT_REF` y `SUPABASE_METRICS_SECRET_KEY` habilitan la consulta manual read-only del servidor Supabase en `/admin`. La clave recomendada es una Secret API key de Supabase (`sb_secret_...`) guardada como Secret en Vercel. No usar prefijo `PUBLIC_` ni imprimir su valor.

`VERCEL_ANALYTICS_TOKEN`, `VERCEL_ANALYTICS_PROJECT_ID` y opcionalmente `VERCEL_ANALYTICS_TEAM_ID` habilitan el boton manual de Vercel Analytics en `/admin`. La app consulta visitas, page views, paginas, origenes, paises y dispositivos solo cuando un admin toca `Consultar`; no hay polling ni tarea en segundo plano.

`MERCADOPAGO_DIAGNOSTIC_MODE` debe quedar en `false` en operacion normal. Solo debe activarse para una prueba coordinada, con una cuenta de prueba o cuenta propia explicitamente incluida en `MERCADOPAGO_DIAGNOSTIC_ALLOWED_SELLER_USER_IDS` o `MERCADOPAGO_DIAGNOSTIC_ALLOWED_MP_USER_IDS`. Nunca usarlo para seleccionar automaticamente vendedores reales conectados.

Si Supabase SQL editor devuelve:

```text
ERROR: 42710: policy "<nombre>" for table "<tabla>" already exists
```

ejecutar los SQL actualizados de `docs/`, que borran la policy antes de crearla y son seguros para correr mas de una vez.
