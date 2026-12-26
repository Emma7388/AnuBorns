# Inventario de consultas del SQL Editor

La herramienta `scripts/inventory-supabase-snippets.mjs` consulta la Management API de Supabase con GET, compara los SQL guardados con los archivos de `docs/` y produce un informe de metadatos en `tmp/`. No ejecuta consultas ni modifica o elimina snippets.

## Credencial

Crear en Supabase un token personal temporal y limitado con permiso **SQL snippets (account-wide): Read only**. Este permiso es de alcance de cuenta: la herramienta filtra por la referencia del proyecto, pero el token puede leer snippets permitidos de la cuenta. No usar una clave de proyecto, un token con acceso completo, ni compartirlo por chat.

## Uso

Desde la raiz del proyecto:

```powershell
node scripts/inventory-supabase-snippets.mjs REFERENCIA_DEL_PROYECTO
```

Pegar el token cuando se solicite; la terminal no lo muestra. El token solo vive en memoria durante el proceso. Revocar el token temporal al terminar.

El informe se guarda en `tmp/`, que el proyecto ignora en Git. No contiene el SQL remoto ni el token, pero sus nombres y fechas pueden ser datos privados; revisarlo antes de compartirlo.

Cada entrada incluye el ID, el nombre actual, los archivos locales que coinciden exactamente y los IDs de consultas con contenido identico. La comparacion normaliza saltos de linea y espacios exteriores; no infiere equivalencias ni omite comentarios. Una consulta sin coincidencia se revisa manualmente. No se renombra ni se elimina nada automaticamente.

La herramienta aun requiere una prueba con acceso autorizado a Supabase; los casos de comparacion local se verificaron con datos ficticios.
