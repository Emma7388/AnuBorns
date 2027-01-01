# Carga controlada: navegación pública

Este ensayo es solo una base de lectura. No crea usuarios, publicaciones, pedidos ni pagos, y no mide por sí solo la capacidad de compra o de producción. Las pruebas de esos flujos requieren un entorno ficticio y un simulador de Mercado Pago que todavía no están preparados.

**No ejecutar contra producción ni contra un servidor local conectado al Supabase real.** El guion solo acepta HTTP en `localhost`, `127.0.0.1` o `[::1]`, puerto `54399`, y exige la confirmación `ISOLATED_TEST_BACKEND=YES`. Estas barreras no comprueban por sí solas que la base sea ficticia: quien lo ejecute debe verificarlo antes. No permite especificar un dominio remoto, credenciales ni rutas de pago.

k6 debe instalarse desde su distribución oficial; no se instala automáticamente en el proyecto. Con un Astro aislado y datos ficticios ya verificados, desde PowerShell:

```powershell
$env:TARGET_BASE_URL = 'http://localhost:54399'
$env:ISOLATED_TEST_BACKEND = 'YES'
$env:TEST_VUS = '1'
k6 run scripts/k6/public-navigation.js
```

Comenzar con 1 usuario y observar errores y recursos; luego aumentar manualmente a 10, 50, 100, 500 y 1000 solo si el entorno y sus límites lo permiten. El resumen de k6 incluye duración de solicitudes, p95, p99, número de solicitudes y fallas; registrar también CPU, memoria, conexiones y ancho de banda del entorno de prueba. No interpretar los resultados de este ensayo como capacidad total de producción ni como prueba de checkout.
