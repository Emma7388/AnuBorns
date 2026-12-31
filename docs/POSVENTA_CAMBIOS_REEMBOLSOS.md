# Cambios y reembolsos de productos

Estado actual: la migración coordinada de posventa está instalada y auditada en Supabase; la aplicación compatible aún requiere despliegue coordinado y pruebas integrales. Las pruebas simuladas no representan una devolución real ni acreditan cumplimiento normativo. Las secciones cronológicas registran el estado que tenían al momento de cada ensayo.

Actualización local del 31 de diciembre de 2026: las tarjetas de cambios y reembolsos muestran tipo, estado, datos e historial con una jerarquía renovada y botones del estilo compartido. La vista previa con datos ficticios se revisó en escritorio y móvil de 375 px, sin desbordamiento horizontal; la lógica y las acciones permanecen sin cambios. Falta probar la aplicación real, ejecutar el build a cargo del usuario y desplegar.

## Alcance acordado

- El comprador identifica un producto de una compra aprobada, selecciona cambio
  o reembolso total, cantidad y describe el motivo. Hay una gestión abierta por
  orden; un reembolso total corresponde a toda la orden, incluido el envío cobrado.
- En un cambio el vendedor elige una publicación propia disponible. La selección
  reserva la cantidad del reemplazo sin generar otro cobro. Puede liberarla y
  elegir otra antes de confirmar la recepción del producto original.
- El vendedor confirma que tiene la unidad original y elige expresamente si se
  incorpora al stock. Luego marca el reemplazo listo y el comprador confirma su
  recepción. Las acciones quedan en el historial.
- En un reembolso total, el vendedor confirma el importe completo. La API valida
  la propiedad de todos los ítems, el importe mostrado, el pago y la orden
  comercial en Mercado Pago. No acepta el importe de la interfaz como autoridad.
- La primera versión solo envía devoluciones automáticas para órdenes con un
  único pago completo verificable. Pagos múltiples, incompletos o ambiguos se
  detienen para revisión; no se presenta una devolución parcial como total.
- Una solicitud activa impide marcar un nuevo despacho. Comprador o vendedor
  puede pedir mediación; el panel administrativo puede responder y reanudar un
  estado válido, pero no puede ejecutar cobros ni mover stock desde esa vista.

## Dinero y stock

La intención se guarda antes de enviar a Mercado Pago y su UUID se usa como
clave de idempotencia. Una RPC autoriza un único envío; un timeout o respuesta
ambigua deja el caso en revisión y no crea una segunda intención. El vendedor
puede consultar el estado: solo una respuesta que confirme devolución total,
identidad, moneda y orden comercial permite conciliar. El webhook existente
también puede confirmar el estado. El comprobante conserva el historial.

Al pasar una orden a `refunded`, el trigger retira la reserva anterior y crea
un registro de unidades pendientes. No se repone automáticamente: el vendedor
confirma la posesión y elige reponer o no. El bloqueo y el registro de decisión
evitan una segunda reposición. Cancelaciones y rechazos conservan su tratamiento
habitual. La reactivación posterior de una orden reembolsada requiere revisión.

El cambio de stock modifica una regla previa de producción. Antes de instalar,
hay que ejecutar los ensayos aislados, revisar el SQL y coordinar la publicación
de la aplicación y la migración. No aplicar el script por fragmentos.

## Seguridad y límites pendientes

Las tablas y RPC quedan sin acceso directo para `anon` y `authenticated`; las
API verifican sesión, propiedad, estado y rol antes de usar `service_role`.
Los mensajes se muestran como texto y son visibles para comprador, vendedor y
administración. No se envían tokens al navegador ni se registran en auditoría.

Falta validar el circuito completo con cuentas de prueba de Mercado Pago, incluidos webhook,
saldo insuficiente, respuesta tardía, pagos múltiples y gastos/fee del split.
También hay que definir el tratamiento de diferencia de precio en cambios;
esta versión no genera un cobro ni una devolución por esa diferencia.

La solicitud autenticada dentro de Mis compras no sustituye por sí sola el
botón público de arrepentimiento ni una revisión legal de plazos, garantías,
excepciones y obligaciones aplicables al marketplace. No presentar la función
como cumplimiento legal sin esa revisión.

## Ensayo aislado en Supabase

El usuario ejecutó `docs/supabase-after-sales-dry-run.sql` y obtuvo `Ensayo aislado correcto; se ejecutará ROLLBACK`. El esquema de prueba no debe persistir. Para el ensayo transaccional se dejó desmarcada la opción automática Enable RLS del editor: el código prueba explícitamente permisos y revierte sus objetos. Esto no sustituye RLS en la instalación definitiva. No se aplicó la migración ni se realizaron pagos reales; siguen pendientes pruebas integrales con Mercado Pago.

## Arrepentimiento público en preparación

El acceso público registra solicitudes sin sesión, entrega una constancia en pantalla y las deja en una bandeja administrativa privada. No busca la compra ni inicia reembolsos de forma automática. La identificación y la elegibilidad requieren revisión; no se rechaza por un plazo general. La tabla se instala aparte con `docs/supabase-public-withdrawal.sql`; coordinar migración y despliegue y verificar el circuito completo antes de publicarlo. No se envían notificaciones: el equipo debe revisar la bandeja de forma operativa. El plazo legal y las responsabilidades requieren revisión profesional. La disposición 954/2025 sustituyó la resolución 424/2020; la disposición 3/2026 precisó la verificación razonable de identidad.

La página pública ofrece también el acceso a Mis compras; la autenticación es opcional y la solicitud pública sigue disponible. Queda pendiente contrastar el diseño solicitado con el formulario de Mercado Libre y completar la baja de servicios antes de usar un enlace combinado que la anuncie.

La entrada de arrepentimiento presenta las gestiones disponibles y conduce a una guía de compra, con acceso a Mis compras y formulario público. Los plazos o condiciones comerciales de otras plataformas no se aplican automáticamente. El formulario público de baja registra la solicitud para revisión; la baja efectiva y la verificación de identidad siguen pendientes.

La página pública de política y el pie describen a Desoluciones como plataforma intermediaria. El texto no excluye las obligaciones legales de la plataforma y necesita revisión profesional antes de su publicación. Los circuitos de posventa y arrepentimiento siguen pendientes de la instalación y de las pruebas integrales documentadas arriba.


## Estado confirmado de publicidad — 27 de diciembre de 2026

La migración de retiro lógico de publicidad está instalada y se probaron un anuncio acreditado y otro pendiente. Ambos quedaron retirados; el comprobante pendiente anterior se conserva y no se declara cancelado sin confirmación de Mercado Pago.

Se preparó una integración de órdenes cancelables para nuevos pagos de publicidad, con activación deshabilitada por defecto. La creación y cancelación de una orden ficticia se comprobó en Mercado Pago sin realizar pagos; el ensayo SQL se revirtió y la reserva paralela quedó bloqueada. Falta desplegar, instalar las migraciones de coordinación y Orders, configurar y verificar el webhook de órdenes y realizar una prueba integral antes de activar la función. Las preferencias anteriores conservan su circuito.

Las solicitudes de baja, el borrado de cuenta y la posventa conservan las limitaciones y tareas pendientes descritas en este documento; las pruebas simuladas no equivalen a una baja efectiva ni a un reembolso real.

## Concurrencia y control de stock — 27 de diciembre de 2026

La auditoría de solo lectura en Supabase confirmó las columnas requeridas, la función de stock esperada y el trigger habilitado conectado a esa función. Posventa aún no estaba instalada. La migración y el ensayo ahora comprueban también el destino del trigger antes de aceptar la instalación.

En un esquema ficticio se probaron dos sesiones simultáneas: el segundo reclamo de reembolso esperó 6,05 segundos y fue bloqueado; la segunda reserva del último reemplazo esperó 4,97 segundos y fue rechazada. El usuario confirmó que el esquema temporal se eliminó. No se ejecutaron pagos ni reembolsos reales, y esto no comprueba carreras con Mercado Pago ni reemplaza las pruebas integrales pendientes.

## Protección de confirmación de reembolsos

La migración preparada solo confirma una intención enviada o en revisión cuando la orden registra el mismo identificador de pago y el estado de pago es refunded. Una intención no enviada, un pago distinto o un contracargo quedan en revisión, sin cerrar el caso como reembolso exitoso. El ensayo incluye estos tres supuestos y un reembolso coincidente, además de comprobar el trigger de stock.

Los cuatro escenarios se probaron en una base local aislada. El ensayo actualizado debe repetirse en Supabase con ROLLBACK; no equivale a probar un reembolso real ni a verificar la integración completa con Mercado Pago. La migración de posventa todavía no está instalada.

## Verificación de identidad e importe del pago

El webhook consulta el identificador de pago cubierto por la firma y rechaza respuestas de otro ID. La sincronización del comprador acepta identificadores decimales, comprueba el ID devuelto y exige la referencia de la orden. Para marcar un reembolso total, ambas rutas comprueban que se trate del pago asociado, la misma moneda e importe y que transaction_amount_refunded coincida con el total; ante datos insuficientes no actualizan la orden. Los contracargos siguen su circuito y no confirman una intención de devolución.

La prueba scripts/refund-payment-evidence-simulation.mjs utiliza respuestas ficticias y verifica identidades distintas, datos incompletos y el caso válido. Ejecutar con node --experimental-vm-modules --test. El webhook, la sincronización y el flujo de posventa consultan la orden comercial y se detienen si hay pagos adicionales no rechazados o cancelados, datos discordantes o errores del proveedor. Las simulaciones no sustituyen una prueba completa con Mercado Pago. Si hay dudas, se requiere conciliación manual.

Referencia de Mercado Pago: https://www.mercadopago.com.ar/developers/es/docs/sales-processing/cancellations-and-refunds

El ensayo actualizado de posventa con los cuatro casos de confirmación fue ejecutado por el usuario en Supabase y terminó con ROLLBACK. La migración sigue sin instalarse.

## Seguimiento de solicitudes públicas

La bandeja administrativa conserva visibles las solicitudes de arrepentimiento nuevas y revisadas; marcar una revisión no confirma una cancelación ni reembolso. La bandeja muestra hasta 200 solicitudes, con las nuevas primero: falta paginación y no se envían notificaciones automáticas. Las pruebas scripts/admin-withdrawal-followup-simulation.mjs y scripts/admin-cancellation-followup-simulation.mjs simulan la API y la interfaz sin red (node --experimental-vm-modules). No sustituyen pruebas con la base desplegada.

## Solicitud pública de baja de servicio

El menú público incorpora un formulario para solicitar baja de cuenta o publicidad sin iniciar sesión. El servidor valida la clase de gestión, limita solicitudes, registra el pedido y devuelve una constancia; la bandeja administrativa distingue la baja de una compra y conserva las solicitudes revisadas. No se verifica automáticamente el correo ni se desactiva la cuenta o publicidad al enviar.

La columna request_kind se incorpora en docs/supabase-public-withdrawal.sql. La migración y la aplicación se deben instalar coordinadamente; la migración aún no está instalada. El circuito, los plazos, las notificaciones y la identidad requieren pruebas integrales y revisión profesional antes de usarlo como cumplimiento normativo.

## Ensayo SQL de baja pública

El ensayo docs/supabase-public-service-dry-run.sql se genera desde la migración de solicitudes y prueba los dos tipos, validación y permisos en un esquema aislado; termina en ROLLBACK. Pasó en una base local aislada y el usuario confirmó en Supabase «Ensayo de solicitud pública correcto; se ejecutará ROLLBACK». No instala la migración ni verifica el procesamiento operativo de solicitudes.

El usuario confirmó un build completo después de incorporar el formulario público. La compilación no instala las migraciones ni comprueba el circuito desplegado.
