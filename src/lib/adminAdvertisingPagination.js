/* Valida y prepara filtros acotados para la bandeja administrativa. */
const ALLOWED = new Set(["all", "pending_review", "approved", "paid_pending_material", "awaiting_payment", "rejected", "expired", "draft", "cancelled", "retired"]);
export const ADVERTISING_PAGE_SIZE = 10;

export function parseAdvertisingPage(params) {
  const rawPage = params.get("page") ?? "1";
  const status = params.get("status") ?? "all";
  const search = (params.get("search") ?? "").trim().replace(/\s+/gu, " ");
  if (!/^[1-9][0-9]{0,4}$/.test(rawPage) || !ALLOWED.has(status)) return null;
  // Aceptar nombre sencillo o código: nunca interpolar expresiones de filtros.
  if (search && (!/^[\p{L}\p{N} '\-]{2,60}$/u.test(search))) return null;
  return { page: Number(rawPage), status, search };
}

// La consulta usa únicamente valores de una lista cerrada y fechas generadas en el servidor.
export function applyAdvertisingPage(query, { page, status, search = "" }, withArchive, nowIso) {
  if (status === "retired") query = query.not("archived_at", "is", null);
  else if (status === "expired") query = query.or(`status.eq.expired,and(status.eq.approved,expires_at.lte.${nowIso})`);
  else if (status === "approved") query = query.eq("status", "approved").or(`expires_at.is.null,expires_at.gt.${nowIso}`);
  else if (status !== "all") query = query.eq("status", status);
  if (status !== "all" && status !== "retired" && withArchive) query = query.is("archived_at", null);
  if (/^[0-9a-f]{8}$/i.test(search)) {
    const prefix = search.toLowerCase();
    query = query.gte("id", `${prefix}-0000-0000-0000-000000000000`)
      .lte("id", `${prefix}-ffff-ffff-ffff-ffffffffffff`);
  } else if (search) query = query.ilike("brand_name", `%${search}%`);
  // El id desempata las fechas; se pide uno adicional para saber si hay otra página.
  return query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * ADVERTISING_PAGE_SIZE, page * ADVERTISING_PAGE_SIZE);
}
