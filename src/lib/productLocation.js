/* Normaliza la cobertura geográfica permitida y resuelve coincidencias de filtros por ciudad. */
export const ALL_PRODUCT_LOCATIONS = "TODAS";

export const PRODUCT_LOCATION_OPTIONS = [
  { value: "CAMPANA", label: "Campana" },
  { value: "ZARATE", label: "Zárate" },
  { value: "LIMA", label: "Lima" },
];

const normalizeLocation = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();

export const PRODUCT_LOCATION_VALUES = PRODUCT_LOCATION_OPTIONS.map((option) => option.value);

export const normalizeProductLocation = (value) => {
  const normalized = normalizeLocation(value);
  if (normalized === ALL_PRODUCT_LOCATIONS) return normalized;
  return PRODUCT_LOCATION_OPTIONS.some((option) => option.value === normalized) ? normalized : "";
};

/* Convierte una ciudad admitida al texto que guardan los perfiles. */
export const normalizeProfileCity = (value) =>
  PRODUCT_LOCATION_OPTIONS.find((option) => option.value === normalizeProductLocation(value))?.label ?? "";

/* Soporta la cobertura múltiple sin romper publicaciones creadas con location legado. */
export const normalizeProductLocations = (value, fallback = "") => {
  const values = (Array.isArray(value) ? value : [value])
    .flatMap((item) => String(item ?? "").split(","))
    .map(normalizeLocation)
    .filter((item) => PRODUCT_LOCATION_VALUES.includes(item));
  const unique = [...new Set(values)];
  if (unique.length > 0) return unique;
  const legacy = normalizeProductLocation(fallback);
  if (legacy === ALL_PRODUCT_LOCATIONS) return [...PRODUCT_LOCATION_VALUES];
  return legacy ? [legacy] : [];
};

export const formatProductLocations = (value, fallbackLocation = "", fallback = "Sin especificar") => {
  const locations = normalizeProductLocations(value, fallbackLocation);
  if (locations.length === 0) return fallback;
  return PRODUCT_LOCATION_OPTIONS
    .filter((option) => locations.includes(option.value))
    .map((option) => option.label)
    .join(", ");
};

/* "Todas" se transforma a las tres ciudades para que el servidor cobre de forma determinista. */
export const normalizeShippingRates = (value, locations = []) => {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const coverage = normalizeProductLocations(locations);
  // Solo una cifra explícita puede representar un envío gratis; un campo vacío no.
  const parseRate = (rate) => {
    if ((typeof rate !== "number" && typeof rate !== "string") || (typeof rate === "string" && !rate.trim())) return NaN;
    return Number(rate);
  };
  const shared = parseRate(input[ALL_PRODUCT_LOCATIONS]);
  return Object.fromEntries(coverage.flatMap((location) => {
    const direct = parseRate(input[location]);
    const amount = Number.isFinite(direct) ? direct : shared;
    return Number.isFinite(amount) && amount >= 0 && amount <= 5000
      ? [[location, Math.round(amount * 100) / 100]]
      : [];
  }));
};

/* Devuelve null si el envío no cubre la ciudad indicada. */
export const getShippingRateForLocation = (shippingRates, locations, city, fallbackLocation = "") => {
  const destination = normalizeLocation(city);
  const coverage = normalizeProductLocations(locations, fallbackLocation);
  if (!destination || !coverage.includes(destination)) return null;
  const amount = Number(normalizeShippingRates(shippingRates, coverage)[destination]);
  return Number.isFinite(amount) ? amount : null;
};

export const formatProductLocation = (value, fallback = "Sin especificar") => {
  const normalized = normalizeLocation(value);
  if (!normalized) return fallback;
  if (normalized === ALL_PRODUCT_LOCATIONS) {
    return PRODUCT_LOCATION_OPTIONS.map((item) => item.label).join(", ");
  }
  return PRODUCT_LOCATION_OPTIONS.find((item) => item.value === normalized)?.label ?? String(value).trim();
};

export const productMatchesLocation = (productLocation, requestedLocation) => {
  const requested = normalizeLocation(requestedLocation);
  if (!requested) return true;
  if (Array.isArray(productLocation)) return normalizeProductLocations(productLocation).includes(requested);
  const product = normalizeLocation(productLocation);
  return product === ALL_PRODUCT_LOCATIONS || product === requested;
};
