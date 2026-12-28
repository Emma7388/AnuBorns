/* Checkout Pro Orders: identificadores y cancelaciones del ciclo de publicidad. */
const API = 'https://api.mercadopago.com/v1/orders';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const advertisementOrderReference = (recordId) => UUID.test(String(recordId ?? '')) ? `advertisement_${recordId}` : '';

// El identificador local hace que cada reintento de creación use la misma clave.
export async function createAdvertisementOrder({ fetchImpl = fetch, token, recordId, brand, email, siteUrl }) {
  const reference = advertisementOrderReference(recordId);
  if (!token || !reference || !String(brand ?? '').trim() || !String(email ?? '').trim()) return { state: 'retry' };
  try {
    const origin = new URL(siteUrl);
    if (origin.protocol !== 'https:') return { state: 'retry' };
    const response = await fetchImpl(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': `advertisement-create-${recordId}` },
      body: JSON.stringify({ type: 'online', processing_mode: 'manual', total_amount: '5000.00', external_reference: reference,
        payer: { email }, items: [{ title: `Publicidad mensual: ${String(brand).trim()}`, quantity: 1, unit_price: '5000.00' }],
        config: { online: { success_url: `${origin.origin}/publicidad?status=approved&payment=${recordId}`, pending_url: `${origin.origin}/publicidad?status=pending&payment=${recordId}`, failure_url: `${origin.origin}/publicidad?status=rejected&payment=${recordId}`, auto_return: 'approved', retries: { allowed: true } } },
      }), signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { state: 'retry' };
    const order = await response.json();
    const checkout = new URL(order.checkout_url);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(order.id ?? '')) || classifyAdvertisementOrder(order, { recordId, orderId: order.id }) !== 'cancelable' || checkout.protocol !== 'https:' || !/(^|\.)mercadopago\.com\.ar$/i.test(checkout.hostname)) return { state: 'retry' };
    return { state: 'created', orderId: order.id, checkoutUrl: checkout.href };
  } catch { return { state: 'retry' }; }
}

// Recupera una orden si se perdió la respuesta de creación; cero resultados no prueban ausencia.
export async function findAdvertisementOrder({ fetchImpl = fetch, token, recordId, createdAt, now = Date.now() }) {
  const reference = advertisementOrderReference(recordId);
  const created = Date.parse(createdAt);
  if (!token || !reference || !Number.isFinite(created) || created >= now || now - created > 29 * 86400000) return { state: 'retry' };
  const params = new URLSearchParams({ begin_date: new Date(created - 60000).toISOString(), end_date: new Date(now).toISOString(), external_reference: reference, offset: '0', limit: '10' });
  try {
    const response = await fetchImpl(`${API}?${params}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { state: 'retry' };
    const payload = await response.json();
    if (!Array.isArray(payload?.data) || Number(payload?.paging?.total) !== 1 || payload.data.length !== 1) return { state: 'retry' };
    const order = payload.data[0];
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(order?.id ?? '')) || classifyAdvertisementOrder(order, { recordId, orderId: order.id }) === 'invalid') return { state: 'retry' };
    // La búsqueda puede no devolver el checkout; pedir el recurso completo.
    const detailResponse = await fetchImpl(`${API}/${encodeURIComponent(order.id)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    if (!detailResponse.ok) return { state: 'retry' };
    const detail = await detailResponse.json();
    const checkout = new URL(detail.checkout_url);
    if (classifyAdvertisementOrder(detail, { recordId, orderId: order.id }) === 'invalid' || checkout.protocol !== 'https:' || !/(^|\.)mercadopago\.com\.ar$/i.test(checkout.hostname)) return { state: 'retry' };
    return { state: 'found', orderId: order.id, checkoutUrl: checkout.href, order: detail };
  } catch { return { state: 'retry' }; }
}

// Verificar los datos de la orden obtenida del proveedor antes de modificar el ciclo.
export function classifyAdvertisementOrder(order, { recordId, orderId } = {}) {
  const reference = advertisementOrderReference(recordId);
  if (!reference || !orderId || String(order?.id ?? '') !== String(orderId) || order?.external_reference !== reference || Number(order?.total_amount) !== 5000 || order?.currency !== 'ARS') return 'invalid';
  if (order.status === 'canceled') return 'canceled';
  if (order.status === 'processed' && order.status_detail === 'accredited') return 'approved';
  if (order.status === 'refunded') return 'refunded';
  if (['created', 'action_required'].includes(order.status)) return 'cancelable';
  if (order.status === 'processing') return 'pending';
  if (order.status === 'failed') return 'failed';
  // No confirmar estados desconocidos ni reembolsos parciales sin conciliación.
  return 'review';
}

// La clave estable permite reintentar el cierre aun cuando se pierda una respuesta.
export async function cancelAdvertisementOrder({ fetchImpl = fetch, token, recordId, orderId }) {
  if (!token || !advertisementOrderReference(recordId) || !/^[A-Za-z0-9_-]{1,128}$/.test(String(orderId ?? ''))) return { state: 'retry' };
  const url = `${API}/${encodeURIComponent(orderId)}`;
  const request = async (target, options = {}) => {
    const response = await fetchImpl(target, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers ?? {}) }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('provider_unavailable');
    return response.json();
  };
  try {
    let order = await request(url);
    let state = classifyAdvertisementOrder(order, { recordId, orderId });
    if (state === 'cancelable') {
      await request(`${url}/cancel`, { method: 'POST', headers: { 'X-Idempotency-Key': `advertisement-cancel-${recordId}` } });
      order = await request(url);
      state = classifyAdvertisementOrder(order, { recordId, orderId });
    }
    return ['invalid', 'cancelable', 'review'].includes(state) ? { state: 'retry' } : { state, order };
  } catch { return { state: 'retry' }; }
}

// El webhook solo procesa órdenes vinculadas al comprobante guardado previamente.
export async function applyAdvertisementOrder(admin, order, { confirmedByWebhook = false } = {}) {
  const reference = String(order?.external_reference ?? '');
  if (!reference.startsWith('advertisement_')) return { handled: false };
  const recordId = reference.slice('advertisement_'.length);
  if (!advertisementOrderReference(recordId) || reference !== advertisementOrderReference(recordId)) return { handled: true, ok: false };
  const { data: record, error } = await admin.from('advertisement_payments').select('id,mp_order_id,checkout_kind').eq('id', recordId).maybeSingle();
  if (error || !record || record.checkout_kind !== 'order' || !record.mp_order_id) return { handled: true, ok: false };
  const state = classifyAdvertisementOrder(order, { recordId, orderId: record.mp_order_id });
  if (['invalid', 'review'].includes(state)) return { handled: true, ok: false };
  // No habilitar un ciclo pagado antes de recibir la notificación firmada.
  if (['approved', 'refunded', 'failed'].includes(state) && !confirmedByWebhook) return { handled: true, ok: true, status: 'verification_pending' };
  const { data, error: rpcError } = await admin.rpc('apply_advertisement_order', {
    p_record_id: recordId, p_order_id: record.mp_order_id, p_state: state === 'cancelable' ? 'pending' : state,
    p_amount: Number(order.total_amount), p_currency: order.currency,
  });
  return { handled: true, ok: !rpcError && data?.ok === true, status: data?.status ?? null };
}
