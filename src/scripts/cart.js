/* Interfaz del carrito: render, acciones y navegación. */
import { supabase } from "../lib/supabaseClient";
import { getCart, removeFromCart, updateQuantity } from "../lib/cart";
import { getPublicProductHref } from "../lib/publicProductRoute.js";
import { fetchUserProfile } from "../lib/userProfile";
import { getShippingRateForLocation } from "../lib/productLocation";
import {
  clearUnavailableProviderShippingPreferences,
  clearShippingPreference,
  getProviderShippingPreference,
  itemRequiresShipping,
  itemSupportsShipping,
  setProviderShippingPreference,
} from "../lib/shippingPreference";

let pendingRemoveProductId = "";
let lastRemoveModalTrigger = null;
let profileAddressLoaded = false;
let profileShippingAddress = "";
let profileShippingCity = "";
let cartRenderVersion = 0;

const getCartDom = () => ({
  itemsWrap: document.getElementById("cart-items"),
  emptyState: document.getElementById("cart-empty"),
  totalLabel: document.getElementById("cart-total"),
  clearButton: document.getElementById("cart-clear"),
  checkoutButton: document.getElementById("cart-checkout"),
  feedback: document.getElementById("cart-feedback"),
  removeModal: document.getElementById("cart-remove-modal"),
  removeModalClose: document.querySelector("[data-cart-modal-close]"),
  removeModalCancel: document.querySelector("[data-cart-modal-cancel]"),
  removeModalConfirm: document.querySelector("[data-cart-modal-confirm]"),
});

/* Escapa texto para evitar inyección HTML en templates del carrito. */
const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/* Formatea precios para ARS. */
const formatPrice = (value) => {
  const safe = Number(value ?? 0);
  return safe.toLocaleString("es-AR");
};

/* Al retirar un producto, invalida primero cualquier preferencia pendiente y
   sin pago. La API vuelve a validar sesión y propiedad de la orden. */
const cancelPendingCheckoutForCartProduct = async (productId) => {
  const safeProductId = String(productId ?? "").trim();
  if (!safeProductId) return 0;

  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token ?? "";
  if (!token) return 0;

  const response = await fetch("/api/checkout-pending-cancel", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ product_ids: [safeProductId] }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(payload?.error ?? "No se pudo cancelar el intento de pago pendiente."));
  }
  return Math.max(0, Number(payload?.cancelled ?? 0) || 0);
};

const removeCartProductAndCancelPendingCheckout = async (productId) => {
  const cancelled = await cancelPendingCheckoutForCartProduct(productId);
  await removeFromCart(productId);
  return cancelled;
};

const getProviderKey = (item) => {
  const product = item.product ?? null;
  const providerId = String(product?.user_id ?? "").trim();
  if (providerId) return `id:${providerId}`;
  const providerName = String(product?.seller_name ?? "N/A").trim();
  return `name:${providerName.toLowerCase() || "n/a"}`;
};

const isProviderCheckoutKey = (providerKey) =>
  String(providerKey ?? "").trim().startsWith("id:");

const getProviderCheckoutHref = (providerKey) =>
  `/finalizar-compra?provider=${encodeURIComponent(providerKey)}&from=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;

const groupItemsByProvider = (items) => {
  const groups = new Map();
  items.forEach((item) => {
    const product = item.product ?? null;
    const provider = String(product?.seller_name ?? "N/A").trim() || "N/A";
    const key = getProviderKey(item);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        provider,
        subtotal: 0,
        items: [],
      });
    }
    const group = groups.get(key);
    const price = Number(item.price_snapshot ?? 0);
    group.subtotal += price * Math.max(1, Number(item.quantity ?? 1));
    group.items.push(item);
  });
  return [...groups.values()];
};

const preloadShippingFromProfile = async () => {
  if (profileAddressLoaded) return;
  profileAddressLoaded = true;
  try {
    const { data } = await supabase.auth.getSession();
    const profile = await fetchUserProfile(data?.session?.user);
    profileShippingAddress = String(profile.address ?? "").trim();
    profileShippingCity = String(profile.city ?? "").trim();
  } catch {
    // Sin acción: la dirección de perfil es opcional para renderizar el carrito.
  }
};

const getDisplayShippingPreference = (providerKey) => {
  const preference = getProviderShippingPreference(providerKey);
  return {
    ...preference,
    /* El perfil es la fuente actual del destino; una modificación antes de pagar recalcula la tarifa. */
    address: profileShippingAddress || preference.address,
    city: profileShippingCity || preference.city,
  };
};

/* Un mismo vendedor/destino implica un viaje: se aplica la tarifa más alta del grupo. */
const getGroupShippingCost = (group, city) => {
  const rates = group.items.map((item) => {
    const product = item.product ?? {};
    return getShippingRateForLocation(product.shipping_rates, product.locations, city, product.location);
  });
  return rates.some((rate) => rate === null) ? null : Math.max(...rates, 0);
};

const persistProviderShippingForm = (section) => {
  if (!(section instanceof HTMLElement)) return;
  const providerKey = section.dataset.providerKey;
  if (!providerKey) return;
  const requestedInput = section.querySelector("[data-shipping-requested]");
  const provider = section.dataset.providerName ?? "";
  const previousPreference = getProviderShippingPreference(providerKey);
  setProviderShippingPreference(providerKey, {
    provider,
    requested: requestedInput instanceof HTMLInputElement && requestedInput.checked,
    address: profileShippingAddress || previousPreference.address,
    city: profileShippingCity || previousPreference.city,
  });
};

const openRemoveModal = (productId, dom = getCartDom()) => {
  const { removeModal, removeModalConfirm } = dom;
  if (!removeModal || !productId) return;
  lastRemoveModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  pendingRemoveProductId = productId;
  removeModal.classList.remove("ab-is-hidden");
  removeModal.setAttribute("aria-hidden", "false");
  removeModalConfirm?.focus();
};

const closeRemoveModal = (dom = getCartDom()) => {
  const { removeModal } = dom;
  if (!removeModal) return;
  if (removeModal.contains(document.activeElement)) {
    if (lastRemoveModalTrigger instanceof HTMLElement) {
      lastRemoveModalTrigger.focus();
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }
  pendingRemoveProductId = "";
  lastRemoveModalTrigger = null;
  removeModal.classList.add("ab-is-hidden");
  removeModal.setAttribute("aria-hidden", "true");
};

/*
 * La navegación de Astro puede solicitar más de un render casi al mismo tiempo.
 * Sólo la versión más reciente puede escribir sobre el DOM vigente.
 */
const isCurrentCartRender = (version, itemsWrap) =>
  version === cartRenderVersion &&
  itemsWrap?.isConnected &&
  itemsWrap === document.getElementById("cart-items");

/* Renderiza el carrito completo en el DOM. */
const renderCart = async () => {
  const renderVersion = ++cartRenderVersion;
  const { itemsWrap, emptyState, totalLabel, checkoutButton, feedback } = getCartDom();
  if (!itemsWrap || !emptyState || !totalLabel) return;
  const items = await getCart();
  if (!isCurrentCartRender(renderVersion, itemsWrap)) return;

  itemsWrap.replaceChildren();
  totalLabel.closest(".ab-cart-summary")?.classList.toggle("ab-is-hidden", items.length === 0);

  /* Estado vacío. */
  if (items.length === 0) {
    emptyState.style.display = "grid";
    clearShippingPreference();
    totalLabel.textContent = "$0";
    checkoutButton?.classList.remove("ab-is-hidden");
    if (checkoutButton instanceof HTMLButtonElement) checkoutButton.disabled = false;
    if (feedback) feedback.textContent = "";
    return;
  }

  emptyState.style.display = "none";
  await preloadShippingFromProfile();
  if (!isCurrentCartRender(renderVersion, itemsWrap)) return;

  /* Lista de items y total. */
  let total = 0;
  let shippingUnavailable = false;
  const groups = groupItemsByProvider(items);
  const hasMultipleProviders = groups.length > 1;
  checkoutButton?.classList.toggle("ab-is-hidden", hasMultipleProviders);
  if (checkoutButton instanceof HTMLButtonElement) checkoutButton.disabled = hasMultipleProviders;
  if (feedback) {
    feedback.textContent = hasMultipleProviders
      ? "Elegí Comprar este producto dentro del bloque que quieras finalizar."
      : "";
  }
  clearUnavailableProviderShippingPreferences(groups.map((group) => group.key));
  groups.forEach((group) => {
    const safeGroupProvider = escapeHtml(group.provider);
    const canRequestProviderShipping = group.items.every(itemSupportsShipping);
    const requiresProviderShipping = group.items.some(itemRequiresShipping);
    const hasDeliveryConflict = requiresProviderShipping && !canRequestProviderShipping;
    const shippingPreference = getDisplayShippingPreference(group.key);
    const profileShippingReady = Boolean(profileShippingAddress && profileShippingCity);
    const hasProviderShipping = canRequestProviderShipping && (requiresProviderShipping || shippingPreference.requested);
    const shippingCost = hasProviderShipping && profileShippingReady
      ? getGroupShippingCost(group, shippingPreference.city)
      : 0;
    const groupShippingUnavailable = hasDeliveryConflict || (hasProviderShipping && (!profileShippingReady || shippingCost === null));
    if (groupShippingUnavailable) shippingUnavailable = true;
    total += group.subtotal + (Number(shippingCost) || 0);
    const shippingPrefix = hasProviderShipping ? "Envío · " : "";
    const displayedSubtotal = group.subtotal + (Number(shippingCost) || 0);
    const checkoutActionHtml = hasDeliveryConflict
      ? `<button class="ab-provider-product-card__button ab-provider-product-card__button--buy" type="button" disabled>Modalidades incompatibles</button>`
      : isProviderCheckoutKey(group.key)
        ? `<a class="ab-provider-product-card__button ab-provider-product-card__button--buy" href="${escapeHtml(getProviderCheckoutHref(group.key))}">
            <img src="/icons/comprar.svg" alt="" aria-hidden="true" />
            <span>Comprar este producto</span>
          </a>`
        : "";
    let shippingControlsHtml = `<p class="ab-muted-text">Modalidad: retiro en el domicilio del vendedor.</p>`;
    if (hasDeliveryConflict) {
      shippingControlsHtml = `<p class="ab-muted-text">Este grupo combina productos exclusivos de envío con productos exclusivos de retiro. Compralos por separado.</p>`;
    } else if (requiresProviderShipping) {
      shippingControlsHtml = `
        <p class="ab-muted-text">Modalidad: envío a domicilio. ${shippingCost === null ? "No pudimos calcular el envío: revisá la cobertura y la tarifa para tu ciudad." : profileShippingReady ? `Costo: $${formatPrice(shippingCost)}.` : "Usa la dirección guardada en tu perfil."}</p>
        ${profileShippingReady ? "" : `<p class="ab-muted-text">Completá dirección y ciudad en Mi perfil para continuar.</p>`}
      `;
    } else if (canRequestProviderShipping) {
      shippingControlsHtml = `
        <label class="ab-option ab-checkout-shipping__toggle">
          <input data-shipping-requested type="checkbox" ${shippingPreference.requested ? "checked" : ""} />
          Solicitar envío a domicilio para ${safeGroupProvider}
        </label>
        <p class="ab-muted-text">El costo de envío lo define el vendedor para tu ciudad y se suma antes de pagar.</p>
        ${profileShippingReady ? "" : `<p class="ab-muted-text">Completá dirección y ciudad en Mi perfil para solicitar envío.</p>`}
      `;
    }
    const section = document.createElement("section");
    section.className = "ab-cart-provider-group";
    section.dataset.providerKey = group.key;
    section.dataset.providerName = group.provider;
    section.innerHTML = `
      <div class="ab-cart-provider-group__header">
        <div>
          <h2>${safeGroupProvider}</h2>
          <p>${shippingPrefix}${group.items.length} ${group.items.length === 1 ? "producto" : "productos"} · <span class="ab-cart-provider-group__total">TOTAL: <strong>${groupShippingUnavailable ? "A confirmar" : `$${formatPrice(displayedSubtotal)}`}</strong></span></p>
        </div>
        ${checkoutActionHtml}
      </div>
      <div class="ab-cart-provider-group__items"></div>
      <div class="ab-checkout-shipping ab-cart-provider-shipping">
        ${shippingControlsHtml}
      </div>
    `;

    const groupItemsWrap = section.querySelector(".ab-cart-provider-group__items");
    group.items.forEach((item) => {
      const price = Number(item.price_snapshot ?? 0);
      const quantity = Math.max(1, Number(item.quantity ?? 1));
      const stock = Math.max(1, Number(item.product?.stock ?? 1));
      const product = item.product ?? null;
      const title = product?.title ?? item.product_id ?? "Producto";
      const image = product?.image_url ?? "/logo2.svg";
      const currency = product?.currency ?? "ARS";
      const safeTitle = escapeHtml(title);
      const safeImage = escapeHtml(image);
      const safeCurrency = escapeHtml(currency);
      const selectedDelivery = itemRequiresShipping(item)
        ? "Envío"
        : hasProviderShipping && itemSupportsShipping(item)
          ? "Envío"
          : "A retirar";
      const safeSelectedDelivery = escapeHtml(selectedDelivery);
      const productId = String(item.product_id ?? "").trim();
      const productHref = getPublicProductHref(productId);

      const row = document.createElement("article");
      row.className = "ab-cart-item";
      row.dataset.id = item.product_id;
      row.innerHTML = `
        <img class="ab-cart-item__image" src="${safeImage}" alt="${safeTitle}" loading="lazy" decoding="async" />
        <div class="ab-cart-item__info">
          <h2 class="ab-cart-item__title">${safeTitle}</h2>
          <ul class="ab-cart-item__details">
            <li>Entrega: <strong>${safeSelectedDelivery}</strong></li>
            <li>Precio: <strong>$${formatPrice(price)} ${safeCurrency}</strong></li>
            <li>Subtotal: <strong>$${formatPrice(price * quantity)} ${safeCurrency}</strong></li>
          </ul>
          <div class="ab-cart-quantity" aria-label="Cantidad">
            <button type="button" data-action="decrease" ${quantity <= 1 ? "disabled" : ""}>−</button>
            <span>${quantity}</span>
            <button type="button" data-action="increase" ${quantity >= stock ? "disabled" : ""}>+</button>
            <small>Stock: ${stock}</small>
          </div>
        </div>
        <div class="ab-cart-item__actions">
          ${productHref ? `<a class="ab-provider-product-card__button ab-provider-product-card__button--ghost" href="${escapeHtml(productHref)}">
            <img src="/icons/detalle.svg" alt="" aria-hidden="true" />
            <span>Ver producto</span>
          </a>` : ""}
          <button class="ab-cart-item__remove" type="button" data-action="remove" aria-label="Quitar producto" title="Quitar producto">
            <img src="/icons/borrar.svg" alt="" aria-hidden="true" />
          </button>
        </div>
      `;
      groupItemsWrap?.appendChild(row);
    });

    itemsWrap.appendChild(section);
  });

  totalLabel.textContent = shippingUnavailable ? "A confirmar" : `$${formatPrice(total)}`;
};

const initCartPage = () => {
  const {
    itemsWrap,
    clearButton,
    checkoutButton,
    feedback,
    removeModalClose,
    removeModalCancel,
    removeModalConfirm,
  } = getCartDom();
  if (!itemsWrap || !clearButton || !checkoutButton || !feedback) return;

  if (itemsWrap.dataset.abCartBound === "true") {
    renderCart();
    return;
  }
  itemsWrap.dataset.abCartBound = "true";

  /* Delegación de eventos para quitar productos. */
  itemsWrap.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest("button[data-action]");
    if (!(button instanceof HTMLButtonElement)) return;
    const row = button.closest(".ab-cart-item");
    if (!row) return;
    const id = row.dataset.id;
    if (!id) return;

    const action = button.dataset.action;
    if (action === "remove") {
      openRemoveModal(id);
      return;
    }
    const item = (await getCart()).find((entry) => entry.product_id === id);
    if (!item) return;
    const delta = action === "increase" ? 1 : action === "decrease" ? -1 : 0;
    if (!delta) return;
    button.disabled = true;
    const nextQuantity = Number(item.quantity ?? 1) + delta;
    if (nextQuantity <= 0) {
      await removeCartProductAndCancelPendingCheckout(id);
    } else {
      await updateQuantity(id, nextQuantity);
    }
    await renderCart();
  });

  /* Vaciar carrito completo. */
  clearButton.addEventListener("click", async () => {
    try {
      const items = await getCart();
      let cancelledCount = 0;
      for (const item of items) {
        cancelledCount += await removeCartProductAndCancelPendingCheckout(item.product_id);
      }
      feedback.textContent = cancelledCount > 0
        ? "Carrito vaciado y compra(s) pendiente(s) cancelada(s)."
        : "Carrito vaciado.";
      await renderCart();
    } catch (error) {
      feedback.textContent = error instanceof Error
        ? error.message
        : "No se pudo vaciar el carrito.";
    }
  });

  /* Validar sesión antes de pasar a checkout. */
  checkoutButton.addEventListener("click", async () => {
    const items = await getCart();
    if (items.length === 0) {
      feedback.textContent = "Agregá productos al carrito para continuar.";
      return;
    }
    const { data } = await supabase.auth.getSession();
    if (!data.session?.user) {
      window.location.href = "/login?returnTo=/finalizar-compra";
      return;
    }
    const groups = groupItemsByProvider(items);
    if (groups.length > 1) {
      feedback.textContent = "Tenés productos de varios vendedores. Usá Comprar este producto en el bloque que quieras finalizar.";
      return;
    }
    for (const group of groups) {
      const requiresShipping = group.items.some(itemRequiresShipping);
      const preference = getDisplayShippingPreference(group.key);
      if (requiresShipping && !group.items.every(itemSupportsShipping)) {
        feedback.textContent = `Los productos de ${group.provider} tienen modalidades de entrega incompatibles. Compralos por separado.`;
        return;
      }
      if (!requiresShipping && !group.items.every(itemSupportsShipping)) continue;
      if (!requiresShipping && !preference.requested) continue;
      if (!group.items.every(itemSupportsShipping)) {
        feedback.textContent = `Hay productos de ${group.provider} que no aceptan envío.`;
        return;
      }
      if (!preference.address || !preference.city) {
      feedback.textContent = "Completá dirección y ciudad en Mi perfil para solicitar envío.";
        return;
      }
    }
    const providerKey = groups[0]?.key ?? "";
    window.location.href = isProviderCheckoutKey(providerKey)
      ? getProviderCheckoutHref(providerKey)
      : `/finalizar-compra?from=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;
  });

  itemsWrap.addEventListener("change", async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const group = target.closest(".ab-cart-provider-group");
    if (!group) return;
    persistProviderShippingForm(group);
    if (target.matches("[data-shipping-requested]")) {
      await renderCart();
    }
  });

  const bindModalButton = (element, handler) => {
    if (!(element instanceof HTMLElement)) return;
    if (element.dataset.abCartModalBound === "true") return;
    element.dataset.abCartModalBound = "true";
    element.addEventListener("click", handler);
  };

  bindModalButton(removeModalCancel, () => closeRemoveModal());
  bindModalButton(removeModalClose, () => closeRemoveModal());
  bindModalButton(removeModalConfirm, async () => {
    const productId = pendingRemoveProductId;
    if (!productId) return;

    if (removeModalConfirm instanceof HTMLButtonElement) {
      removeModalConfirm.disabled = true;
      removeModalConfirm.setAttribute("aria-busy", "true");
    }

    try {
      const cancelledCount = await removeCartProductAndCancelPendingCheckout(productId);
      await renderCart();
      if (cancelledCount > 0) {
        feedback.textContent = "Producto quitado y compra pendiente cancelada.";
      }
      closeRemoveModal();
    } catch (error) {
      feedback.textContent = error instanceof Error
        ? error.message
        : "No se pudo quitar el producto.";
    }

    if (removeModalConfirm instanceof HTMLButtonElement) {
      removeModalConfirm.disabled = false;
      removeModalConfirm.removeAttribute("aria-busy");
    }
  });

  renderCart();
};

const bindCartLifecycleEvents = () => {
  if (document.documentElement.dataset.abCartLifecycleBound === "true") return;
  document.documentElement.dataset.abCartLifecycleBound = "true";

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const { removeModal } = getCartDom();
    if (removeModal?.classList.contains("ab-is-hidden")) return;
    closeRemoveModal();
  });

  window.addEventListener("ab-cart-updated", renderCart);
  document.addEventListener("astro:page-load", initCartPage);
  window.addEventListener("pageshow", initCartPage);
};

/* Render inicial. */
initCartPage();
bindCartLifecycleEvents();
