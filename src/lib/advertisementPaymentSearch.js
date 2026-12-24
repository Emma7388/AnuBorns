/* Clasifica resultados de Mercado Pago sin tomar decisiones desde el navegador. */
export const classifyAdvertisementPayments = (payload, reference) => {
  if (!Array.isArray(payload?.results)) throw new Error("invalid_payment_search");
  const total = Number(payload.paging?.total ?? payload.results.length);
  if (!Number.isFinite(total) || total > payload.results.length || payload.results.some((item) => item?.external_reference !== reference || !item?.id || !item?.status)) {
    throw new Error("incomplete_payment_search");
  }
  // Registrar primero los intentos finalizados y dejar aprobaciones para el final.
  const weight = (item) => item.status === "approved" ? 2 : ["rejected", "cancelled"].includes(item.status) ? 0 : 1;
  const payments = [...payload.results].sort((a, b) => weight(a) - weight(b));
  return {
    payments,
    // Sólo una lista vacía o exclusivamente rechazada/cancelada permite retomar.
    mayResume: payments.every((item) => ["rejected", "cancelled"].includes(item.status)),
    latest: payments.at(-1) ?? null,
  };
};
