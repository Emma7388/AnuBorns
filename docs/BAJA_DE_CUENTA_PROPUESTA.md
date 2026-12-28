# Propuesta: baja de cuenta y conservación de datos

Estado actual: migraciones instaladas y verificadas en Supabase. La baja y la recuperación se probaron con una cuenta limpia desde el servidor local habilitado para la prueba; la activación de producción sigue pendiente. No existe borrado automático de cuentas. Las secciones cronológicas conservan el estado de cada etapa.

## Alcance acordado

El usuario pidió dos gestiones separadas: baja de la cuenta y baja de publicidad.
La cuenta dada de baja deja de ser accesible y sus publicaciones se ocultan; se preparó la recuperación con confirmación durante dos meses. Se descartó eliminar automáticamente la cuenta o sus datos al terminar ese plazo. La conservación y los pedidos de supresión requieren plazos y procedimientos revisados.

## Comportamiento que requiere diseño y revisión

- Informar qué deja de verse, la fecha prevista y qué información puede necesitar
  conservación por obligaciones legales o derechos de terceros. No prometer un
  borrado total indiscriminado ni afirmar que dos meses es el plazo legal aplicable.
- Confirmar la identidad antes de tramitar una solicitud que afecte una cuenta.
  El acceso al mecanismo público no debe exigir registro adicional; consultar la
  normativa aplicable sobre verificación razonable de identidad.
- Registrar la solicitud, su constancia, el plazo y las acciones posteriores con
  un historial auditado. No enviar secretos ni datos de contacto a registros.
- Definir un estado específico para la baja voluntaria, independiente de la
  suspensión administrativa, sus permisos de servidor y la reactivación segura.
  No confiar únicamente en ocultar controles en el navegador.
- Precisar qué pasa con publicaciones, publicidad pagada, cobros pendientes,
  conexiones de Mercado Pago, pedidos en curso, devoluciones y otros participantes.
  No cancelar pagos ni detener flujos de entrega o reclamos de forma silenciosa.
- Analizar datos en Auth, perfiles, productos, archivos, órdenes, comprobantes,
  reclamos, auditorías, copias de seguridad y terceros. Definir qué puede borrarse
  o anonimizarse y qué se conserva, con sus fundamentos y plazos revisados.
- Separar el pedido de baja de otros derechos sobre los datos personales; revisar
  con asesoría el tratamiento y los plazos de cada solicitud.
- Antes de automatizar cualquier eliminación, ensayar concurrencia, reactivación,
  idempotencia, errores parciales, vínculos históricos y operaciones activas.
  Cualquier trabajo programado debe ser trazable y admitir revisión operativa.

## Punto de partida comprobado

`docs/supabase-user-delete-policy.sql` documenta una restricción de borrado en
órdenes para proteger la trazabilidad. El proyecto tiene controles administrativos
de suspensión y restauración; no equivalen a una baja voluntaria autorreactivable.
La publicidad se presenta como un pago por 30 días; no debe asumirse una
renovación automática sin verificar la integración.

## Referencias para revisión

- Ley 25.326: https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion
- Disposición 954/2025: https://www.argentina.gob.ar/normativa/nacional/disposici%C3%B3n-954-2025-417152/texto
- Disposición 3/2026: https://www.argentina.gob.ar/normativa/nacional/disposici%C3%B3n-3-2026-423007/texto

Esta propuesta no reemplaza la revisión legal y contable del modelo real del sitio.

## Primera etapa preparada

Se preparó la sección Suscripciones con solicitudes separadas para la cuenta y una publicidad propia. La solicitud autenticada queda registrada para revisión y muestra su código; no desactiva, no borra, no retira anuncios y no inicia reembolsos. La tabla y RPC están en `docs/supabase-service-cancellation-requests.sql` y requieren revisión, ensayos e instalación coordinada. La bandeja administrativa marca revisión, que no equivale a una baja efectiva. No hay notificaciones automáticas. La recuperación durante dos meses está en preparación y no debe comunicarse como activa. Se descartó el borrado automático posterior; la conservación y los pedidos de supresión requieren revisión legal.

## Organización de Suscripciones

La sección privada ofrece dos boxes: Publicidad y Eliminar cuenta. El gestor de publicidad conserva `/publicidad` para los retornos de Mercado Pago, se accede desde Suscripciones y permite ver las firmas y abrir el formulario para agregar otra. Las solicitudes de baja se muestran en su sección correspondiente y continúan siendo revisiones pendientes, sin baja ni reembolso automáticos.

Se preparó el retiro lógico de publicidades con comprobantes conservados. Retirar una publicidad no cancela una preferencia de pago ya abierta ni ejecuta un reembolso; un pago tardío debe registrarse y revisarse. La migración `docs/supabase-advertisement-archive.sql` requiere ensayo y despliegue coordinado antes de usar las nuevas consultas.


## Estado confirmado de publicidad — 27 de diciembre de 2026

La migración de retiro lógico de publicidad está instalada y se probaron un anuncio acreditado y otro pendiente. Ambos quedaron retirados; el comprobante pendiente anterior se conserva y no se declara cancelado sin confirmación de Mercado Pago.

Se preparó una integración de órdenes cancelables para nuevos pagos de publicidad, con activación deshabilitada por defecto. La creación y cancelación de una orden ficticia se comprobó en Mercado Pago sin realizar pagos; el ensayo SQL se revirtió y la reserva paralela quedó bloqueada. Falta desplegar, instalar las migraciones de coordinación y Orders, configurar y verificar el webhook de órdenes y realizar una prueba integral antes de activar la función. Las preferencias anteriores conservan su circuito.

Las solicitudes de baja, el borrado de cuenta y la posventa conservan las limitaciones y tareas pendientes descritas en este documento; las pruebas simuladas no equivalen a una baja efectiva ni a un reembolso real.

## Auditoría de relaciones en Supabase — 27 de diciembre de 2026

La auditoría de solo lectura confirmó que la clave de orders.user_id impide eliminar desde Auth a un comprador con órdenes. Al eliminar un usuario sin ese bloqueo, existen relaciones CASCADE que pueden eliminar productos, perfiles, publicaciones, comprobantes de publicidad, movimientos de auditoría y despachos donde figura como vendedor. Otras relaciones conservan el registro pero limpian la referencia al vendedor. No se debe borrar un usuario físicamente como método de baja sin una política de conservación y una migración verificadas.

Las migraciones de posventa y solicitudes de baja aún no instaladas incorporan referencias RESTRICT adicionales; su interacción con cualquier futura depuración también debe considerarse. Las columnas principales del perfil son obligatorias, por lo que no se pueden anonimizar simplemente asignando NULL. El resultado describe estructura, no acredita ausencia de otras relaciones indirectas, datos en Storage, copias de seguridad ni obligaciones legales.

La suspensión administrativa existente no equivale a una baja voluntaria ni oculta por sí sola todos los productos del catálogo. Se requiere diseñar y probar la reactivación y el tratamiento de pedidos, pagos, publicidad y publicaciones antes de automatizar cualquiera de esos pasos.

## Decisión sobre operaciones pendientes

El usuario decidió que, si hay pagos, entregas o reclamos pendientes, la solicitud de baja quede en revisión hasta resolverlos. Esto todavía no está automatizado: deben definirse las comprobaciones para comprador y vendedor, el tratamiento de estados inciertos y las pruebas antes de aplicarlo.

## Recuperación y seguimiento acordados

Una vez aceptada la baja y durante el plazo de dos meses solicitado, el usuario eligió ofrecer la recuperación al iniciar sesión y confirmar expresamente. El flujo de recuperación está preparado, pero aún no está habilitado ni integrado con una baja efectiva. Se descartó implementar la eliminación automática posterior.

La bandeja administrativa preparada mantiene visibles tanto las solicitudes pendientes como las revisadas, indicando que revisar no confirma la baja. La lista muestra hasta 200 solicitudes, con pendientes primero; aún no cuenta con paginación ni notificaciones.

## Baja del servicio y operaciones pendientes: revisión legal

La decisión operativa de revisar pagos, entregas y reclamos pendientes no debe convertirse automáticamente en una condición que impida o demore una baja de servicio cuando la normativa exija efectivizarla. Separar baja del servicio, conservación mínima y atención de operaciones existentes. La Disposición 954/2025, artículos 4 y 5, prevé un acceso público a la solicitud y medidas para efectivizar la baja; la Disposición 3/2026 contempla mecanismos razonables de verificación de identidad. Revisar su aplicación al servicio concreto y los plazos con asesoría antes de publicar.

El artículo 16 de la Ley 25.326 contempla supuestos que pueden impedir la supresión de datos y exige examinar conservación aplicable. El período de dos meses es únicamente una propuesta para recuperar el acceso, no una regla legal universal ni un plazo automático de borrado.

Fuentes: https://www.argentina.gob.ar/normativa/nacional/disposicion-954-2025-417152/texto ; https://www.argentina.gob.ar/normativa/nacional/disposici%C3%B3n-3-2026-423007/texto ; https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion

## Cimientos de control de acceso en preparación

La auditoría reportó RLS habilitado en perfiles, productos, compras, carrito, publicidad, despachos y Storage; no reportó funciones SECURITY DEFINER ejecutables por authenticated en public. El SQL docs/supabase-account-lifecycle-foundation.sql prepara un estado privado y políticas restrictivas adicionales, sin crear rutas de activación ni borrar datos. Una prueba aislada comprobó que una cuenta ficticia inactiva no puede leer ni modificar sus filas, que otra activa conserva sus reglas y que service_role necesita controles propios.

El control adicional de serverAuth está protegido por ACCOUNT_LIFECYCLE_ENABLED=false. No instalar el SQL ni activar la variable todavía: faltan el circuito transaccional de baja y recuperación, la protección de operaciones concurrentes, la visibilidad en catálogos y las rutas privilegiadas, la conservación y el borrado revisados, además de pruebas integrales. Los resultados en una base local no prueban Supabase en producción.

## Recuperación de cuenta en preparación

Con ACCOUNT_LIFECYCLE_ENABLED desactivado se prepararon una RPC de recuperación, una API que toma el usuario de la sesión y un diálogo de confirmación en el login. La RPC usa el plazo de la base, rechaza cuentas suspendidas y comparte el bloqueo de las acciones administrativas; solo service_role puede ejecutarla. La API limita solicitudes y exige confirmación. Al cancelar o ante un error, el login cierra únicamente la sesión local. Las pruebas aisladas cubren vencimiento, suspensión, identidad, errores, RLS y confirmación; falta comprobar concurrencia y comportamiento completo en Supabase.

Sigue sin existir una operación de baja voluntaria que active ese estado, ni una integración completa con los catálogos, pagos y operaciones concurrentes. No se implementará el borrado automático tras los dos meses; los pedidos de supresión y la conservación aplicable deben revisarse. La migración no está instalada y la variable debe permanecer apagada hasta completar y verificar todo el circuito. El build anterior se ejecutó antes de estos cambios.

Referencia: https://supabase.com/docs/reference/javascript/auth-signout

## Visibilidad pública en preparación

Se preparó el ocultamiento de productos y publicidad de cuentas inactivas: el catálogo público excluye esas cuentas y las consultas privilegiadas filtran el estado sin exponerlo. Con la variable apagada se conserva el comportamiento anterior; al activarla un error de lectura impide mostrar resultados dudosos. Los enlaces públicos evitan el fallback legado si el catálogo no está disponible. Las pruebas aisladas cubren cuentas activas e inactivas, errores y recuperación del catálogo; la migración no está instalada.

La visibilidad no sustituye la validación transaccional en checkout ni implementa la baja, la purga o el tratamiento de anuncios pagados. Deben completarse y probarse antes de activar ACCOUNT_LIFECYCLE_ENABLED.

## Ensayo aislado de recuperación

El ensayo docs/supabase-account-lifecycle-dry-run.sql replica la migración en un esquema ficticio, crea usuarios de prueba dentro de ese esquema y finaliza con ROLLBACK. Comprueba RLS, propiedad, catálogo, permisos de la RPC, suspensión, vencimiento e idempotencia. Utiliza una clave de bloqueo de prueba distinta de la administrativa real. Pasó en PostgreSQL local aislado y el usuario confirmó en Supabase «Ensayo de recuperación correcto; se ejecutará ROLLBACK». El usuario también confirmó el build posterior. Esto no instala la migración ni demuestra concurrencia entre sesiones o la baja completa.

## Diagnóstico de operaciones pendientes

Se preparó docs/supabase-account-closure-readiness.sql para contar compras y ventas sin completar, vendedores históricos no identificados, reclamos, stock por decidir, pagos y publicidad vigentes, además del rol administrativo registrado en la base. Solo service_role puede ejecutar la función y no retorna datos personales. Las pruebas aisladas verificaron casos con y sin bloqueos y denegación a authenticated.

Es una consulta informativa: puede cambiar inmediatamente y no confirma una baja. Faltan bloqueos transaccionales frente a nuevas operaciones, validación de administradores configurados fuera de la base, conciliación con Mercado Pago, integración operativa y revisión legal. La migración no está instalada y no debe aplicarse hasta cerrar el circuito completo.

## Consulta administrativa preparada

Con la función habilitada, la bandeja administrativa podrá consultar los conteos del diagnóstico para solicitudes autenticadas de baja de cuenta. La API comprueba el rol administrativo, usa el usuario asociado a la solicitud y también advierte si figura como administrador configurado. La interfaz informa que el resultado no confirma la baja. Las pruebas con datos ficticios cubren autorización, identidad, errores y presentación.

El botón está desactivado mientras ACCOUNT_LIFECYCLE_ENABLED no sea true. Aún faltan instalar y coordinar migraciones, bloqueos frente a operaciones concurrentes, conciliación externa, baja efectiva y tratamiento posterior de datos. No activar ni utilizar el diagnóstico como aprobación automática.

## Decisión: no eliminar automáticamente a los dos meses

Se descartó el borrado automático de cuenta y datos a los dos meses. El plazo de recuperación es una opción separada, aún no habilitada. La conservación no es indefinida por defecto: hay que definir finalidades y plazos aplicables y atender los pedidos de supresión que correspondan. La baja efectiva y su coordinación con operaciones y pagos siguen pendientes.

## Verificación adicional en checkout

Cuando ACCOUNT_LIFECYCLE_ENABLED está habilitado, el checkout consulta el estado de los vendedores antes de aceptar productos y rechaza errores de consulta. La comprobación se probó con cuentas ficticias. No reemplaza una validación dentro de la reserva atómica y no demuestra seguridad ante una baja simultánea. La baja continúa desactivada.

## Reserva atómica de compra en preparación

El candidato docs/supabase-checkout-account-lock.sql bloquea las filas de comprador y vendedores en orden estable antes de reservar el producto y rechaza cuentas inactivas. Comprueba la versión previa de la función y conserva los permisos de service_role. Se verificó secuencialmente en una base aislada con datos ficticios; no está instalado ni demuestra por sí solo la coordinación con una baja real. Antes de usarlo faltan la operación de baja que adquiera los mismos bloqueos, la protección de los demás flujos y pruebas de concurrencia en PostgreSQL. Mantener ACCOUNT_LIFECYCLE_ENABLED apagado.

## Ensayo de baja y compra simultáneas

Se preparó un candidato de baja que toma el mismo bloqueo de cuenta que el checkout, sin borrar datos. Un ensayo independiente usa datos ficticios y verifica ambos órdenes: compra antes de baja y baja antes de compra. El usuario ejecutó en Supabase dos sesiones con datos ficticios: compra primero mantuvo activa la cuenta y dejó la baja en revisión (espera 3,66 s); baja primero desactivó la cuenta ficticia y bloqueó la compra (espera 3,08 s). La auditoría confirmó una orden en el primer caso y ninguna en el segundo, y la limpieza informó ensayo_eliminado=true. Este ensayo no cubre la coordinación con publicidad, posventa o pagos externos. No instalar el candidato ni habilitar ACCOUNT_LIFECYCLE_ENABLED todavía.

## Ensayo de baja y creación de pagos

Se preparó una protección transaccional para insertar comprobantes de publicidad y publicaciones con el mismo bloqueo de cuenta que usa la baja. No bloquea actualizaciones de comprobantes existentes, para permitir conciliación de pagos y reembolsos. Se probó en una base aislada y el usuario ejecutó en Supabase los cuatro escenarios simultáneos con cuentas ficticias. Publicidad y publicación quedaron pendientes y la baja en revisión cuando el pago tomó el bloqueo primero; cuando la baja lo tomó primero, el nuevo pago quedó bloqueado. Las esperas fueron 3,54, 2,95, 2,98 y 2,99 segundos; la auditoría confirmó los cuatro estados y el usuario informó ensayo_eliminado=true. El SQL sigue siendo candidato y no está instalado; faltan revisión de otros flujos y coordinación externa. Mantener la baja desactivada.

## Confirmación administrativa preparada

Con ACCOUNT_LIFECYCLE_ENABLED habilitado se preparó una confirmación explícita desde la bandeja y una API solo para administradores. La API valida la solicitud, impide actuar sobre administradores configurados y registra la solicitud de auditoría antes de invocar la RPC. El historial distingue baja confirmada de revisión. Las pruebas aisladas verifican permisos, cuenta propia, auditoría, pendientes y doble confirmación. La función permanece desactivada: faltan coordinación de otros flujos, migraciones y pruebas integrales antes de habilitarla.

## Ensayo de baja y reclamos

Se preparó un candidato que coordina nuevos reclamos con la baja de ambas cuentas. Si una ya está inactiva, el reclamo se conserva para revisión administrativa sin reanudación automática. También impide crear nuevos intentos de reembolso de un vendedor inactivo y permite actualizar intentos existentes. El usuario ejecutó el ensayo con dos sesiones simultáneas en Supabase: el reclamo primero dejó la cuenta activa y la baja en revisión (3,8 s); la baja primero dejó la cuenta inactiva y registró el reclamo para revisión (2,98 s). La auditoría confirmó ambos casos y el usuario informó que el ensayo fue eliminado. La prueba usa tablas ficticias y cubre inserción de reclamos, no todo el flujo de reembolso ni la integración con Mercado Pago. Los candidatos siguen sin instalarse; falta verificar los flujos completos antes de activar la baja.

## Reembolsos pendientes en la revisión de baja

El diagnóstico preparado incluye los intentos de reembolso no confirmados tanto del comprador como del vendedor. La baja candidata exige que ese conteo sea cero y trata como pendiente cualquier estado no reconocido. Se probó con una orden y reembolso ficticios en una base aislada. Las migraciones siguen sin instalarse.

El ensayo de reclamos se actualizó para incluir el control de reembolsos pendientes. Los ensayos de compra y publicidad ejecutados anteriormente comprobaron los bloqueos con la versión anterior de esa precondición; no sustituyen las pruebas integrales de la versión final.

## Ensayo de baja y reembolsos

Se preparó un ensayo aislado que combina la baja candidata con el bloqueo al crear un intento de reembolso. El usuario ejecutó en Supabase el ensayo ficticio en dos sesiones: reembolso primero mantuvo la cuenta activa y dejó la baja en revisión (3,52 s); baja primero dejó la cuenta inactiva y bloqueó el intento nuevo (2,99 s). La auditoría confirmó un intento en el primer caso y ninguno en el segundo; el usuario confirmó la limpieza. No se llamó a Mercado Pago y esto no reemplaza la prueba integral de pagos. Los SQL de producción aún no están instalados y la baja continúa desactivada.

## Integración local de migraciones

Una base PostgreSQL local ficticia aplicó los archivos actuales de posventa, solicitudes, control de acceso, diagnóstico, baja candidata, guardas de pagos y reclamos y reserva atómica. Se verificó la compra, el bloqueo de la baja por una compra o comprobante pendiente, el ocultamiento del catálogo, el rechazo de checkout para la cuenta inactiva, el registro de un reclamo para revisión y la recuperación de cuenta. Las pruebas no usan Mercado Pago ni datos reales y no reemplazan una prueba completa con Supabase y el navegador. Las migraciones siguen sin instalarse y el circuito permanece desactivado.

## Auditoría previa a la instalación

La consulta de solo lectura docs/supabase-account-release-preflight.sql comprueba dependencias, RLS, checkout base, posibles instalaciones parciales y limpieza de ensayos. Se probó en PostgreSQL local con y sin las migraciones candidatas y no retorna información personal. Debe revisarse su resultado real antes de decidir qué instalar; no instala ni habilita la baja.

## Instalación coordinada preparada

Se preparó una transacción única para posventa, solicitudes, acceso de cuenta y controles de compra y pagos. Rechaza instalaciones parciales y cambios inesperados en la función de stock o checkout, comprueba permisos y revierte toda la transacción ante un error. Su versión de ensayo termina en ROLLBACK y no instala las migraciones. Una base local ficticia verificó el ensayo reversible, el rollback ante una función alterada, la instalación completa, los permisos y el flujo de compra, baja, reclamo y recuperación. El usuario ejecutó el ensayo coordinado en Supabase y confirmó «Ensayo coordinado correcto; cambios revertidos»; esto no instaló las migraciones. La baja y Orders de publicidad siguen desactivados; la prueba no sustituye la prueba real con Mercado Pago ni verifica la normativa aplicable.

## Instalación coordinada en Supabase

El usuario ejecutó la instalación coordinada y recibió «Instalación coordinada completada; baja aún desactivada». La auditoría posterior informó cero tablas ausentes o sin RLS, cero tablas con lectura pública, cuatro guardas activas y diagnóstico, baja y recuperación instalados. La baja y la creación de reclamos solo quedaron ejecutables por service_role; anon y authenticated no tienen permiso directo. El resultado no acredita una prueba real de Mercado Pago ni la activación de las variables de la aplicación.

## Comprobaciones posteriores a la instalación

Tras la verificación de Supabase se ejecutaron 237 pruebas automáticas sin fallos (siete siguen marcadas TODO) y 35 simulaciones adicionales sin fallos. El usuario confirmó un build exitoso antes de estas comprobaciones. Con el servidor local y la función de baja desactivada, las páginas de login, arrepentimiento, servicio, política, suscripciones y administración respondieron HTTP 200; las API privadas de solicitudes, administración y posventa respondieron 401 sin sesión, y recuperación respondió 404 mientras está desactivada. El navegador automatizado no estuvo disponible: falta revisión visual y una prueba con sesión. Esto no demuestra el circuito real con Mercado Pago.

## Prueba con cuenta de usuario

Con ACCOUNT_LIFECYCLE_ENABLED=true únicamente en el servidor local, el usuario inició sesión con una cuenta limpia, registró la solicitud de baja, la revisó en administración y comprobó que no tenía operaciones pendientes. La baja se confirmó en la interfaz; posteriormente el usuario inició sesión, vio el cuadro de confirmación y recuperó la cuenta. No se borraron datos. Durante la prueba hubo avisos transitorios de conectividad y rate limit; la ruta de destacados respondió 200 en una comprobación posterior, pero la causa de los avisos no quedó identificada.
