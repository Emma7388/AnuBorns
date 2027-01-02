# Auditoría de rendimiento y panel administrativo: línea de base

Fecha: 1 de enero de 2027. Estado: primera revisión local; no es una auditoría completa de producción.

## Alcance y límites

Se revisaron configuración, pantallas y consultas administrativas, recursos compartidos y parte del inventario de Supabase documentado. No se ejecutó el build, no se lanzaron pruebas de carga, no se alteraron permisos ni datos y no se consultaron métricas privadas de proveedores. Las cifras de archivos corresponden a una compilación existente del 31 de diciembre; no acreditan el contenido del próximo despliegue. Las pruebas HTTP corresponden a Astro en desarrollo, sin sesión, en la máquina local; no son métricas de usuarios ni de Vercel.

## Hallazgos prioritarios

1. **Marca compartida: transferencia potencial alta.** `src/components/Header.astro` usa `/Logo_Final.webp`, de 4.610.222 bytes, y `src/pages/index.astro` usa `/home-logo.gif`, de 3.049.213 bytes, con prioridad alta. Es tamaño de archivo, no una medición de transferencia real ni prueba de que el navegador descargue ambos en todas las circunstancias. Probar una versión visualmente equivalente y sus animaciones, con respaldo de los originales y comparación en móvil/escritorio antes de sustituirlos.
2. **Resúmenes de administración parciales.** `src/pages/api/admin/administracion.js` resume las 1.000 órdenes más recientes; no debe interpretarse como contabilidad histórica completa. `src/pages/api/admin/mercadopago.js` limita varias fuentes a 1.000 filas y la primera página de usuarios de Auth. Los totales pueden quedar incompletos al crecer. Identificar el alcance en pantalla y estudiar agregaciones/paginación server-side con controles de precisión y permisos.
3. **Operaciones limitadas.** `src/pages/api/admin/operations.js` limita la consulta general a 500 órdenes y 1.000 filas relacionadas; las consultas puntuales por orden son independientes. Confirmar que los avisos y filtros describan la ventana cubierta y evitar inferir que una operación antigua no existe.
4. **Chequeos de salud.** `src/pages/api/admin/health.js` ejecuta comprobaciones en paralelo, incluyendo recuentos exactos `head` para 11 tablas, más una lectura de hasta 1.000 cuentas OAuth. Medir latencia y planes antes de cambiar nada. El mensaje «Todos los tokens» no demuestra el estado de cuentas fuera de ese límite. La vista inicial muestra ceros antes de recibir el resultado: conviene reemplazarlos por un estado de carga y distinguir «sin datos» de cero.
5. **Historial y estado de posventa.** La tarjeta de venta distingue el cambio finalizado de la entrega original, pero el filtro de despacho y la validación server-side aún requieren conciliación. Resolverlo sin deducir entregas ni modificar stock por cambios parciales; verificar condiciones de carrera y controles de acceso.
6. **Seguridad y caché.** `src/lib/apiResponse.js` usa `Cache-Control: no-store` para respuestas de API. Es una protección pertinente para datos sensibles; no generalizar caché pública a datos de sesión, carrito, stock o pagos. Considerar caché solo para respuestas públicas específicas después de revisar invalidación y consistencia.

## Tamaños de la compilación disponible

Bytes sin comprimir y gzip local estimado, no transferencia medida ni Brotli del proveedor:

| Archivo | Bytes | Gzip estimado |
| --- | ---: | ---: |
| `supabaseClient.C1YhA1m8.js` | 214.581 | 54.617 |
| `MainLayout.gPm6bdkX.css` | 134.552 | 20.272 |
| `admin.CjVZChY_.css` | 53.597 | 8.315 |
| `mis-ventas...B9iKMFEt.js` | 34.504 | 9.844 |

No sumar estos archivos como si todos se cargaran en todas las rutas: falta medir el grafo y las solicitudes reales de cada pantalla. Astro está configurado como salida de servidor y usa el servicio de imágenes `noop`; el código incluye imágenes diferidas en algunas vistas, pero falta inventariar cobertura efectiva y fuentes remotas.

## Referencia HTTP local

Tres solicitudes sin sesión por ruta al servidor de desarrollo `http://localhost:4321`. TTFB aproximado medido hasta cabeceras, en milisegundos; HTML sin comprimir obtenido en esa sesión. Estos valores incluyen el contexto de desarrollo y no predicen la latencia de producción.

| Ruta | Estado | TTFB en ms | HTML en bytes |
| --- | --- | --- | ---: |
| `/` | 200 | 63, 8, 9 | 189.736 |
| `/comprar` | 200 | 13, 10, 8 | 211.614 |
| `/admin/` | 200 | 5, 5, 5 | 257.505 |
| `/mis-ventas` | 200 | 78, 10, 8 | 202.333 |

La observación de la interfaz protegida y las solicitudes autenticadas no se realizó: la integración del navegador no estaba disponible. Una respuesta HTML 200 no demuestra autorización de datos administrativos, ya que las API verifican la sesión por separado.

## Propuesta para el panel Matrix

- Conservación del contraste y legibilidad: superficies negras, verdes para acentos y señales, colores diferenciados para advertencias y errores; no usar color como único indicador.
- Inicio priorizado por «requiere atención», operaciones recientes y acceso directo al detalle; dejar salud técnica y consumo en secciones secundarias.
- Mostrar período, última actualización, alcance y límites de cada número. Ningún contador debe indicar cero antes de tener datos.
- Mantener las acciones sensibles, su confirmación, autorización y auditoría; no agregar animaciones pesadas ni efectos que dificulten móvil o accesibilidad.
- Diseñar y verificar escritorio, tablet, móvil y modo claro/oscuro antes de sustituir la interfaz.

## Próximas mediciones

1. Lighthouse en móvil y escritorio sobre páginas públicas y una sesión administrativa autorizada. Registrar versiones, red, fecha, URL, TTFB, LCP, CLS y transferencia; INP real necesita datos de campo, y un resultado de laboratorio no lo sustituye.
2. Comparar resultados de Vercel y Cloudflare, compresión y encabezados reales sin recopilar credenciales. Revisar uso y costos reales con acceso del usuario.
3. En Supabase verificar índices instalados, planes y estadísticas disponibles con consultas de solo lectura y sin volcar información sensible. El archivo `supabase-performance-indexes.sql` indica índices propuestos; no demuestra que estén instalados.
4. Preparar k6 en un entorno aislado con protecciones para impedir uso accidental contra producción o creación de pagos reales. Empezar con pocos usuarios; escalar a 10, 50, 100, 500 y 1.000 solo si el entorno lo permite. Registrar p50/p95/p99, errores, solicitudes por segundo y recursos sin afirmar capacidad antes de medirla.
5. Repetir mediciones tras cada cambio, mantener RLS, autenticación y comportamiento de pagos; pedir al usuario la compilación y hacer pruebas visuales.


## Primera etapa aplicada localmente

- El tablero presenta «—» hasta recibir los conteos; un fallo no se informa como cero chequeos. Abre el grupo con errores o advertencias más importantes.
- Finanzas, Operaciones y Mercado Pago identifican explícitamente las ventanas limitadas de sus consultas. Los resúmenes no constituyen totales históricos ni acreditaciones bancarias.
- La comprobación de existencia de las tablas usa una lectura HEAD limitada sin recuento exacto; mantiene el acceso administrativo y la validación de columnas. El chequeo de tokens avisa si la muestra llega al límite de 1.000 conexiones, en lugar de afirmar que todos fueron verificados.
- El área administrativa oscura usa acentos verdes y tipografía de consola discreta; sigue pendiente la revisión visual con usuario administrador en escritorio y móvil.
- Se prepararon versiones WebP animadas locales en `public/brand/`, conservando intactos los originales. Inicio: 3.049.213 a 190.698 bytes; encabezado: 4.610.222 a 1.555.710 bytes. El encabezado mantiene 177 fotogramas y todos sus tiempos. El inicio conserva 7 segundos y el ciclo; el codificador agrupó fotogramas repetidos (210 a 39). Se compararon nueve instantes de la secuencia y varias imágenes; resta una revisión visual de la animación completa en navegador y del build. Los tamaños son de archivo, no de transferencia real.
- `scripts/k6/public-navigation.js` contiene un ensayo GET acotado con guardas para un servidor local aislado. No se ejecutó: k6 no estaba disponible y falta un entorno independiente con datos ficticios. No prueba checkout ni capacidad de producción.
- `docs/supabase-performance-readonly-audit.sql` es una auditoría opcional de estadísticas e índices, de solo lectura. Nombre en el editor: «Auditoría de índices y actividad de tablas». Puede conservarse como referencia. Las cifras son acumuladas o estimadas, no identifican por sí solas una consulta lenta.
- Se ejecutó la batería automática de Node sin fallos y las cuatro páginas administrativas respondieron 200 en el servidor local de desarrollo. No se comprobó una sesión admin ni se ejecutó el build, que realiza el usuario.


## Resultado de auditoría Supabase informado por el usuario — 1 de enero de 2027

- El resultado confirma los doce índices descritos en `supabase-performance-indexes.sql`, incluido el índice opcional por `product_uuid`, además de las claves e índices de posventa y publicidad listados en el informe. No es necesario repetir ese script para crearlos.
- `carts_user_id_idx` y `carts_user_id_unique_idx` indexan la misma columna; el segundo es único. Otros índices de una columna comparten prefijo con índices compuestos, pero no se consideran automáticamente redundantes: pueden diferir en tamaño, utilidad y dependencias. No se eliminó ningún índice.
- Las estimaciones de filas de las tablas comerciales son pequeñas en este informe; `audit_logs` registra 705 filas estimadas. Los escaneos son contadores acumulados y pueden representar ensayos anteriores. La tabla `after_sales_events` figura con solo su clave primaria y siete filas estimadas; se consulta por `case_id`, pero no se propone crear un índice sin medir planes y crecimiento.
- La auditoría incluye estimaciones y estadísticas históricas, no mide latencia ni prueba que haya consultas lentas o un problema de mantenimiento. Las filas obsoletas y fechas de análisis se deben interpretar junto con autovacuum, planes y un intervalo de observación; no se ejecutaron operaciones de mantenimiento.
- Se preparó `docs/supabase-index-usage-readonly.sql` para revisar estadísticas acumuladas, tamaño y restricciones asociadas. Nombre para el editor: «Uso y dependencias de índices candidatos». Es de solo lectura y puede conservarse como referencia. No demuestra causalidad ni habilita por sí solo la eliminación de un índice.


### Alcance de historiales de posventa

`/api/after-sales` limita la consulta a 100 casos y a 500 eventos globales; `/api/admin/after-sales` limita a 200 casos y a 1.000 eventos globales. Las consultas de eventos se ordenan de forma ascendente. Al superar esos límites podrían omitirse casos o movimientos en la presentación sin una indicación específica; no se borran los datos guardados. También debe analizarse el impacto en los controles visuales basados en casos activos. Pendiente diseñar paginación por caso, autorización y señales de datos incompletos, con pruebas de volumen y seguridad antes de cambiar el flujo.


## Uso de índices informado por el usuario — 1 de enero de 2027

- `carts_user_id_idx` registra 1.591 lecturas y ocupa 16.384 bytes; `carts_user_id_unique_idx` no registra lecturas en la muestra, pero su unicidad es una regla de integridad indispensable. No se eliminó ninguno. La fecha de reinicio de estadísticas se informó como `null`, por lo que no se conoce el período acumulado.
- Los índices simples de vendedor y categoría de productos también muestran uso; varios índices de órdenes y despachos con prefijos compartidos se usan con frecuencias distintas. Cero lecturas no demuestra que un índice no sea útil en tareas menos frecuentes o bajo otras cargas. El tamaño de los candidatos observados es reducido; cualquier retiro requiere planes comparativos y pruebas.
- `after_sales_events` cuenta con siete filas estimadas en la captura anterior y solo su clave primaria. Un escaneo secuencial puede ser razonable a esa escala; no se agregó un índice especulativo para `case_id`.
- `pg_stat_statements` figura instalado. Antes de usarlo se preparó `docs/supabase-statement-stats-preflight.sql`, consulta de solo lectura que identifica esquema y permisos sin devolver texto de consultas ni datos personales. Nombre en el editor: «Disponibilidad de estadísticas de consultas»; se puede conservar.
- Los contadores son lecturas acumuladas, no tiempos de respuesta ni pruebas de causa; no se puede determinar rendimiento p95 o consultas lentas a partir de ellos.


### Disponibilidad de estadísticas de consultas

- El usuario confirmó que `extensions.pg_stat_statements` y `extensions.pg_stat_statements_info` existen y que el rol utilizado puede leerlos. Esta comprobación no midió latencias.
- Se preparó `docs/supabase-statement-times-readonly.sql`, nombre «Tiempos agregados de consultas»: solo lectura, no devuelve texto SQL, parámetros ni identidades y se puede conservar. Clasifica nombres de tablas de forma aproximada y muestra hasta 15 entradas por tiempo total y 15 por promedio con al menos cinco ejecuciones. Los valores son acumulados desde el reinicio de las estadísticas e incluyen cualquier actividad de la base registrada en ese intervalo; no son percentiles ni demuestran causa.


## Tiempos agregados informados por el usuario — 1 de enero de 2027

- `pg_stat_statements` informó estadísticas desde el 27 de septiembre de 2026. Un identificador acumuló 822.275 ejecuciones, 5,15 ms de promedio y 4.231.548,53 ms de tiempo acumulado; ese acumulado no es latencia de una solicitud ni representa necesariamente tiempo continuo o consumo exclusivo de la aplicación.
- Otro identificador registró 268 ejecuciones, 610,06 ms de promedio, máximo de 1.959,27 ms y 306.136 bloques temporales escritos acumulados. Hay que identificar la operación, intervalo y carga antes de decidir cambios; este dato no demuestra que falte un índice.
- Una operación etiquetada aproximadamente con `orders` registró 1.936 ejecuciones y 27,96 ms de promedio. La clasificación por texto es aproximada; la ausencia de etiquetas en otras filas no demuestra que sean internas ni ajenas a la aplicación.
- Los máximos individuales y resultados acumulados pueden incluir ensayos manuales, tareas internas y todas las fuentes registradas durante el período. No son p95 ni p99 y la consulta no identifica CPU o latencia de usuario.
- Para investigar algunos identificadores se preparó `docs/supabase-statement-classification-readonly.sql`. Nombre: «Origen técnico de consultas destacadas». Es de solo lectura, devuelve únicamente etiquetas predefinidas y métricas, no el texto SQL ni identidades. Las etiquetas son orientativas; el archivo puede conservarse.


### Clasificación técnica informada por el usuario

- La operación de 20.020 ms (una ejecución) contiene `pg_sleep`: corresponde a una espera explícita de prueba, no acredita una compra lenta.
- Las demás consultas destacadas sí tienen texto visible para clasificación, pero no coincidieron con las etiquetas iniciales. Tres son `SELECT` y una usa `WITH`; ello no permite atribuirlas al usuario, a la aplicación ni a servicios de Supabase. El contador de la consulta más frecuente aumentó entre capturas, pero no se registró un intervalo exacto para calcular tasa.
- Se preparó `docs/supabase-statement-sources-readonly.sql`, con etiquetas fijas de roles técnicos y referencias comunes, sin devolver el texto SQL ni identificadores personales. Nombre en el editor: «Fuentes técnicas de consultas destacadas». Es de solo lectura y puede conservarse. Las categorías siguen siendo orientativas y no prueban causa.


## Fuentes técnicas informadas por el usuario — 1 de enero de 2027

- La consulta más frecuente, identificador `6565254242473816237`, figura con el rol técnico `supabase_admin`, una referencia aproximada a `realtime`, 823.530 ejecuciones y 5,15 ms de promedio acumulado. El rol y la coincidencia no prueban quién inició la operación ni que la app sea la causa. La suma de tiempos de las llamadas no equivale a latencia por usuario ni a uso exclusivo de CPU.
- La consulta con 270 ejecuciones, 613,71 ms de promedio y 308.412 bloques temporales escritos figura con rol `postgres` y referencia al catálogo de PostgreSQL. Otra con 158 ejecuciones y 487,61 ms de promedio tiene el mismo tipo de rol y clasificación. Podrían incluir herramientas administrativas o diagnósticos; no hay evidencia suficiente para atribuirlas a un flujo concreto.
- La consulta `-7726440967385220442` figura con rol técnico `authenticator`, 835 ejecuciones y 448,28 ms de promedio, sin categoría reconocida. El rol no identifica por sí solo qué cliente o endpoint la originó. Debe contrastarse con telemetría reciente y, si corresponde, una clasificación adicional sin publicar el SQL.
- Una consulta con referencia aproximada a órdenes y rol `postgres` muestra 1.936 ejecuciones y 27,96 ms de promedio. Son acumulados desde septiembre; no son percentiles ni demuestran que el checkout tarde eso.
- El proyecto mantiene canales Realtime para avisos, compras y ventas. Algunas suscripciones de `order_items`, `orders` o `sale_dispatches` no incluyen un filtro de fila en el cliente; la entrega de eventos sigue condicionada a las políticas RLS vigentes. No se modificaron canales ni políticas. Evaluar suscripciones, permisos reales, fan-out y efectos sobre pagos y entregas en un entorno aislado antes de cambiarlos.
- No se solicitó ni divulgó texto SQL. No se reiniciaron estadísticas ni se deshabilitaron Realtime, RLS o índices.


## Rediseño del panel administrativo — 1 de enero de 2027

- El usuario solicitó una renovación visual amplia con estética Matrix. Se reorganizó la navegación compartida, se incorporó orientación por sección y el tablero muestra accesos directos a Operaciones, Cambios y reembolsos, Usuarios y Publicidad sin consultas adicionales.
- Las métricas de infraestructura se agrupan en columnas adaptables; permanecen bajo demanda. Las tarjetas, controles, navegación y foco adoptan superficies oscuras y acentos verdes, con estados diferenciados y una variante clara. La navegación cambia a una grilla en tablet y móvil.
- Los datos, permisos, acciones y recargas administrativas existentes se conservan; no se modificó Supabase ni se alteraron las funciones de pago. Pendiente revisar el diseño real en los dos temas y tamaños con sesión administrativa y ejecutar nuevamente el build del usuario.


### Reorganización funcional del panel

- A pedido del usuario, la navegación se reorganizó en Inicio, Actividad, Cuentas y Finanzas; los nombres de las secciones describen mejor sus tareas. Las rutas, autorizaciones y recargas seguras se mantienen.
- El resumen prioriza accesos a tareas y coloca errores y advertencias antes de chequeos correctos; los valores siguen viniendo del mismo endpoint y no se agregan llamadas.
- La página de solicitudes agrupa cambios, solicitudes públicas y bajas en bandejas con pestañas y el estado textual real de cada carga. Sin JavaScript las tres bandejas permanecen visibles. No se cambiaron sus APIs ni acciones; las tres consultas originales siguen realizándose.
- Pendiente contrastar visualmente en escritorio y móvil con una cuenta administradora, incluidos estados de error, permisos, teclado y cifras reales, y ejecutar el build a cargo del usuario.

### Referencia básica de páginas públicas en producción

- El usuario autorizó comprobar el entorno de producción porque todavía no está en uso. Se realizaron solamente dos solicitudes GET anónimas a `/` y dos a `/comprar`, sin iniciar sesión ni crear operaciones o pagos. El 1 de enero a las 16:24 UTC respondieron HTTP 200 y anunciaron `content-encoding: br` y `cache-control: public, max-age=0, must-revalidate` para esas respuestas.
- Los tiempos aproximados hasta cabeceras fueron 1.334 y 186 ms para inicio y 285 y 194 ms para compra. Son solo cuatro mediciones de red, no p95 ni prueba de carga; pueden incluir conexión inicial y no demuestran rendimiento del backend autenticado. Los cuerpos se midieron descomprimidos por el cliente.
- El usuario indicó que acepta pruebas en producción. El guion k6 preparado previamente sigue restringido al puerto local de prueba; no se modificó ni ejecutó. Antes de cualquier ensayo concurrente debe definirse un protocolo de solo lectura, límites de carga, parada y costos; las pruebas de publicación y compra necesitan datos aislados y un simulador de pagos.
# Comprobación inicial con k6

El 1 de enero de 2027 se ejecutó una comprobación autorizada y de solo lectura
contra producción: un usuario virtual, cinco iteraciones y diez solicitudes a
las páginas públicas `/` y `/comprar`. No se usaron sesiones, compras ni pagos.
Las diez respuestas fueron HTTP 200, con 0 % de errores; mediana 993 ms,
p95 1,36 s y p99 1,46 s. Se recibieron 267 kB en 13,3 segundos. Con solo diez
solicitudes los percentiles son orientativos y no demuestran capacidad ni
simultaneidad. La prueba se detiene ante cualquier respuesta distinta de 200.

El script específico `scripts/k6/production-smoke.js` tiene destino y carga
fijos; no sustituye el ensayo aislado ni autoriza cargas altas o pagos reales.
El instalador oficial de k6 verificó el hash y se instaló k6 2.4.0 en Windows.

# Diseño del panel: pedidos e historiales

La vista de pedidos organiza el resumen, los filtros y el listado en zonas
separadas, sin cambiar las consultas ni la autorización. El menú incorpora
transiciones breves que se desactivan si el dispositivo solicita reducir el
movimiento. El historial de posventa limita su altura y permite desplazarse
con teclado sin descartar eventos. Se verificaron rutas y pruebas automáticas;
la comprobación visual autenticada queda pendiente por indisponibilidad del
acceso al navegador desde la herramienta.

# Bandeja administrativa de publicidad

La bandeja consulta diez publicidades por página y solicita una adicional para
detectar si hay página siguiente, con filtros de estado y búsqueda de firma o
código corto aplicados en el servidor. El orden usa fecha e ID para desempatar;
al modificarse registros entre consultas, la paginación por desplazamiento
puede repetir u omitir alguno temporalmente. No se calcula un total global.
Las retiradas tienen filtro propio. El listado conserva la revisión autorizada
y avisa si los comprobantes pertenecen a una muestra limitada de 500.

Las tarjetas muestran una vista pequeña, con carga diferida, y permiten abrir
la pieza completa. La miniatura usa el archivo original: el tamaño visual no
reduce por sí mismo los bytes transferidos. Para miles de firmas corresponde
medir la búsqueda por nombre y el coste de páginas profundas antes de decidir
índices o migrar a paginación por cursor; no se cambió SQL ni RLS. Se probaron
validación y construcción de filtros, rutas y contratos de autorización.
Quedan pendientes la prueba autenticada de las nuevas búsquedas contra datos
reales, la comprobación visual y el build por el usuario.

# Gestión administrativa de personas

La página ya no solicita la lista de usuarios al entrar sin una búsqueda ni
abre automáticamente una ficha. La consulta se inicia al pulsar Buscar; la ficha
se abre al elegir un resultado y permite volver. Los indicadores y auditoría
están plegados y se cargan junto con la búsqueda; los enlaces con parámetro de
búsqueda existente mantienen su comportamiento. Limpiar invalida respuestas en
vuelo y oculta la ficha. Se conservan permisos y controles del servidor.

El endpoint existente puede consultar muchas cuentas de Auth para búsquedas y
resúmenes; esta reorganización evita esa consulta inicial, pero no demuestra
que escale a miles de usuarios. Conviene medirlo y rediseñar su consulta en una
etapa específica. Se verificaron la selección y los contratos administrativos;
falta prueba visual y funcional autenticada y el build del usuario.

# Unificación de las secciones administrativas

Se revisaron las siete rutas administrativas. Mercado Pago organiza filtros y
resultados en un espacio de trabajo y presenta los intentos en un desplegable;
la verificación externa sigue siendo manual. Comisiones distingue el resumen,
el desglose y las operaciones dentro de la muestra informada. Las bandejas de
solicitudes públicas y bajas comparten superficies y controles visuales. Se
mantienen los enlaces, permisos y operaciones administrativas existentes.

Las siete rutas respondieron HTTP 200 en desarrollo y pasó la suite automática.
Estas comprobaciones no sustituyen la revisión visual autenticada ni las pruebas
funcionales de acciones sensibles. El usuario ejecuta el build final.

# Mediciones controladas de rendimiento — 1 de enero de 2027

Lighthouse 13.9.1 con Edge, una ejecución por página y dispositivo, en
producción anónima. Son métricas de laboratorio, no INP de usuarios reales:

| Página | Modo | Rendimiento | LCP | CLS | TTFB informado | Transferencia |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Inicio | móvil simulado | 90/100 | 3,0 s | 0 | 50 ms | 1.941 KiB |
| Comprar | móvil simulado | 67/100 | 7,8 s | 0,008 | 50 ms | 2.178 KiB |
| Inicio | escritorio | 92/100 | 1,3 s | 0 | 40 ms | 1.941 KiB |
| Comprar | escritorio | 88/100 | 0,6 s | 0,026 | 40 ms | 1.946 KiB |

En Comprar móvil, Lighthouse identificó como LCP la imagen del primer producto
destacado, con carga diferida y demora de descubrimiento. Se cambió localmente
la primera imagen para cargarla con prioridad; las demás permanecen diferidas.
El resultado anterior es del despliegue vigente, no mide este cambio local.
Debe repetirse tras compilar y desplegar, con varias mediciones comparables.
No se atribuyen automáticamente las diferencias entre corridas a código.

Con autorización del usuario se ejecutaron pruebas k6 de lectura anónima,
exclusivamente sobre `/` y `/comprar`, con pausas y parada por errores o
latencia. No hubo sesiones, compras ni pagos. Con hasta 10 usuarios virtuales
hubo 95 solicitudes, 0 % de errores, mediana 418 ms, p95 1,02 s y p99 1,24 s.
Con hasta 50 hubo 474 solicitudes, 0 % de errores, mediana 323 ms, p95 1,03 s
y p99 1,19 s. Con hasta 100 hubo 967 solicitudes, 0 % de errores, mediana
436 ms, p95 990 ms y p99 1,13 s. Cada rampa sostuvo el máximo solo diez segundos, con pausas de
dos segundos por usuario. No demuestra capacidad sostenida ni cubre APIs
autenticadas, escritura, checkout o Mercado Pago.
No se probó el punto de saturación ni las rampas de 500 y 1.000 usuarios.
Los guiones conservados añaden después de la medición una confirmación explícita
por variable de entorno para dificultar ejecuciones accidentales.

# Recursos observados en Lighthouse

En estas ejecuciones el encabezado animado transfirió aproximadamente 1.520 KiB
y la marca de portada 186 KiB; fueron los principales recursos visuales del
inicio. Son respuestas públicas medidas en una sesión de laboratorio, no
costos de transferencia de todos los usuarios. El encabezado animado fue
optimizado previamente y conserva la animación; nuevas reducciones requieren
verificación visual antes de sustituirlo.

Los informes JSON de las cuatro ejecuciones quedaron en la carpeta de trabajo
local, con nombres `lighthouse-home-mobile.json`,
`lighthouse-comprar-mobile.json`, `lighthouse-home-desktop.json` y
`lighthouse-comprar-desktop.json`. No se incorporan al repositorio.

# Auditoría de dependencias — 1 de enero de 2027

`pnpm audit --prod` sobre el lockfile del proyecto informó 48 avisos:
2 críticos, 22 altos, 18 moderados y 6 bajos. Son avisos sobre el árbol de
dependencias, no una demostración de que cada vulnerabilidad sea explotable.
Los críticos corresponden a Vite 8.3.4 y cross-spawn 7.0.6; `tar` 7.5.21
concentra muchos avisos altos. Vite es parte de la cadena de desarrollo:
durante la comprobación el servidor local escuchaba en ::1, no en todas las
interfaces. No exponerlo en la red mientras se revisa el aviso.

En una copia aislada con `pnpm-workspace.yaml`, la actualización puntual de
Vite a 8.4.6 y el override de cross-spawn a 7.1.2 dejó el informe en 0 críticos,
20 altos, 18 moderados y 6 bajos. Es una evaluación de resolución de lockfile,
no una instalación ni prueba de compatibilidad o build. No se aplicaron esas
versiones al proyecto ni se ha comprobado producción con ellas. La actualización
general de la primera prueba aislada omitió la configuración del workspace y no
es una comparación válida. Revisar los avisos restantes y probar cambios en
una copia completa antes de actualizar el lockfile real.

Posteriormente se instaló el candidato en una copia del código sin secretos ni
scripts de instalación y pasó la suite `node --test`. Aún falta el build a
cargo del usuario y validar en ejecución y despliegue; esta prueba no resuelve
los 20 avisos altos restantes. El proyecto original conserva su lockfile previo.

# Encabezados públicos de caché

Una comprobación HEAD de `/` y `/comprar` devolvió HTTP 200, Brotli y
`public, max-age=0, must-revalidate`. Para `/brand/header-animated.webp`
y `/theme-init.js` se observó la misma política de revalidación; el WebP mide
1.555.710 bytes. Un CSS versionado bajo `/_astro/` devolvió Brotli y
`public, max-age=31536000, immutable`. `x-vercel-cache: MISS` corresponde
solo a esas solicitudes y no demuestra la tasa global de caché. No se
modificaron políticas ni se aplicó caché pública a respuestas privadas.

# Compatibilidad de tar en la cadena de Vercel

La consulta al registro indica que `@mapbox/node-pre-gyp` 2.0.3 requiere
`tar ^7.4.0`, mientras numerosos avisos de tar identifican correcciones en
8.x. No se fuerza una versión mayor fuera de ese rango: requiere validar la
compatibilidad de la cadena de empaquetado o una actualización compatible del
proveedor. El hecho de que el aviso aparezca en el árbol no demuestra por sí
solo que un usuario de la web pueda explotar esa ruta.

# Control de secretos versionados

El escáner local `node scripts/audit-repository-secrets.mjs` terminó sin
hallazgos en los archivos versionados. Examina patrones y no garantiza que no
existan secretos con otros formatos ni revisa automáticamente todo el historial.

# Uso de Vercel compartido por el usuario

Captura del intervalo «últimos 30 días» (aproximadamente del 2 de diciembre de
2026 al 1 de enero de 2027, según el panel). Los límites son los que mostraba
esa pantalla y pueden variar; el intervalo visible no demuestra por sí solo el
ciclo de facturación ni identifica todos los proyectos incluidos.

| Métrica | Uso mostrado | Límite mostrado |
| --- | ---: | ---: |
| Fast Data Transfer | 909,65 MB | 100 GB |
| Fast Origin Transfer | 37,47 MB | 10 GB |
| CDN Requests | 21.739 | 1.000.000 |
| Function Invocations | 6.037 | 1.000.000 |
| Fluid Provisioned Memory | 2,9 GB-h | 360 GB-h |
| Fluid Active CPU | 7 min | 4 h |
| Deployment Storage | 1,2 GB | 10 GB |
| Functions Storage | 57,31 MB | 10 GB |
| Web Analytics Events | 822 | 50.000 |
| Speed Insights Events | 0 | 10.000 |

El panel muestra 46 builds completados y ninguno fallido en ese intervalo,
15 minutos de cola más compilación frente a 100 horas y 1 h 34 min de CPU de
build, cuya cuota no se mostró. La transferencia a usuarios es mayormente de
salida: 866,02 MB frente a 43,64 MB de entrada. El uso observado está por
debajo de los límites visibles, pero no equivale a una factura ni predice
consumo con tráfico real. El incremento de almacenamiento de despliegues
merece seguimiento; no se eliminaron despliegues ni se asumió su causa.
Speed Insights informó cero eventos, por lo que no aporta INP real en la muestra.
Las pruebas k6 y otras actividades de desarrollo pueden estar incluidas.

# Actualización puntual aplicada en el proyecto

Tras la confirmación del usuario de que los builds principal y aislado
finalizaron, se aplicaron el lockfile candidato y el override de cross-spawn.
Las versiones instaladas verificadas fueron Vite 8.4.6 y cross-spawn 7.1.2.
`pnpm install --frozen-lockfile` informó «Done», pero el proceso no cerró y se
interrumpió; posteriormente se comprobaron ambas versiones y pasó la suite
automática completa. La auditoría del lockfile informó 0 críticos, 20 altos,
18 moderados y 6 bajos. Esto no acredita ausencia de vulnerabilidades.

El usuario debe ejecutar un nuevo build del proyecto principal con estas
dependencias y verificar la aplicación antes del despliegue. Los avisos altos,
incluidos los de tar, requieren análisis y compatibilidad; no se forzó una
versión mayor fuera del rango declarado por su consumidor.

# Build del proyecto principal con dependencias actualizadas

El usuario informó que `pnpm run build` terminó en «Complete» en el proyecto
principal después de la actualización puntual. La suite automática también
había pasado. Esto valida la compilación, pero no sustituye una prueba del
despliegue ni elimina los avisos altos de dependencias registrados.

Las pruebas funcionales anteriores incluyeron el flujo de cambio de producto,
la baja y recuperación de una cuenta de prueba, validaciones de cobertura de
envío y ensayos SQL de concurrencia y reembolso con rollback. No deben
confundirse con las pruebas de carga: k6 solo ejercitó navegación pública y no
simuló compras, publicaciones o pagos simultáneos. Los ensayos aislados de
reembolso no demuestran por sí solos un reembolso real completo en Mercado Pago.



## Unificación visual del panel administrativo

Las siete páginas del administrador cargan admin-experience.css después de sus estilos específicos. La capa unifica tipografía, superficies, controles, estados, foco y animación en temas claro y oscuro; respeta movimiento reducido y mantiene los estados de advertencia y peligro. Los chequeos usan navegación por proceso y tarjetas adaptables, y los diálogos de usuarios reciben estilos propios sin afectar otras páginas. No cambia permisos ni operaciones.

Validación: las siete rutas respondieron HTTP 200 en una copia aislada y el CSS se analizó correctamente; las pruebas automatizadas del proyecto pasaron. Quedan pendientes el build en el proyecto principal y la revisión visual y funcional autenticada en escritorio, tablet y móvil.


### Tableros de Comisiones y Mercado Pago

Comisiones incorpora una visualización por orden de las diez operaciones más recientes disponibles de una sola moneda; conserva la advertencia de que la muestra no equivale a una liquidación. Las dos pantallas actualizan datos locales cada 90 segundos solo con la pestaña visible; la verificación externa de Mercado Pago permanece manual. La presentación incluye animaciones con soporte de movimiento reducido.

Comprobación: las rutas y módulos de ambas páginas respondieron en una copia aislada y las pruebas automatizadas pasaron. Falta verificar las pantallas autenticadas y el build del proyecto principal.


### Revisión visual integral del administrador

Se unifican superficies, navegación, tipografía, estados y movimiento en Resumen, Pedidos y entregas, Solicitudes y reclamos, Publicidad y firmas, Personas y accesos, Mercado Pago y Comisiones. Resumen prioriza el estado operativo; Personas muestra un gráfico neutro antes de cargar una muestra. Se conserva el significado de advertencias, el funcionamiento de filtros y acciones, el acceso autorizado y la preferencia de movimiento reducido.

Las siete rutas respondieron en una copia aislada y las pruebas automatizadas pasaron. Quedan pendientes el build del proyecto principal y la verificación visual y funcional autenticada en los distintos tamaños y temas.


### Corrección de distribución en Comisiones

Se separaron las áreas de actividad, distribución, detalle y operaciones; en pantallas angostas se apilan. Una prueba protege las áreas de escritorio y móvil. Las pruebas pasaron en copia aislada; pendiente revisión visual autenticada y build del proyecto principal.
