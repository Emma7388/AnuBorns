/* Oculta filas de cuentas inactivas sin exponer el estado privado al navegador. */
export async function filterActiveAccountOwners(admin, rows = []) {
  const entries = Array.isArray(rows) ? rows : [];
  if (process.env.ACCOUNT_LIFECYCLE_ENABLED !== 'true' || entries.length === 0) return entries;
  if (!admin) throw Error('account_lifecycle_unavailable');
  const ids = [...new Set(entries.map(row => String(row?.user_id ?? '').trim()).filter(Boolean))];
  const inactive = new Set();
  // Agrupar consultas evita URLs excesivas y límites de filas del proveedor.
  for (let start = 0; start < ids.length; start += 100) {
    const { data, error } = await admin.from('account_lifecycle').select('user_id').eq('status','inactive').in('user_id',ids.slice(start,start+100));
    if (error || !Array.isArray(data)) throw Error('account_lifecycle_unavailable');
    for (const row of data) inactive.add(String(row?.user_id ?? '').trim());
  }
  // Sin propietario verificable no se presenta como publicación pública.
  return entries.filter(row => { const id=String(row?.user_id ?? '').trim(); return Boolean(id) && !inactive.has(id); });
}
