/* Construye el checkout con datos confiables del servidor y valida reglas comerciales antes de cobrar. */
import { cancelAbandonedCheckoutOrdersForProducts } from "./checkoutPendingOrders.js";
import { getShippingRateForLocation, normalizeProductLocations } from "./productLocation.js";
import { filterActiveAccountOwners } from "./accountVisibility.js";

export const sanitizeCheckoutItems = (items) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({
      product_id: String(item?.product_id ?? item?.id ?? "").trim(),
      qty: Math.floor(Number(item?.qty ?? item?.quantity ?? 1)),
    }))
    .filter((item) => item.product_id && item.qty >= 1 && item.qty <= 100);

/* Nota del comprador acotada para guardarla segura en payment_detail. */
export const sanitizeBuyerNote = (value) => {
  const note = String(value ?? "").trim();
  if (!note) return "";
  return note.slice(0, 500);
};

/* Normaliza métodos de entrega provenientes de Supabase o payloads antiguos. */
export const normalizeDeliveryMethods = (value) => {
  if (Array.isArray(value)) return value.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  return String(value ?? "")
    .split(/[,+]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
};

/* Lee grupos de envío por vendedor desde el payload validado por frontend. */
const parseRequestedShippingGroups = (shipping = {}) =>
  (Array.isArray(shipping?.groups) ? shipping.groups : [])
    .map((group) => ({
      providerKey: String(group?.provider_key ?? "").trim(),
      provider: String(group?.provider ?? "").trim(),
      address: String(group?.address ?? "").trim(),
      city: String(group?.city ?? "").trim(),
    }))
    .filter((group) => group.providerKey);

/* Encuentra productos de un vendedor por user_id o por nombre legacy. */
const getProviderGroupItems = (serverItems, providerKey) => {
  const providerUserId = providerKey.startsWith("id:") ? providerKey.slice(3) : "";
  return serverItems.filter((item) =>
    providerUserId
      ? item.provider_user_id === providerUserId
      : `name:${String(item.provider ?? "").trim().toLowerCase() || "n/a"}` === providerKey,
  );
};

/* Construye el contexto confiable del checkout desde datos del servidor. */
export const buildCheckoutContext = async (
  supabaseAdmin,
  { rawItems = [], shipping = {}, buyerId = "", expectedProviderUserId = "", requirePositivePrice = true } = {},
) => {
  if (!supabaseAdmin) {
    return { ok: false, status: 503, error: "Servicio no disponible." };
  }

  const items = sanitizeCheckoutItems(rawItems);
  if (items.length === 0) {
    return { ok: false, status: 400, error: "El carrito esta vacio." };
  }
  const requestedShippingGroups = parseRequestedShippingGroups(shipping);
  const shippingRequested = requestedShippingGroups.length > 0 || Boolean(shipping?.requested);
  const productIds = [...new Set(items.map((item) => item.product_id))];

  const cleanupResult = await cancelAbandonedCheckoutOrdersForProducts(supabaseAdmin, { productIds });
  if (!cleanupResult.ok) {
    return { ok: false, status: 500, error: "No se pudo validar la disponibilidad de los productos." };
  }

  /* Se vuelven a leer productos para ignorar precios/nombres enviados por el cliente. */
  const { data: products, error: productsError } = await supabaseAdmin
    .from("products")
    .select("id, title, description, price, currency, seller_name, contact, user_id, image_url, location, locations, shipping_rates, delivery_methods, stock, publication_type, publication_status, publication_expires_at")
    .in("id", productIds);

  if (productsError) {
    return { ok: false, status: 500, error: "No se pudieron validar los productos." };
  }

  // Comprobación complementaria: los vendedores inactivos no aceptan compras.
  // La reserva transaccional también debe comprobarlo bajo bloqueo.
  let activeProducts;
  try {
    activeProducts = await filterActiveAccountOwners(supabaseAdmin, products ?? []);
  } catch {
    return { ok: false, status: 503, error: "No se pudo validar la disponibilidad de los productos." };
  }
  const productsMap = new Map(activeProducts.map((product) => [String(product.id), product]));
  if (productsMap.size !== productIds.length) {
    return { ok: false, status: 400, error: "Hay productos invalidos o no disponibles." };
  }
  const unavailableIds = items.filter((item) => {
    const product = productsMap.get(item.product_id);
    if (!product || Number(product.stock ?? 0) < item.qty || product.publication_status !== "active") return true;
    return product.publication_type === "monthly"
      && (!product.publication_expires_at || Date.parse(product.publication_expires_at) <= Date.now());
  }).map((item) => item.product_id);
  if (unavailableIds.length > 0) {
    return { ok: false, status: 409, error: "No hay stock suficiente para completar la compra.", soldProductIds: unavailableIds };
  }

  /* Snapshot de items que se guardará en order_items y se enviará a MercadoPago. */
  const serverItems = items.map((item) => {
    const product = productsMap.get(item.product_id);
    const unitPrice = Number(product?.price ?? 0);
    const safePrice = Number.isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : 0;
    return {
      product_id: item.product_id,
      name: String(product?.title ?? "Producto"),
      description: String(product?.description ?? "").trim(),
      qty: item.qty,
      unit_price: safePrice,
      provider: String(product?.seller_name ?? "").trim(),
      provider_whatsapp: String(product?.contact ?? "").trim(),
      provider_user_id: String(product?.user_id ?? "").trim(),
      currency: String(product?.currency ?? "ARS").toUpperCase(),
      image: String(product?.image_url ?? "").trim(),
      location: String(product?.location ?? "").trim(),
      locations: normalizeProductLocations(product?.locations, product?.location),
      shipping_rates: product?.shipping_rates && typeof product.shipping_rates === "object" ? product.shipping_rates : {},
      delivery_methods: normalizeDeliveryMethods(product?.delivery_methods),
      publication_type: product?.publication_type === "monthly" ? "monthly" : "permanent",
    };
  });

  /* Reglas de integridad antes de crear orden/preferencia. */
  if (requirePositivePrice && serverItems.some((item) => item.unit_price <= 0)) {
    return { ok: false, status: 400, error: "Hay productos sin precio valido." };
  }

  const hasMixedCurrency = new Set(serverItems.map((item) => item.currency)).size > 1;
  if (hasMixedCurrency) {
    return { ok: false, status: 400, error: "No se puede comprar productos con distintas monedas." };
  }

  const hasOwnProducts = serverItems.some((item) => item.provider_user_id && item.provider_user_id === buyerId);
  if (hasOwnProducts) {
    return { ok: false, status: 400, error: "No podes comprar tus propios productos." };
  }

  const safeExpectedProviderUserId = String(expectedProviderUserId ?? "").trim();
  if (safeExpectedProviderUserId) {
    const hasUnexpectedProvider = serverItems.some(
      (item) => item.provider_user_id !== safeExpectedProviderUserId,
    );
    if (hasUnexpectedProvider) {
      return { ok: false, status: 400, error: "La compra incluye productos de otro vendedor." };
    }
  }

  const shippingOnlyItems = serverItems.filter(
    (item) => item.delivery_methods.includes("envio"),
  );
  if (shippingOnlyItems.length > 0 && !shippingRequested) {
    return { ok: false, status: 400, error: "Hay productos que requieren envio." };
  }
  if (
    shippingOnlyItems.length > 0 &&
    requestedShippingGroups.length > 0 &&
    shippingOnlyItems.some(
      (item) => !requestedShippingGroups.some((group) => getProviderGroupItems([item], group.providerKey).length > 0),
    )
  ) {
    return { ok: false, status: 400, error: "Falta solicitar el envio obligatorio de un producto." };
  }

  if (shippingRequested) {
    /* Compatibilidad con checkout viejo: envío único sin grupos por vendedor. */
    if (requestedShippingGroups.length === 0) {
      const allItemsSupportShipping = serverItems.every((item) => item.delivery_methods.includes("envio"));
      if (!allItemsSupportShipping) {
        return { ok: false, status: 400, error: "Hay productos que no aceptan envio." };
      }
      if (!String(shipping?.address ?? "").trim() || !String(shipping?.city ?? "").trim()) {
        return { ok: false, status: 400, error: "Faltan direccion y ciudad para el envio." };
      }
    }

    /* Validación por vendedor para compras multivendedor. */
    for (const group of requestedShippingGroups) {
      if (!group.address || !group.city) {
        return { ok: false, status: 400, error: "Faltan dirección y ciudad para un vendedor." };
      }
      const providerItems = getProviderGroupItems(serverItems, group.providerKey);
      if (providerItems.length === 0 || providerItems.some((item) => !item.delivery_methods.includes("envio"))) {
        return { ok: false, status: 400, error: "Hay productos que no aceptan envio." };
      }
    }
  }

  /* Totales finales derivados del servidor. */
  /* Una orden usa un destino por vendedor. Varios productos al mismo destino pagan un solo viaje: la tarifa mayor. */
  const resolvedShippingGroups = requestedShippingGroups.map((group) => {
    const providerItems = getProviderGroupItems(serverItems, group.providerKey);
    const rates = providerItems.map((item) =>
      getShippingRateForLocation(item.shipping_rates, item.locations, group.city, item.location),
    );
    if (rates.some((rate) => rate === null)) {
      return { ...group, valid: false, cost: 0 };
    }
    return { ...group, valid: true, cost: Math.max(...rates, 0) };
  });
  if (shippingRequested && resolvedShippingGroups.some((group) => !group.valid)) {
    return {
      ok: false,
      status: 400,
      error: "Uno de los productos no ofrece envío a la ciudad indicada.",
    };
  }

  const orderCurrency = serverItems[0]?.currency || "ARS";
  const shippingCost = resolvedShippingGroups.reduce((sum, group) => sum + group.cost, 0);
  const shippingProductIds = shippingRequested
    ? requestedShippingGroups.length > 0
      ? serverItems
          .filter((item) => requestedShippingGroups.some((group) => getProviderGroupItems([item], group.providerKey).length > 0))
          .map((item) => item.product_id)
      : serverItems.map((item) => item.product_id)
    : [];
  const productSubtotal = serverItems.reduce((sum, item) => sum + item.unit_price * item.qty, 0);
  const commissionableSubtotal = serverItems
    .filter((item) => item.publication_type === "permanent")
    .reduce((sum, item) => sum + item.unit_price * item.qty, 0);
  const totalAmount = productSubtotal + shippingCost;

  return {
    ok: true,
    items,
    serverItems,
    requestedShippingGroups,
    resolvedShippingGroups,
    shippingRequested,
    shippingCost,
    shippingProductIds,
    productSubtotal,
    commissionableSubtotal,
    totalAmount,
    orderCurrency,
  };
};
