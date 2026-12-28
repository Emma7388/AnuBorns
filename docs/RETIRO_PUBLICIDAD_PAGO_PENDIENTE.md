# Retiro con pago pendiente (en preparación)

La aplicación bloquea nuevas reservas al iniciar el retiro y consulta Mercado Pago desde el servidor. Si la preferencia no está identificada, el pago está en proceso, la búsqueda es incompleta o el proveedor no confirma su cierre, se mantiene el retiro en verificación para reintentar. Las respuestas aprobadas se registran mediante la conciliación existente.

La migración `supabase-advertisement-retirement-coordination.sql` prepara el bloqueo y la finalización atómica en la base de datos. No ejecutarla en producción hasta validar el despliegue y realizar los ensayos correspondientes. Los permisos de las funciones están restringidos a `service_role`.

Las pruebas locales usan respuestas ficticias de Mercado Pago y una base PostgreSQL aislada. La prueba secuencial de bloqueo no demuestra concurrencia real entre sesiones. Es necesario probar sesiones simultáneas y comprobar en un entorno controlado de Mercado Pago que actualizar una preferencia existente y verificar `preference_expired` impida nuevos intentos. Una notificación posterior siempre se procesa: no se presupone que la búsqueda de pagos sea instantánea ni que el estado remoto sea definitivo.

Las publicidades retiradas anteriormente con comprobantes pendientes muestran una opción de reintento después de instalar el cambio. No cancelar ni modificar comprobantes históricos mediante SQL manual sin confirmar su estado con el proveedor.

## Resultado de la prueba de proveedor

Se crearon preferencias de diagnóstico de vigencia corta sin abrir el checkout ni realizar pagos. Mercado Pago aceptó el cambio de fecha (HTTP 200) y devolvió `expires: true` con una fecha de fin ya pasada, pero `preference_expired` continuó en `false` durante al menos 30 segundos. El código interpreta esa respuesta como incierta y no cierra el comprobante. No desplegar esta versión hasta confirmar mediante una prueba controlada qué impide efectivamente el pago y ajustar el criterio. No se modificaron publicidades ni comprobantes de la aplicación.

En una prueba manual posterior, el usuario abrió el checkout de una preferencia de diagnóstico, el servidor estableció una fecha vencida y el usuario recargó la sesión abierta. La pantalla de elección de pago siguió visible. No se pulsó continuar ni se completó un pago; por ello no se sabe si la aprobación final hubiera sido posible. Una fecha vencida por sí sola no se tratará como confirmación de cancelación de una sesión abierta.

En la misma prueba, volver a abrir el enlace original en lugar de recargar la sesión abierta llevó a una página de Mercado Pago que informaba que la preferencia ya no estaba disponible. Esto confirma el bloqueo de ese acceso nuevo, pero no demuestra que una sesión de checkout abierta previamente no pueda completar un pago. Mantener la conciliación de notificaciones tardías y no dar por garantizada la cancelación de la sesión abierta.

## Alternativa: Checkout Pro mediante Orders

La API de Orders permite solicitar la cancelación de órdenes `created` o `action_required`, y consultar su estado. Se creó y canceló una orden de diagnóstico en producción sin abrir el checkout ni realizar un pago: creación HTTP 201, cancelación HTTP 200 y consulta HTTP 200 confirmaron estado `canceled`. Falta verificar el comportamiento de un checkout ya abierto y completar la integración, notificaciones `orders_v2`, reembolsos, conciliación, migración y compatibilidad con comprobantes anteriores de Preferences. No usar la orden de diagnóstico como prueba de pagos o reembolsos reales.

En una prueba manual posterior se abrió el checkout, se canceló la order y se comprobó mediante la API que su estado era `canceled`. Al refrescar la sesión previamente abierta aún se vio la selección de pago; al volver a abrir el enlace original Mercado Pago informó que no estaba disponible. No se realizó ningún intento de pago final, por lo que la pantalla visible no demuestra que la orden cancelada pueda pagarse. El estado `canceled` de la API y los eventos posteriores deben reconciliarse; no se puede prometer que la UI remota desaparezca instantáneamente.

Los módulos y el SQL de Orders están preparados en una copia aislada y no están desplegados. La creación, el retiro y la recepción de notificaciones están integrados detrás de `ADVERTISEMENT_ORDERS_ENABLED=true`; por defecto se conservan las preferencias para nuevas publicidades. Las pruebas aisladas cubren identidad de orden, importe, moneda, clave de cancelación idempotente, conciliación de eventos, aprobación tardía y reembolso. El ensayo de dos sesiones en Supabase comprobó que una reserva queda bloqueada mientras se inicia el retiro; falta probar las notificaciones reales. El webhook actual de producción solo procesa `payment`; antes de habilitar Orders debe instalarse la migración, desplegarse soporte para `order` y configurarse la notificación correspondiente en Mercado Pago. Los comprobantes anteriores permanecen en Preferences y no se deben convertir automáticamente.

Los datos de la solicitud inicial se guardan de forma privada en el comprobante para que un reintento dentro de una ventana corta conserve la misma clave idempotente y el mismo cuerpo. Si se pierde la respuesta después de esa ventana, se busca la orden por referencia y fecha; una búsqueda sin resultado o con resultados múltiples no autoriza crear otra. Una consulta ordinaria que informa el pago como aprobado no habilita el ciclo hasta recibir el webhook firmado. Reembolsos parciales y estados remotos no reconocidos requieren revisión, sin convertirlos en aprobación ni cancelación.

## Revisión administrativa y reembolso simultáneos

En Supabase se ensayó con dos sesiones y publicidades ficticias el cuerpo de conciliación de pagos del proyecto y el UPDATE condicional de revisión. Si la revisión tomó primero el bloqueo, el reembolso esperó 2,97 segundos; si el reembolso lo tomó primero, la revisión esperó 2,53 segundos y no aprobó la publicidad reembolsada. El SQL de limpieza verificó dos anuncios cancelados, dos comprobantes y dos intentos reembolsados antes de borrar el esquema ficticio; el usuario confirmó ensayo_eliminado: true. No se realizó ningún reembolso real ni se verificó el comportamiento del proveedor.

## Reservas simultáneas del mismo pago

Se ejecutaron en Supabase dos solicitudes paralelas sobre un anuncio ficticio, con una copia de la función de reserva de la migración atómica. La primera creó la reserva; la segunda esperó 3,92 segundos y fue rechazada. El SQL de limpieza comprobó un único comprobante pendiente y la publicidad awaiting_payment, y el usuario confirmó que se eliminó el esquema de prueba. No se llamó a Mercado Pago.

Para repetir: docs/supabase-advertisement-reservation-race-setup.sql, luego scripts/advertisement-reservation-concurrency.mjs y, tras verificar el resultado, docs/supabase-advertisement-reservation-race-cleanup.sql. Para revisión y reembolso simultáneos: docs/supabase-advertisement-refund-concurrency-test.sql, scripts/advertisement-review-concurrency.mjs y docs/supabase-advertisement-refund-concurrency-cleanup.sql. Todos los esquemas son ficticios y los ensayos requieren limpieza explícita.

Los siete casos de tests/advertisementPaymentSafety.test.mjs siguen marcados TODO en la suite Node: la evidencia SQL separada no los convierte automáticamente en tests ejecutables. Las pruebas de proveedor y despliegue siguen pendientes donde corresponda.
