// Lectura pública autorizada: rampa corta hasta 50 usuarios, sin operaciones.
import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
// Se agregó esta confirmación tras el ensayo para evitar ejecuciones accidentales.
if (__ENV.CONFIRM_PRODUCTION_READONLY !== 'YES') throw new Error('Confirmá explícitamente la prueba pública de producción.');
const target = 'https://anuborns.vercel.app';
export const options = {
  scenarios: { public_pages: {
    executor: 'ramping-vus', startVUs: 1,
    stages: [{ duration: '10s', target: 10 }, { duration: '15s', target: 50 }, { duration: '10s', target: 50 }, { duration: '5s', target: 0 }],
    gracefulRampDown: '5s',
  } },
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.03', abortOnFail: true, delayAbortEval: '3s' }],
    http_req_duration: [{ threshold: 'p(95)<5000', abortOnFail: true, delayAbortEval: '10s' }],
  },
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const response = http.get(`${target}${__ITER % 2 === 0 ? '/' : '/comprar'}`, {
    redirects: 0, timeout: '8s', tags: { route: __ITER % 2 === 0 ? 'home' : 'comprar' },
  });
  check(response, { 'respuesta correcta': (result) => result.status === 200 });
  if (response.status === 429 || response.status === 503) exec.test.abort('Servicio solicitó reducir carga.');
  sleep(2);
}
