# Retiro de publicidades

El retiro oculta la publicidad y conserva sus comprobantes. Un pago de Mercado Pago ya iniciado no se cancela ni se reembolsa automáticamente; un pago tardío sigue registrándose y requiere revisión administrativa.

El código conserva compatibilidad mientras falte la columna de retiro; la opción se habilita al instalar la migración. Primero verificar y desplegar el código compatible; luego ejecutar docs/supabase-advertisement-archive.sql de forma coordinada. El ensayo docs/supabase-advertisement-archive-dry-run.sql usa datos ficticios y termina en ROLLBACK. No retirar publicidades reales desde una versión nueva mientras producción aún use la versión anterior que no filtra retiradas.

Pruebas: autorización, duplicación, pago tardío, retiro durante revisión y permisos con datos simulados. La compatibilidad y la operación real requieren verificación tras instalar y desplegar.
