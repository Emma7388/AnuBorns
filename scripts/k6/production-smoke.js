// Comprobación anónima, limitada y de solo lectura de dos páginas públicas.
// No usar datos de usuarios, iniciar sesión ni abrir operaciones de pago.
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

const baseUrl = 'https://anuborns.vercel.app';

export const options = {
  scenarios: {
    lectura_publica: { executor: 'shared-iterations', vus: 1, iterations: 5, maxDuration: '40s' },
  },
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '1s' }],
  },
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  // Cada iteración realiza solo dos lecturas y deja un segundo de pausa.
  for (const path of ['/', '/comprar']) {
    const response = http.get(`${baseUrl}${path}`, { redirects: 0, timeout: '10s', tags: { page: path } });
    check(response, { 'página disponible': (result) => result.status === 200 });
    if (response.status !== 200) exec.test.abort('Se detuvo ante una respuesta inesperada.');
  }
  sleep(1);
}
