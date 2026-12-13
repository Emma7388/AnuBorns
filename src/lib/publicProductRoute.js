/* Valida identificadores públicos y genera enlaces limpios al detalle de producto. */
const PRODUCT_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isPublicProductId = (value) => PRODUCT_UUID_PATTERN.test(String(value ?? "").trim());

export const getPublicProductHref = (value) => {
  const productId = String(value ?? "").trim();
  return isPublicProductId(productId) ? `/producto/${encodeURIComponent(productId)}` : "#";
};
