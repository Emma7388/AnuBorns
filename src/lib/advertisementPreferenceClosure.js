/* Consulta y cierra una preferencia antes de considerar abandonado un checkout. */
import { classifyAdvertisementPayments } from './advertisementPaymentSearch.js';

// Nunca transforma una respuesta incierta de Mercado Pago en un pago cancelado.
export async function verifyClosedAdvertisementPreference({ fetchImpl = fetch, accessToken, preferenceId, reference, now = Date.now() }) {
  if (!accessToken || !preferenceId || !reference) return { state: 'retry' };
  const headers = { Authorization: `Bearer ${accessToken}` };
  const preferenceUrl = `https://api.mercadopago.com/checkout/preferences/${encodeURIComponent(preferenceId)}`;
  const read = async (url, options = {}) => {
    const response = await fetchImpl(url, { ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('provider_unavailable');
    return response.json();
  };
  try {
    let preference = await read(preferenceUrl);
    if (String(preference.id) !== String(preferenceId) || preference.external_reference !== reference) return { state: 'retry' };
    if (preference.preference_expired !== true) {
      // Si no se puede demostrar la vigencia anterior, se deja el intento abierto.
      const created = Date.parse(preference.date_created);
      if (!Number.isFinite(created) || created >= now - 2000) return { state: 'retry' };
      await read(preferenceUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expires: true, expiration_date_from: new Date(created).toISOString(), expiration_date_to: new Date(now - 1000).toISOString() }),
      });
      // Confirmar el estado efectivo, no solo la respuesta del PUT.
      preference = await read(preferenceUrl);
      if (String(preference.id) !== String(preferenceId) || preference.external_reference !== reference || preference.preference_expired !== true) return { state: 'retry' };
    }
    const url = `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(reference)}&sort=date_created&criteria=desc`;
    const payload = await read(url);
    // Si falta paginación, una lista vacía no demuestra que no existan pagos.
    if (!Array.isArray(payload?.results) || !Number.isSafeInteger(payload?.paging?.total) || payload.paging.total !== payload.results.length) return { state: 'retry' };
    const search = classifyAdvertisementPayments(payload, reference);
    if (search.payments.some((payment) => ['approved', 'refunded', 'charged_back'].includes(payment.status))) return { state: 'payment_found', payments: search.payments };
    if (!search.mayResume) return { state: 'retry', payments: search.payments };
    return { state: 'closed', payments: search.payments };
  } catch {
    return { state: 'retry' };
  }
}
