/* Resume cambios completos por unidad sin alterar el estado original de entrega. */
export function summarizeAdminExchange(items, cases) {
  const completed = new Map();
  for (const claim of cases ?? []) {
    if (claim.kind !== 'exchange' || claim.status !== 'completed') continue;
    const key = `${String(claim.order_id)}:${String(claim.order_item_id)}`;
    completed.set(key, (completed.get(key) ?? 0) + Math.max(0, Number(claim.quantity) || 0));
  }
  let total = 0;
  let exchanged = 0;
  for (const item of items ?? []) {
    const quantity = Math.max(0, Number(item.qty) || 0);
    const key = `${String(item.order_id)}:${String(item.id)}`;
    total += quantity;
    exchanged += Math.min(quantity, completed.get(key) ?? 0);
  }
  return { total, exchanged };
}
