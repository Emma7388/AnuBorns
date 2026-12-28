/* Reglas comunes del circuito de cambios y devoluciones; no ejecutan cobros. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ITEM_ID = /^[1-9][0-9]{0,18}$/;
const TYPES = new Set(["exchange", "refund"]);

/* Las notas se comparten entre comprador, vendedor y administración. */
export function validateAfterSalesNote(value) {
  if (typeof value !== "string") return { ok: false, error: "Escribí un mensaje válido." };
  const note = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (note.length < 5 || note.length > 1000) return { ok: false, error: "Escribí entre 5 y 1000 caracteres." };
  return { ok: true, value: note };
}

/* Normaliza y valida la solicitud sin aceptar datos del pago desde el navegador. */
export function validateAfterSalesRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "La solicitud no es válida." };
  const orderId = typeof input.orderId === "string" ? input.orderId.trim() : "";
  const itemId = typeof input.itemId === "string" ? input.itemId.trim() : "";
  const type = typeof input.type === "string" ? input.type.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  const quantity = input.quantity;
  if (!UUID.test(orderId) || !ITEM_ID.test(itemId) || BigInt(itemId) > 9223372036854775807n) {
    return { ok: false, error: "La compra o el producto no son válidos." };
  }
  if (!TYPES.has(type)) return { ok: false, error: "Elegí cambio o reembolso." };
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) return { ok: false, error: "La cantidad no es válida." };
  if (reason.length < 5 || reason.length > 1000) return { ok: false, error: "Describí el motivo con entre 5 y 1000 caracteres." };
  return { ok: true, value: { orderId, itemId, type, reason, quantity } };
}

/* La decisión de stock se toma expresamente y nunca se deduce de un reembolso. */
export function validateReturnedStockDecision(input) {
  if (!input || typeof input !== "object" || !["restock", "do_not_restock"].includes(input.decision)) {
    return { ok: false, error: "Elegí si el producto recibido vuelve al stock." };
  }
  if (input.received !== true) return { ok: false, error: "Confirmá que recibiste el producto antes de decidir su stock." };
  return { ok: true, value: { decision: input.decision } };
}
