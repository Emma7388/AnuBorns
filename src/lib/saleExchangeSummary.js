/* Agrupa cantidades por compra y producto para no cerrar unidades sin cambio. */
export function summarizeExchanges(items, cases) {
  const completed = new Map();
  for (const claim of cases) {
    const key = `${claim.order_id}:${claim.order_item_id}`;
    completed.set(key, (completed.get(key) ?? 0) + Math.max(0, Number(claim.quantity) || 0));
  }
  const groups = new Map();
  for (const row of items) {
    const key = `${row.order_id}:${row.product_id}`;
    const group = groups.get(key) ?? { total: 0, exchanged: 0 };
    const qty = Math.max(0, Number(row.qty) || 0);
    group.total += qty;
    group.exchanged += Math.min(qty, completed.get(`${row.order_id}:${row.id}`) ?? 0);
    groups.set(key, group);
  }
  return groups;
}
