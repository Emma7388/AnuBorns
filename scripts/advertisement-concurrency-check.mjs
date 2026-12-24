// Prueba paralela limitada a las dos RPC sin argumentos del esquema ficticio.
// La URL y la clave se leen del entorno y nunca se imprimen ni se guardan.
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno local.");
  process.exitCode = 1;
} else {
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    // Iniciar A y después B en conexiones HTTP independientes; el tiempo medido
    // por PostgreSQL confirma si B encontró el bloqueo antes del commit de A.
    const first = Promise.resolve(supabase.rpc("ab_adv_trial_hold_and_reserve"));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const second = Promise.resolve(supabase.rpc("ab_adv_trial_competing_reservation"));
    const [a, b] = await Promise.all([first, second]);
    if (a.error || b.error) {
      console.error("No se completaron ambas solicitudes de prueba; revisá que las RPC de ensayo estén instaladas.");
      // Mostrar sólo estado y código acotados: nunca imprimir URL, claves ni respuestas completas.
      const diagnostic = (response) => ({
        estado_http: Number.isInteger(response.status) ? response.status : null,
        codigo: /^[A-Za-z0-9_]{1,32}$/.test(String(response.error?.code ?? "")) ? response.error.code : null,
      });
      console.error(JSON.stringify({ solicitud_a: diagnostic(a), solicitud_b: diagnostic(b) }, null, 2));
      process.exitCode = 1;
    } else {
      const passed = a.data === "reserved" && b.data?.result === "advertisement_not_payable" && Number(b.data?.wait_seconds) >= 1;
      console.log(JSON.stringify({ reserva_a: a.data, resultado_b: b.data?.result, espera_segundos: b.data?.wait_seconds, concurrencia_confirmada: passed }, null, 2));
      if (!passed) process.exitCode = 1;
    }
  } catch {
    console.error("No se pudo conectar con el servicio de pruebas.");
    process.exitCode = 1;
  }
}
