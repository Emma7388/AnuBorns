/* Construye enlaces públicos legibles de proveedores sin usar parámetros internos. */
const PROVIDER_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROUTE_SEPARATOR = "--";

const toSlug = (value) => String(value ?? "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 64);

export const isPublicProviderId = (value) => PROVIDER_UUID_PATTERN.test(String(value ?? "").trim());

/* Acepta tanto los enlaces históricos con UUID solo como la ruta legible nueva. */
export const getProviderIdFromRouteParam = (value) => {
  const raw = String(value ?? "").trim();
  if (isPublicProviderId(raw)) return raw;
  const separatorIndex = raw.lastIndexOf(ROUTE_SEPARATOR);
  const candidate = separatorIndex >= 0 ? raw.slice(separatorIndex + ROUTE_SEPARATOR.length) : "";
  return isPublicProviderId(candidate) ? candidate : "";
};

export const getPublicProviderHref = (userId, displayName = "") => {
  const safeUserId = String(userId ?? "").trim();
  if (!isPublicProviderId(safeUserId)) return "#";
  const slug = toSlug(displayName) || "proveedor";
  return `/proveedor-publico/${encodeURIComponent(`${slug}${ROUTE_SEPARATOR}${safeUserId}`)}`;
};
