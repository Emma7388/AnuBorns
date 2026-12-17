/* Normaliza los datos editables de una publicidad sin aceptar estados ni fechas. */
const cleanText = (value, maxLength) => String(value ?? "")
  .replace(/[\u0000-\u001f\u007f]/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, maxLength);

export const sanitizeAdvertisementInput = (input = {}, { partial = false } = {}) => {
  const value = input && typeof input === "object" ? input : {};
  const data = {};
  const errors = [];

  if (!partial || Object.hasOwn(value, "brand_name")) {
    const brandName = cleanText(value.brand_name, 80);
    if (brandName.length < 2) errors.push("Indicá el nombre de la firma (mínimo 2 caracteres).");
    else data.brand_name = brandName;
  }

  if (!partial || Object.hasOwn(value, "link_to_catalog")) {
    data.link_to_catalog = value.link_to_catalog === true;
  }

  return { ok: errors.length === 0, errors, data };
};

