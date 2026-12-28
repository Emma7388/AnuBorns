/* Consulta la orden comercial para evitar cerrar un reembolso con pagos adicionales. */
import { safePaymentId, validateRefundConfirmation } from './afterSalesRefundValidation.js';

export async function verifyRefundMerchantOrder({ order, payment, tokens, fetchImpl = fetch }) {
  const id = safePaymentId(payment?.order?.id);
  if (!id || typeof fetchImpl !== 'function') return false;
  // Probar solo credenciales del servidor y no exponerlas en respuestas ni registros.
  const unique = [...new Set((tokens ?? []).map(value => String(value ?? '').trim()).filter(Boolean))];
  for (const token of unique) {
    try {
      const response = await fetchImpl(`https://api.mercadopago.com/merchant_orders/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) continue;
      const merchantOrder = await response.json();
      if (safePaymentId(merchantOrder?.id) !== id) continue;
      if (validateRefundConfirmation({ order, payment, merchantOrder })) return true;
    } catch {
      // Un fallo de red deja el reembolso pendiente de conciliación.
    }
  }
  return false;
}
