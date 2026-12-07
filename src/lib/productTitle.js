/* Normaliza títulos sin alterar siglas, marcas ni mayúsculas intencionales. */
export const normalizeProductTitle = (value, max = 120) => {
  const title = String(value ?? "").trim().slice(0, max);
  if (!title || title !== title.toLocaleLowerCase("es-AR")) return title;
  return `${title.charAt(0).toLocaleUpperCase("es-AR")}${title.slice(1)}`;
};
