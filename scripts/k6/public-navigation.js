// Ensayo de navegación anónima exclusivamente en un entorno local aislado.
// No crea cuentas, pedidos, preferencias ni solicitudes de pago.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { validateLoadTestSettings } from './guard.js';

const target = String(__ENV.TARGET_BASE_URL || '');

// El proceso local también debe estar conectado a una base ficticia; el puerto
// y la confirmación reducen errores, pero no pueden demostrar ese aislamiento.
const virtualUsers = validateLoadTestSettings({
  target, isolation: __ENV.ISOLATED_TEST_BACKEND, users: __ENV.TEST_VUS,
});

export const options = {
  scenarios: {
    public_navigation: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: virtualUsers },
        { duration: '30s', target: virtualUsers },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
};

// No seguir redirecciones para detectar configuraciones inesperadas del entorno.
export default function () {
  for (const path of ['/', '/comprar']) {
    const response = http.get(`${target}${path}`, { redirects: 0, tags: { page: path } });
    check(response, { 'página pública disponible': (result) => result.status === 200 });
  }
  sleep(1);
}
