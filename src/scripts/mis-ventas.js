import { getNextFulfillmentAction } from "../lib/salePendingAction.js";
import { getPaymentStatusLabel, getReadablePaymentDetail, isSaleDispatchable, normalizePaymentStatus } from "../lib/paymentStatus.js";
/* Mis ventas: render de productos publicados por el usuario. */
import { supabase } from "../lib/supabaseClient";
import { invalidateSalesSummaryCache } from "../lib/salesSummaryClient";
import { fetchSalesList } from "../lib/salesListClient";
import { purchaseDetailStyles } from "../lib/purchaseDetailStyles.js";
import { formatProductLocations } from "../lib/productLocation.js";
import { formatPublicationRemaining, getMonthlyPublicationTiming } from "../lib/publicationTiming.js";
import { writeStorageValue } from "../lib/browserStorage.js";
import { getPublicProductHref } from "../lib/publicProductRoute.js";
import { getPublicProviderHref } from "../lib/publicProviderRoute.js";

/* Referencias DOM. */
let soldProductsList = document.getElementById("my-sold-products-list");
let soldProductsEmpty = document.getElementById("my-sold-products-empty");
let soldProductsStatus = document.getElementById("my-sold-products-status");
let soldProductsDispatchFilter = document.getElementById("my-sold-products-dispatch-filter");
let soldProductsPagination = document.getElementById("my-sold-products-pagination");
let soldProductsDateFilter = document.getElementById("my-sold-products-date-filter");
let soldProductsFrom = document.getElementById("my-sold-products-from");
let soldProductsTo = document.getElementById("my-sold-products-to");
let soldProductsDateClear = document.getElementById("my-sold-products-date-clear");
let soldProductsShowAll = document.getElementById("my-sold-products-show-all");
let productsGrid = document.getElementById("my-products-grid");
let publishedProductsPagination = document.getElementById("my-published-products-pagination");
let productsEmpty = document.getElementById("my-products-empty");
let pendingPaymentsList = document.getElementById("my-pending-payments-list");
let pendingPaymentsEmpty = document.getElementById("my-pending-payments-empty");
let pendingPaymentsStatus = document.getElementById("my-pending-payments-status");
let publishedProductsStatus = document.getElementById("my-published-products-status");
let publishedProductsDateFilter = document.getElementById("my-published-products-date-filter");
let publishedProductsFrom = document.getElementById("my-published-products-from");
let publishedProductsTo = document.getElementById("my-published-products-to");
let publishedProductsDateClear = document.getElementById("my-published-products-date-clear");
let publishedProductsShowAll = document.getElementById("my-published-products-show-all");
let deleteModal = document.getElementById("sales-delete-modal");
let deleteModalClose = document.querySelector("[data-sales-modal-close]");
let deleteModalCancel = document.querySelector("[data-sales-modal-cancel]");
let deleteModalConfirm = document.querySelector("[data-sales-modal-confirm]");
let currentUserId = "";
let modalKeyDownBound = false;

const refreshMySalesNodes = () => {
  soldProductsList = document.getElementById("my-sold-products-list");
  soldProductsEmpty = document.getElementById("my-sold-products-empty");
  soldProductsStatus = document.getElementById("my-sold-products-status");
  soldProductsDispatchFilter = document.getElementById("my-sold-products-dispatch-filter");
  soldProductsPagination = document.getElementById("my-sold-products-pagination");
  soldProductsDateFilter = document.getElementById("my-sold-products-date-filter");
  soldProductsFrom = document.getElementById("my-sold-products-from");
  soldProductsTo = document.getElementById("my-sold-products-to");
  soldProductsDateClear = document.getElementById("my-sold-products-date-clear");
  soldProductsShowAll = document.getElementById("my-sold-products-show-all");
  productsGrid = document.getElementById("my-products-grid");
  publishedProductsPagination = document.getElementById("my-published-products-pagination");
  productsEmpty = document.getElementById("my-products-empty");
  pendingPaymentsList = document.getElementById("my-pending-payments-list");
  pendingPaymentsEmpty = document.getElementById("my-pending-payments-empty");
  pendingPaymentsStatus = document.getElementById("my-pending-payments-status");
  publishedProductsStatus = document.getElementById("my-published-products-status");
  publishedProductsDateFilter = document.getElementById("my-published-products-date-filter");
  publishedProductsFrom = document.getElementById("my-published-products-from");
  publishedProductsTo = document.getElementById("my-published-products-to");
  publishedProductsDateClear = document.getElementById("my-published-products-date-clear");
  publishedProductsShowAll = document.getElementById("my-published-products-show-all");
  deleteModal = document.getElementById("sales-delete-modal");
  deleteModalClose = document.querySelector("[data-sales-modal-close]");
  deleteModalCancel = document.querySelector("[data-sales-modal-cancel]");
  deleteModalConfirm = document.querySelector("[data-sales-modal-confirm]");
};

const bindMySalesEvents = () => {
  refreshMySalesNodes();
  if (productsGrid && productsGrid.dataset.abMySalesProductsBound !== "true") {
    productsGrid.addEventListener("click", async (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const payButton = target.closest("[data-pay-publication]");
      if (payButton instanceof HTMLButtonElement) {
        if (payButton.disabled) return;
        payButton.disabled = true;
        try {
          const payload = await authorizedJson("/api/publication-checkout", {
            method: "POST",
            body: JSON.stringify({ product_id: payButton.dataset.payPublication }),
          });
          window.location.href = payload.init_point;
        } catch (error) {
          if (publishedProductsStatus) publishedProductsStatus.textContent = error instanceof Error ? error.message : "No se pudo iniciar el pago.";
          payButton.disabled = false;
        }
        return;
      }
      const button = target.closest("[data-delete-product]");
      if (!(button instanceof HTMLButtonElement)) return;
      const productId = button.dataset.deleteProduct ?? "";
      if (!productId) return;
      openDeleteModal(productId, button);
    });
    productsGrid.dataset.abMySalesProductsBound = "true";
  }

  if (soldProductsList && soldProductsList.dataset.dispatchBound !== "1") {
    soldProductsList.addEventListener("click", async (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest("[data-dispatch-sale]");
      if (!(button instanceof HTMLButtonElement)) return;
      const orderId = String(button.dataset.dispatchSale ?? "").trim();
      const productId = String(button.dataset.dispatchProduct ?? "").trim();
      const nextStatus = String(button.dataset.nextFulfillmentStatus ?? "").trim();
      if (!orderId || !productId) return;
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      const result = await markSaleDispatchOnServer({ orderId, productId, status: nextStatus });
      button.removeAttribute("aria-busy");
      if (!result.ok) {
        button.disabled = false;
        if (soldProductsStatus) soldProductsStatus.textContent = result.error;
        return;
      }
      if (soldProductsStatus) soldProductsStatus.textContent = "";
      showSalesStatusToast(`Estado actualizado: ${formatFulfillmentStatus(nextStatus, false)}.`);
      invalidateSalesSummaryCache();
      lastSoldProductsSignature = "";
      await loadSoldProducts({ page: soldProductsPage });
    });
    soldProductsList.dataset.dispatchBound = "1";
  }

  if (!soldProductsResizeBound) {
    window.addEventListener("resize", scheduleSoldProductsScrollWindow);
    soldProductsResizeBound = true;
  }

  if (soldProductsDispatchFilter instanceof HTMLInputElement && soldProductsDispatchFilter.dataset.abSalesFilterBound !== "true") {
    soldProductsDispatchFilter.addEventListener("change", () => {
      soldProductsPage = 1;
      const hasDateFilter = (soldProductsFrom instanceof HTMLInputElement && soldProductsFrom.value)
        || (soldProductsTo instanceof HTMLInputElement && soldProductsTo.value);
      if (!soldProductsDispatchFilter.checked && !hasDateFilter) {
        clearSoldProductsView();
        return;
      }
      void loadSoldProducts({ page: 1 });
    });
    soldProductsDispatchFilter.dataset.abSalesFilterBound = "true";
  }

  if (soldProductsPagination && soldProductsPagination.dataset.abSalesPaginationBound !== "true") {
    soldProductsPagination.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest("[data-sold-products-page]");
      if (!(button instanceof HTMLButtonElement) || button.disabled) return;
      const requestedPage = Number(button.dataset.soldProductsPage ?? 0);
      if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage === soldProductsPage) return;
      soldProductsPage = requestedPage;
      void loadSoldProducts({ page: requestedPage });
      soldProductsList?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    soldProductsPagination.dataset.abSalesPaginationBound = "true";
  }

  if (soldProductsDateFilter instanceof HTMLFormElement && soldProductsDateFilter.dataset.abSalesDateBound !== "true") {
    soldProductsDateFilter.addEventListener("submit", (event) => {
      event.preventDefault();
      const from = soldProductsFrom instanceof HTMLInputElement ? soldProductsFrom.value : "";
      const to = soldProductsTo instanceof HTMLInputElement ? soldProductsTo.value : "";
      if (from && to && from > to) {
        if (soldProductsStatus) soldProductsStatus.textContent = "La fecha inicial no puede ser posterior a la final.";
        return;
      }
      soldProductsPage = 1;
      void loadSoldProducts({ page: 1 });
    });
    soldProductsDateFilter.dataset.abSalesDateBound = "true";
  }

  if (soldProductsDateClear instanceof HTMLButtonElement && soldProductsDateClear.dataset.abSalesDateBound !== "true") {
    soldProductsDateClear.addEventListener("click", () => {
      if (soldProductsFrom instanceof HTMLInputElement) soldProductsFrom.value = "";
      if (soldProductsTo instanceof HTMLInputElement) soldProductsTo.value = "";
      soldProductsPage = 1;
      clearSoldProductsView();
    });
    soldProductsDateClear.dataset.abSalesDateBound = "true";
  }

  if (soldProductsShowAll instanceof HTMLButtonElement && soldProductsShowAll.dataset.abSalesShowAllBound !== "true") {
    soldProductsShowAll.addEventListener("click", () => {
      if (soldProductsFrom instanceof HTMLInputElement) soldProductsFrom.value = "";
      if (soldProductsTo instanceof HTMLInputElement) soldProductsTo.value = "";
      if (soldProductsDispatchFilter instanceof HTMLInputElement) soldProductsDispatchFilter.checked = false;
      soldProductsPage = 1;
      void loadSoldProducts({ page: 1 });
    });
    soldProductsShowAll.dataset.abSalesShowAllBound = "true";
  }

  // Mantener los filtros al recorrer las publicaciones de cinco en cinco.
  if (publishedProductsPagination && publishedProductsPagination.dataset.bound !== "true") {
    publishedProductsPagination.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-published-page]") : null;
      if (!(button instanceof HTMLButtonElement) || button.disabled) return;
      void loadPublishedProducts({ force: true, page: Number(button.dataset.publishedPage) });
    });
    publishedProductsPagination.dataset.bound = "true";
  }

  if (publishedProductsDateFilter instanceof HTMLFormElement && publishedProductsDateFilter.dataset.abSalesDateBound !== "true") {
    publishedProductsDateFilter.addEventListener("submit", (event) => {
      event.preventDefault();
      const from = publishedProductsFrom instanceof HTMLInputElement ? publishedProductsFrom.value : "";
      const to = publishedProductsTo instanceof HTMLInputElement ? publishedProductsTo.value : "";
      if (from && to && from > to) {
        if (publishedProductsStatus) publishedProductsStatus.textContent = "La fecha inicial no puede ser posterior a la final.";
        return;
      }
      void loadPublishedProducts({ force: true, page: 1 });
    });
    publishedProductsDateFilter.dataset.abSalesDateBound = "true";
  }

  if (publishedProductsDateClear instanceof HTMLButtonElement && publishedProductsDateClear.dataset.abSalesDateBound !== "true") {
    publishedProductsDateClear.addEventListener("click", clearPublishedProductsView);
    publishedProductsDateClear.dataset.abSalesDateBound = "true";
  }

  if (publishedProductsShowAll instanceof HTMLButtonElement && publishedProductsShowAll.dataset.abSalesShowAllBound !== "true") {
    publishedProductsShowAll.addEventListener("click", () => {
      if (publishedProductsFrom instanceof HTMLInputElement) publishedProductsFrom.value = "";
      if (publishedProductsTo instanceof HTMLInputElement) publishedProductsTo.value = "";
      void loadPublishedProducts({ force: true, page: 1 });
    });
    publishedProductsShowAll.dataset.abSalesShowAllBound = "true";
  }

  if (deleteModalCancel && deleteModalCancel.dataset.abMySalesModalBound !== "true") {
    deleteModalCancel.addEventListener("click", closeDeleteModal);
    deleteModalCancel.dataset.abMySalesModalBound = "true";
  }

  if (deleteModalClose && deleteModalClose.dataset.abMySalesModalBound !== "true") {
    deleteModalClose.addEventListener("click", closeDeleteModal);
    deleteModalClose.dataset.abMySalesModalBound = "true";
  }

  if (deleteModalConfirm && deleteModalConfirm.dataset.abMySalesModalBound !== "true") {
    deleteModalConfirm.addEventListener("click", async () => {
      const productId = pendingDeleteProductId;
      if (!productId) return;
      if (deleteModalConfirm instanceof HTMLButtonElement) {
        deleteModalConfirm.disabled = true;
        deleteModalConfirm.setAttribute("aria-busy", "true");
      }
      await deletePublishedProduct(productId, pendingDeleteTrigger);
      if (deleteModalConfirm instanceof HTMLButtonElement) {
        deleteModalConfirm.disabled = false;
        deleteModalConfirm.removeAttribute("aria-busy");
      }
      closeDeleteModal();
    });
    deleteModalConfirm.dataset.abMySalesModalBound = "true";
  }

  if (!modalKeyDownBound) {
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (deleteModal?.classList.contains("ab-is-hidden")) return;
      closeDeleteModal();
    });
    modalKeyDownBound = true;
  }
};

const authorizedJson = async (url, options = {}) => {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token ?? "";
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers ?? {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(payload?.error ?? "No se pudo completar la acción."));
  return payload;
};
let pendingDeleteProductId = "";
let pendingDeleteTrigger = null;
let publishedProductsRequestId = 0;
let publishedProductsPage = 1;
let publishedProductsLoaded = false;
let soldProductsLoaded = false;
let lastSoldProductsSignature = "";
let lastPublishedProductsSignature = "";
let salesRealtimeChannel = null;
let salesRealtimeRefreshTimer = null;
let soldProductsResizeBound = false;
let soldProductsRequestId = 0;
let lastSoldProductsItems = [];
let soldProductCards = [];
let soldProductsPage = 1;
let soldProductsPaginationState = { page: 1, pageSize: 5, total: 0, totalPages: 0 };
let salesStatusToast = null;
let salesStatusToastMessage = null;
let salesStatusToastTimer = 0;

const LAST_SEEN_SALE_KEY = "ab_last_seen_sale_at_v1";
const SALES_REALTIME_REFRESH_DEBOUNCE_MS = 900;

/* Formateo de precios ARS. */
const formatPrice = (value) => {
  const safe = Number(value ?? 0);
  return safe.toLocaleString("es-AR");
};

/* Formateo de fecha legible. */
const formatDate = (value) => {
  if (!value) return "Sin fecha";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin fecha";
  return date.toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" });
};

/* Formateo de métodos de entrega. */
const formatDelivery = (value) => {
  if (!Array.isArray(value) || value.length === 0) return "No especificada";
  const methods = value.map((item) => String(item ?? "").trim().toLowerCase());
  if (methods.includes("envio")) return "Envío";
  if (methods.includes("retiro")) return "Retiro";
  return value.map((item) => String(item ?? "").trim()).filter(Boolean).join(" + ") || "No especificada";
};

const formatFulfillmentStatus = (status, shippingRequested) => {
  const raw = String(status ?? "").trim();
  const labels = {
    pending: shippingRequested ? "Envío solicitado" : "Retiro pendiente",
    requested: "Envío solicitado",
    preparing: "Preparando envío",
    shipped: "Enviado",
    delivered: "Recibido por comprador",
    pickup_pending: "Retiro pendiente",
    ready_for_pickup: "Listo para retirar",
    completed: "Completado",
    picked_up: "Retirado por comprador",
  };
  return labels[raw] ?? labels.pending;
};

const ensureSalesStatusToast = () => {
  if (salesStatusToast) return;
  salesStatusToast = document.createElement("div");
  salesStatusToast.className = "ab-cart-toast ab-sales-status-toast";
  salesStatusToast.setAttribute("role", "status");
  salesStatusToast.setAttribute("aria-live", "polite");
  salesStatusToast.setAttribute("aria-atomic", "true");
  salesStatusToast.innerHTML = `
    <span class="ab-cart-toast__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </span>
    <span class="ab-cart-toast__message">Estado actualizado</span>
  `;
  document.body.appendChild(salesStatusToast);
  salesStatusToastMessage = salesStatusToast.querySelector(".ab-cart-toast__message");
};

const showSalesStatusToast = (message) => {
  ensureSalesStatusToast();
  if (!salesStatusToast) return;
  if (salesStatusToastMessage) salesStatusToastMessage.textContent = message;
  if (salesStatusToastTimer) window.clearTimeout(salesStatusToastTimer);
  salesStatusToast.classList.remove("is-visible");
  window.requestAnimationFrame(() => {
    salesStatusToast?.classList.add("is-visible");
  });
  salesStatusToastTimer = window.setTimeout(() => {
    salesStatusToast?.classList.remove("is-visible");
    salesStatusToastTimer = 0;
  }, 3000);
};

const formatFulfillmentActionLabel = (status, shippingRequested) => {
  const raw = String(status ?? "").trim();
  if (shippingRequested && raw === "shipped") return "Esperando recepcion";
  return formatFulfillmentStatus(raw, shippingRequested);
};

const getSaleOrderGroupKey = (sale) => {
  const orderId = String(sale?.orderId ?? "").trim();
  if (orderId) return `order:${orderId}`;
  return `single:${String(sale?.productId ?? "").trim()}:${String(sale?.soldAt ?? "").trim()}`;
};

const getSaleStatusPriority = (sale) => {
  const shippingRequested = Boolean(sale?.shippingRequested);
  const raw = String(sale?.fulfillmentStatus || (shippingRequested ? "requested" : "pickup_pending")).trim();
  const priorities = {
    pending: 0,
    requested: 0,
    pickup_pending: 0,
    preparing: 1,
    shipped: 2,
    ready_for_pickup: 2,
    delivered: 3,
    picked_up: 3,
    completed: 4,
  };
  return priorities[raw] ?? 1;
};

const compareSalesByImportance = (a, b) => {
  const priorityDifference = getSaleStatusPriority(a) - getSaleStatusPriority(b);
  if (priorityDifference !== 0) return priorityDifference;
  return new Date(b?.soldAt ?? 0).getTime() - new Date(a?.soldAt ?? 0).getTime();
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const getProductDetailHref = (productId) => getPublicProductHref(productId);

const getPublicProfileHref = (userId, displayName = "") => getPublicProviderHref(userId, displayName);

const getLastSeenSaleStorageKey = () => `${LAST_SEEN_SALE_KEY}:${currentUserId || "anonymous"}`;

const getLatestSaleCursor = (items) => {
  if (!Array.isArray(items) || items.length === 0) return { cursor: "", latestSale: null };
  let latestSale = null;
  let latestSaleTime = 0;

  items.forEach((item) => {
    const soldAt = String(item?.lastSoldAt ?? "").trim();
    if (!soldAt) return;
    const soldAtTime = new Date(soldAt).getTime();
    if (Number.isNaN(soldAtTime)) return;
    if (!latestSale || soldAtTime > latestSaleTime) {
      latestSale = item;
      latestSaleTime = soldAtTime;
    }
  });

  if (!latestSale) return { cursor: "", latestSale: null };
  return {
    cursor: `${String(latestSale.lastSoldAt ?? "").trim()}_${String(latestSale.lastOrderId ?? "").trim()}`,
    latestSale,
  };
};

const buildSalesNotificationCursor = (_soldItems, latestSale) =>
  `${String(latestSale?.lastSoldAt ?? "").trim()}|${String(latestSale?.lastOrderId ?? "").trim()}`;

const markLatestSaleSeen = (soldItems) => {
  if (!currentUserId || !Array.isArray(soldItems) || soldItems.length === 0) return;

  const { latestSale } = getLatestSaleCursor(soldItems);
  if (!latestSale) return;
  const latestCursor = buildSalesNotificationCursor(soldItems, latestSale);
  if (!latestCursor) return;
  writeStorageValue(getLastSeenSaleStorageKey(), latestCursor);
};

const isSalesPageActive = () => {
  if (typeof window === "undefined") return false;
  return window.location.pathname === "/mis-ventas";
};

const scheduleRealtimeRefresh = () => {
  if (!isSalesPageActive()) return;
  if (salesRealtimeRefreshTimer) {
    window.clearTimeout(salesRealtimeRefreshTimer);
  }
  salesRealtimeRefreshTimer = window.setTimeout(() => {
    salesRealtimeRefreshTimer = null;
    if (publishedProductsLoaded) void loadPublishedProducts({ force: true });
    if (soldProductsLoaded) void loadSoldProducts({ page: soldProductsPage });
  }, SALES_REALTIME_REFRESH_DEBOUNCE_MS);
};

const teardownSalesRealtime = async () => {
  if (salesRealtimeRefreshTimer) {
    window.clearTimeout(salesRealtimeRefreshTimer);
    salesRealtimeRefreshTimer = null;
  }
  if (!salesRealtimeChannel) return;
  const channel = salesRealtimeChannel;
  salesRealtimeChannel = null;
  try {
    await supabase.removeChannel(channel);
  } catch {
    /* Sin acción: si no hay cursor previo, no hace falta limpiar notificaciones. */
  }
};

const setupSalesRealtime = async () => {
  if (!isSalesPageActive() || !currentUserId) return;
  if (salesRealtimeChannel) return;

  const channelName = `ab-my-sales-${currentUserId}`;
  salesRealtimeChannel = supabase
    .channel(channelName)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "products", filter: `user_id=eq.${currentUserId}` },
      scheduleRealtimeRefresh,
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "order_items" },
      scheduleRealtimeRefresh,
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "orders" },
      scheduleRealtimeRefresh,
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "sale_dispatches", filter: `seller_id=eq.${currentUserId}` },
      scheduleRealtimeRefresh,
    )
    .subscribe();
};

const buildPublishedProductsSignature = (products) => {
  if (!Array.isArray(products) || products.length === 0) return "empty";
  return products
    .map((product) =>
      [
        product?.id ?? "",
        product?.title ?? "",
        product?.price ?? 0,
        product?.currency ?? "",
        product?.image_url ?? "",
        product?.location ?? "",
        product?.pickup_address ?? "",
        Array.isArray(product?.delivery_methods) ? product.delivery_methods.join(",") : "",
        product?.created_at ?? "",
        product?.stock ?? "",
        product?.publication_status ?? "",
        product?.publication_expires_at ?? "",
        Array.isArray(product?.locations) ? product.locations.join(",") : "",
      ].join("|"),
    )
    .join("::");
};

const buildSoldProductsSignature = (products) => {
  const { cursor } = getLatestSaleCursor(products);
  if (!Array.isArray(products) || products.length === 0) return "empty";
  const dispatchState = products
    .map((product) => {
      const history = Array.isArray(product?.salesHistory) ? product.salesHistory : [];
      if (history.length === 0) {
        return [
          product?.productId ?? "",
          product?.lastOrderId ?? "",
          product?.lastSoldAt ?? "",
          product?.lastBuyerUserId ?? "",
        ].join("|");
      }
      return history
        .map((sale) =>
          [
            sale?.productId ?? product?.productId ?? "",
            sale?.orderId ?? "",
            sale?.soldAt ?? "",
            sale?.shippingRequested ? "shipping" : "pickup",
            sale?.shippingCost ?? 0,
            sale?.orderStatus ?? "",
            sale?.paymentStatus ?? "",
            sale?.paymentDetail ?? "",
            sale?.fulfillmentStatus ?? "",
            sale?.exchangeCompletedQuantity ?? 0,
            sale?.exchangeTotalQuantity ?? 0,
            sale?.dispatchedAt ?? "",
          ].join("|"),
        )
        .join(";");
    })
    .join("::");
  return `${cursor || "empty"}::${dispatchState}`;
};

const updateSoldProductsScrollWindow = () => {
  if (!soldProductsList) return;
  /* Las ventas se recorren con el scroll normal de la página, no dentro de
     una ventana chica que comprime cards y acciones operativas. */
  soldProductsList.classList.remove("ab-sold-products-scroll");
  soldProductsList.style.removeProperty("--ab-sold-products-scroll-height");
};

const scheduleSoldProductsScrollWindow = () => {
  window.requestAnimationFrame(updateSoldProductsScrollWindow);
};

/* Renderiza controles de página sin agregar scroll interno al panel. */
const renderSoldProductsPagination = (pagination = soldProductsPaginationState) => {
  if (!soldProductsPagination) return;
  const totalPages = Number(pagination?.totalPages) || 0;
  const currentPage = Number(pagination?.page) || 1;
  if (totalPages <= 1) {
    soldProductsPagination.replaceChildren();
    soldProductsPagination.classList.add("ab-is-hidden");
    return;
  }

  soldProductsPagination.classList.remove("ab-is-hidden");
  soldProductsPagination.innerHTML = `
    <button type="button" class="ab-sales-pagination__button" data-sold-products-page="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>
      Anterior
    </button>
    <span class="ab-sales-pagination__summary">Página ${currentPage} de ${totalPages} · ${Number(pagination?.total) || 0} ventas</span>
    <button type="button" class="ab-sales-pagination__button" data-sold-products-page="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>
      Siguiente
    </button>
  `;
};

/* Los filtros ya vienen resueltos por la API; acá sólo se pinta la página recibida. */
const renderSoldProductsPage = () => {
  if (!soldProductsList || !soldProductsEmpty) return;
  const emptyText = soldProductsEmpty.querySelector("p");
  const visibleCards = soldProductCards;
  const pageCards = visibleCards;

  soldProductsList.replaceChildren(...pageCards);
  soldProductsList.scrollTop = 0;

  if (visibleCards.length === 0) {
    soldProductsList.classList.remove("ab-sold-products-scroll");
    soldProductsList.style.removeProperty("--ab-sold-products-scroll-height");
    if (emptyText) {
      emptyText.textContent = soldProductsDispatchFilter instanceof HTMLInputElement && soldProductsDispatchFilter.checked
        ? "No tenés productos pendientes de despacho."
        : "Todavía no tenés productos vendidos.";
    }
    soldProductsEmpty.classList.remove("ab-is-hidden");
    renderSoldProductsPagination(soldProductsPaginationState);
    return;
  }

  soldProductsEmpty.classList.add("ab-is-hidden");
  renderSoldProductsPagination(soldProductsPaginationState);
  scheduleSoldProductsScrollWindow();
};

const getSoldProductsEmptyMessage = () => {
  if (soldProductsDispatchFilter instanceof HTMLInputElement && soldProductsDispatchFilter.checked) {
    return "No tenés productos pendientes de despacho.";
  }
  if ((soldProductsFrom instanceof HTMLInputElement && soldProductsFrom.value) || (soldProductsTo instanceof HTMLInputElement && soldProductsTo.value)) {
    return "No encontramos ventas en ese rango de fechas.";
  }
  return "Todavía no tenés productos vendidos.";
};

/* Renderiza resumen de productos vendidos. */
const renderSoldProducts = (products) => {
  if (!soldProductsList || !soldProductsEmpty) return;
  soldProductsList.innerHTML = "";
  soldProductCards = [];
  const emptyText = soldProductsEmpty.querySelector("p");
  if (!Array.isArray(products) || products.length === 0) {
    soldProductsList.classList.remove("ab-sold-products-scroll");
    soldProductsList.style.removeProperty("--ab-sold-products-scroll-height");
    renderSoldProductsPagination(soldProductsPaginationState);
    if (emptyText) emptyText.textContent = getSoldProductsEmptyMessage();
    soldProductsEmpty.classList.remove("ab-is-hidden");
    return;
  }

  soldProductsList.classList.add("ab-provider-products-grid", "ab-sold-products-list");

  const salesCards = [];
  products.forEach((product) => {
    const history = Array.isArray(product.salesHistory) ? product.salesHistory : [];
    const safeTitle = escapeHtml(product.title || "Producto sin título");
    const safeCurrency = escapeHtml(product.currency || "ARS");
    const safeImage = escapeHtml(String(product.image || "").trim() || "/logo2.svg");

    if (history.length === 0) {
      salesCards.push({
        title: safeTitle,
        currency: safeCurrency,
        image: safeImage,
        soldAt: product.lastSoldAt,
        orderId: product.lastOrderId || "",
        productId: product.productId || "",
        qty: Math.max(1, Number(product.quantity ?? 1)),
        subtotal: product.revenue ?? 0,
        buyerName: product.lastBuyerName || "",
        buyerUserId: product.lastBuyerUserId || "",
        buyerNote: product.lastBuyerNote || "",
        orderStatus: product.orderStatus || "approved",
        paymentStatus: product.paymentStatus || "",
        paymentId: product.paymentId || "",
        paymentDetail: product.paymentDetail || "",
        shippingRequested: Boolean(product.shippingRequested),
        shippingAddress: product.shippingAddress || "",
        shippingCity: product.shippingCity || "",
        shippingPhone: product.shippingPhone || "",
        shippingCost: product.shippingCost ?? 0,
        fulfillmentStatus: product.fulfillmentStatus || (product.shippingRequested ? "requested" : "pickup_pending"),
        dispatchedAt: null,
      });
      return;
    }

    history.forEach((sale) => {
      salesCards.push({
        title: safeTitle,
        currency: safeCurrency,
        image: safeImage,
        soldAt: sale?.soldAt ?? null,
        orderId: sale?.orderId ?? "",
        productId: sale?.productId ?? product.productId ?? "",
        qty: Math.max(1, Number(sale?.qty ?? 1)),
        subtotal: sale?.subtotal ?? 0,
        buyerName: sale?.buyerName ?? "",
        buyerUserId: sale?.buyerUserId ?? "",
        buyerNote: sale?.buyerNote ?? "",
        orderStatus: sale?.orderStatus ?? "approved",
        paymentStatus: sale?.paymentStatus ?? "",
        paymentId: sale?.paymentId ?? "",
        paymentDetail: sale?.paymentDetail ?? "",
        shippingRequested: Boolean(sale?.shippingRequested),
        shippingAddress: sale?.shippingAddress ?? "",
        shippingCity: sale?.shippingCity ?? "",
        shippingPhone: sale?.shippingPhone ?? "",
        shippingCost: sale?.shippingCost ?? 0,
        exchangeCompletedQuantity: sale?.exchangeCompletedQuantity ?? 0,
        exchangeTotalQuantity: sale?.exchangeTotalQuantity ?? 0,
        fulfillmentStatus: sale?.fulfillmentStatus ?? (sale?.shippingRequested ? "requested" : "pickup_pending"),
        dispatchedAt: sale?.dispatchedAt ?? null,
      });
    });
  });

  if (salesCards.length === 0) {
    soldProductsList.classList.remove("ab-sold-products-scroll");
    soldProductsList.style.removeProperty("--ab-sold-products-scroll-height");
    if (emptyText) emptyText.textContent = getSoldProductsEmptyMessage();
    soldProductsEmpty.classList.remove("ab-is-hidden");
    return;
  }

  soldProductsEmpty.classList.add("ab-is-hidden");

  const sortedSalesCards = [...salesCards].sort(compareSalesByImportance);
  const salesByOrder = new Map();
  sortedSalesCards.forEach((sale) => {
    const key = getSaleOrderGroupKey(sale);
    const group = salesByOrder.get(key) ?? [];
    group.push(sale);
    salesByOrder.set(key, group);
  });

  const renderedCards = sortedSalesCards
    .map((sale) => {
      const card = document.createElement("article");
      const saleOrderId = String(sale.orderId || "").trim();
      const saleProductId = String(sale.productId || "").trim();
      const shippingRequested = Boolean(sale.shippingRequested);
      const shippingCost = Number(sale.shippingCost ?? 0);
      const shippingCostLabel = shippingCost > 0
        ? `$${formatPrice(shippingCost)}`
        : "Sin costo";
      const fulfillmentStatus = String(sale.fulfillmentStatus || (shippingRequested ? "requested" : "pickup_pending")).trim();
      const orderStatus = normalizePaymentStatus(sale.orderStatus || "approved");
      const paymentLabel = getPaymentStatusLabel(orderStatus);
      const dispatchable = isSaleDispatchable(orderStatus);
      // Un cambio completo finalizado no equivale a un reembolso ni modifica la entrega histórica.
      const exchanged = Number(sale.exchangeCompletedQuantity) || 0;
      const exchangeTotal = Number(sale.exchangeTotalQuantity) || 0;
      const exchangeFinished = exchangeTotal > 0 && exchanged >= exchangeTotal;
      const nextAction = dispatchable && !exchangeFinished ? getNextFulfillmentAction(fulfillmentStatus, shippingRequested) : null;
      const isCompleted = !nextAction;
      const isPendingDispatch = Boolean(saleOrderId) && dispatchable && !isCompleted;
      const paymentModifier = orderStatus ? `ab-sale-card--payment-${orderStatus}` : "";
      card.className = `ab-provider-product-card ab-sales-product-card ab-sale-summary-card ${isPendingDispatch ? "ab-sale-card--pending" : ""} ${dispatchable ? "" : "ab-sale-card--payment-paused"} ${paymentModifier}`.trim();
      card.dataset.salePendingDispatch = isPendingDispatch ? "true" : "false";
      const safeBuyerName = escapeHtml(sale.buyerName || "");
      const safeSaleTitle = escapeHtml(sale.title || "Producto");
      const safeSaleImage = escapeHtml(sale.image || "/logo2.svg");
      const safeSaleCurrency = escapeHtml(sale.currency || "ARS");
      const safeBuyerUserId = encodeURIComponent(String(sale.buyerUserId || "").trim());
      const safeNote = escapeHtml(sale.buyerNote || "");
      // Las comisiones son datos operativos del vendedor, nunca del comprador.
      const safeSellerPaymentDetail = escapeHtml(
        getReadablePaymentDetail(sale.paymentDetail || "", { includeCommissionDetails: true }),
      );
      const safePaymentId = escapeHtml(sale.paymentId || "");
      const safeOrderId = escapeHtml(saleOrderId.slice(0, 8));
      const safeShippingAddress = escapeHtml([sale.shippingAddress, sale.shippingCity].filter(Boolean).join(", "));
      const safeShippingPhone = escapeHtml(sale.shippingPhone || "");
      const deliveryStatusLabel = !dispatchable
        ? orderStatus === "pending"
          ? "Esperando confirmación de pago"
          : orderStatus === "refund_pending"
            ? "Pausada por reembolso pendiente"
            : "Sin despacho por estado de pago"
        : formatFulfillmentStatus(fulfillmentStatus, shippingRequested);

      card.innerHTML = `
        <img
          class="ab-provider-product-card__image"
          src="${safeSaleImage}"
          alt="${safeSaleTitle}"
          loading="lazy"
          decoding="async"
        />
        <div class="ab-category-product-heading">
          <h2>${safeSaleTitle}</h2>
          <div class="ab-provider-product-card__meta">
            <p class="ab-provider-product-card__price">
              $${formatPrice(sale.subtotal)} <span>${safeSaleCurrency}</span>
            </p>
          </div>
        </div>
        <div class="ab-sale-summary-card__status">
          <p class="ab-provider-product-card__code">Venta #${safeOrderId || "N/A"}</p>
          <p class="ab-provider-product-card__description">Fecha: ${formatDate(sale.soldAt)}</p>
          <p class="ab-provider-product-card__description">Pago: <strong class="ab-card-status-highlight">${escapeHtml(paymentLabel)}</strong></p>
        </div>
        <ul class="ab-provider-product-card__details">
          ${
            safeBuyerName
              ? `<li>Cliente: <strong>${
                  safeBuyerUserId
                    ? `<a class="ab-order-card__provider-link" href="${escapeHtml(getPublicProfileHref(sale.buyerUserId, safeBuyerName))}">${safeBuyerName}</a>`
                    : safeBuyerName
                }</strong></li>`
              : ""
          }
          <li>Entrega original: <strong class="ab-card-status-highlight">${escapeHtml(deliveryStatusLabel)}</strong></li>
          ${exchanged > 0 ? `<li>Cambio: <strong class="ab-card-status-highlight">Finalizado (${exchanged} de ${exchangeTotal})</strong></li>` : ""}
        </ul>
        <div class="ab-provider-product-card__actions ab-provider-product-card__actions--split">
          <button
            type="button"
            class="ab-featured-products-detail"
            data-sale-detail
          >
            <img src="/icons/detalle.svg" alt="" aria-hidden="true" />
            <span>Detalle de venta</span>
          </button>
          ${dispatchable && saleOrderId ? `<button type="button" class="ab-provider-product-card__button ab-provider-product-card__button--ghost ab-is-hidden" data-after-sales-refund="${escapeHtml(saleOrderId)}" hidden>Reembolsar compra</button>` : ""}
          <button
            type="button"
            class="ab-provider-product-card__button ${isPendingDispatch ? "ab-provider-product-card__button--buy" : "ab-provider-product-card__button--ghost"}"
            data-dispatch-sale="${escapeHtml(saleOrderId)}"
            data-dispatch-product="${escapeHtml(saleProductId)}"
            data-next-fulfillment-status="${escapeHtml(nextAction?.status ?? "")}"
            ${!saleOrderId || !saleProductId || !nextAction ? "disabled aria-disabled=\"true\"" : ""}
          >
            ${exchangeFinished ? "Cambio finalizado" : nextAction?.label ?? (dispatchable ? formatFulfillmentActionLabel(fulfillmentStatus, shippingRequested) : paymentLabel)}
          </button>
        </div>
      `;
      card.querySelector("[data-sale-detail]")?.addEventListener("click", () => {
        const detailWindow = window.open("", "_blank");
        if (!detailWindow) {
          if (soldProductsStatus) soldProductsStatus.textContent = "Permití ventanas emergentes para abrir el detalle de venta.";
          return;
        }
        const html = `<!doctype html><html lang="es"><head>
          <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Detalle de venta #${escapeHtml(saleOrderId.slice(0, 8).toUpperCase())}</title>
          <style>${purchaseDetailStyles}</style></head><body><main>
          <header><div><p class="brand">${safeSaleTitle}</p><h1>Detalle de venta</h1></div>
            <div class="meta"><p>Venta #${escapeHtml(saleOrderId.slice(0, 8).toUpperCase())}</p>
              <p class="muted">${escapeHtml(formatDate(sale.soldAt))}</p></div></header>
          <section class="grid" aria-label="Datos de la venta">
            <p class="field"><strong>Cliente</strong>${safeBuyerName || "No informado"}</p>
            <p class="field"><strong>Estado de pago</strong>${escapeHtml(paymentLabel)}</p>
            <p class="field"><strong>Estado de entrega</strong>${escapeHtml(deliveryStatusLabel)}</p>
            <p class="field"><strong>Modalidad</strong>${shippingRequested ? "Envío a domicilio" : "Retiro coordinado"}</p>
            ${safeSellerPaymentDetail ? `<p class="field"><strong>Movimiento</strong>${safeSellerPaymentDetail}</p>` : ""}
            ${safePaymentId ? `<p class="field"><strong>Pago</strong>${safePaymentId}</p>` : ""}
            ${shippingRequested ? `<p class="field"><strong>Dirección</strong>${safeShippingAddress || "No informada"}</p>` : ""}
            ${safeShippingPhone ? `<p class="field"><strong>Teléfono</strong>${safeShippingPhone}</p>` : ""}
            ${safeNote ? `<p class="field"><strong>Nota del comprador</strong>${safeNote}</p>` : ""}
          </section>
          <h2>Producto vendido</h2><div class="table-wrap"><table>
            <thead><tr><th>Producto</th><th class="number">Cantidad</th><th class="number">Importe</th></tr></thead>
            <tbody><tr><td>${safeSaleTitle}</td><td class="number">${escapeHtml(sale.qty)}</td><td class="number">$${formatPrice(sale.subtotal)} ${safeSaleCurrency}</td></tr></tbody>
          </table></div>
          ${shippingRequested ? `<section class="totals totals--shipping" aria-label="Importes de envío"><div class="total-row"><span>Productos de esta venta</span><strong>$${formatPrice(sale.subtotal)} ${safeSaleCurrency}</strong></div><div class="total-row"><span>Envío cobrado al comprador</span><strong>${shippingCostLabel}</strong></div></section>` : ""}
          <div class="actions"><button type="button" id="print-sale-detail">Imprimir</button></div>
          </main></body></html>`;
        detailWindow.document.open();
        detailWindow.document.write(html);
        detailWindow.document.close();
        detailWindow.opener = null;
        detailWindow.document.getElementById("print-sale-detail")?.addEventListener("click", () => detailWindow.print());
        detailWindow.focus();
      });
      soldProductCards.push(card);
      return card;
    });

  const groupedCards = [];
  const usedOrderGroups = new Set();
  renderedCards.forEach((card, index) => {
    const sale = sortedSalesCards[index];
    const groupKey = getSaleOrderGroupKey(sale);
    const groupSales = salesByOrder.get(groupKey) ?? [];
    if (groupSales.length <= 1) {
      groupedCards.push(card);
      return;
    }
    if (usedOrderGroups.has(groupKey)) return;
    usedOrderGroups.add(groupKey);

    const orderCards = renderedCards.filter((_, cardIndex) => getSaleOrderGroupKey(sortedSalesCards[cardIndex]) === groupKey);
    const firstSale = groupSales[0] ?? {};
    const group = document.createElement("section");
    group.className = "ab-sale-order-group";
    group.dataset.salePendingDispatch = orderCards.some((item) => item.dataset.salePendingDispatch === "true") ? "true" : "false";
    const groupHasShipping = groupSales.some((item) => item.shippingRequested);
    const groupShippingCost = Number(firstSale.shippingCost ?? 0);
    const groupShippingLabel = groupShippingCost > 0
      ? `$${formatPrice(groupShippingCost)}`
      : "Sin costo";
    group.innerHTML = `
      <div class="ab-sale-order-group__header">
        <span>Orden ${escapeHtml(String(firstSale.orderId || "").slice(0, 8) || "N/A")}</span>
        ${
          groupHasShipping
            ? `<strong>Envío: ${groupShippingLabel}</strong>
               <small>${groupSales.length} productos de esta venta comparten la misma entrega.</small>`
            : `<strong>${groupSales.length} productos en esta venta</strong>`
        }
      </div>
    `;
    group.append(...orderCards);
    groupedCards.push(group);
  });

  soldProductCards = groupedCards;
  renderSoldProductsPage();
};

/* Renderiza tarjetas de productos del usuario. */
const renderMyProducts = (products) => {
  if (!productsGrid || !productsEmpty) return;
  productsGrid.innerHTML = "";
  if (!Array.isArray(products) || products.length === 0) {
    const emptyText = productsEmpty.querySelector("p");
    const hasDateFilter = (publishedProductsFrom instanceof HTMLInputElement && publishedProductsFrom.value)
      || (publishedProductsTo instanceof HTMLInputElement && publishedProductsTo.value);
    if (emptyText) emptyText.textContent = hasDateFilter
      ? "No encontramos publicaciones en ese rango de fechas."
      : "Todavía no publicaste productos.";
    productsEmpty.classList.remove("ab-is-hidden");
    return;
  }
  productsEmpty.classList.add("ab-is-hidden");
  products.forEach((product) => {
    const card = document.createElement("article");
    card.className = "ab-provider-product-card ab-sales-product-card ab-published-summary-card";
    const safeImageUrl = escapeHtml(product.image_url || "/logo2.svg");
    const safeTitle = escapeHtml(product.title || "Sin título");
    const safeCurrency = escapeHtml(product.currency || "ARS");
    const safeLocation = escapeHtml(formatProductLocations(product.locations, product.location));
    const safeProductId = String(product.id || "").trim();
    const monthly = product.publication_type === "monthly";
    const monthlyTiming = getMonthlyPublicationTiming({
      status: product.publication_status,
      expiresAt: product.publication_expires_at,
    });
    const monthlyExpired = monthly && monthlyTiming.expired;
    const canRenewMonthly = monthly && monthlyTiming.renewalAvailable;
    const expiryLabel = product.publication_expires_at ? formatDate(product.publication_expires_at) : "";
    const remainingLabel = monthlyTiming.active ? formatPublicationRemaining(monthlyTiming.remainingMs) : "";
    const publicationStatus = String(product.publication_status ?? "").trim().toLowerCase();
    const contractStatusLabel = monthlyExpired
      ? "Vencido"
      : publicationStatus === "active"
        ? "Activo"
        : publicationStatus === "cancelled"
          ? "Cancelado"
          : publicationStatus === "pending_payment"
            ? "Pago pendiente"
            : "Pendiente";
    card.innerHTML = `
      <img
        class="ab-provider-product-card__image"
        src="${safeImageUrl}"
        alt="${safeTitle}"
        loading="lazy"
        decoding="async"
      />
      <div class="ab-category-product-heading">
        <h2>${safeTitle}</h2>
        <div class="ab-provider-product-card__meta">
          <p class="ab-provider-product-card__price">
            $${formatPrice(product.price)} <span>${safeCurrency}</span>
          </p>
        </div>
      </div>
      <div class="ab-published-summary-card__status">
        <p class="ab-provider-product-card__code">Publicación: ${monthly ? `Mensual${expiryLabel ? ` · vence ${expiryLabel}` : ""}` : "Permanente"}</p>
        <p class="ab-provider-product-card__description">Estado: <strong class="ab-card-status-highlight">${contractStatusLabel}</strong></p>
      </div>
      <ul class="ab-provider-product-card__details">
        <li>Ubicación: <strong>${safeLocation}</strong></li>
        <li>Entrega: <strong>${formatDelivery(product.delivery_methods)}</strong></li>
        <li>Stock: <strong>${Math.max(0, Number(product.stock ?? 0))}</strong></li>
        ${monthlyTiming.active ? `<li>Tiempo restante: <strong>${remainingLabel}</strong></li>` : ""}
      </ul>
      <div class="ab-provider-product-card__actions ab-provider-product-card__actions--split">
        <a
          class="ab-featured-products-detail"
          href="${escapeHtml(getProductDetailHref(safeProductId))}"
          ${safeProductId ? "" : 'aria-disabled="true"'}
        >
          <img src="/icons/detalle.svg" alt="" aria-hidden="true" />
          <span>Detalle</span>
        </a>
        <a class="ab-provider-product-card__button ab-provider-product-card__button--ghost" href="/vender/productos?edit=${encodeURIComponent(safeProductId)}">Editar</a>
        ${monthly ? `<button type="button" class="ab-provider-product-card__button ab-provider-product-card__button--buy" data-pay-publication="${escapeHtml(safeProductId)}" ${canRenewMonthly ? "" : "disabled"}>${monthlyTiming.active ? "Renovar" : "Pagar publicación"}</button>` : ""}
        <button
          type="button"
          class="ab-provider-product-card__button ab-provider-product-card__button--ghost"
          data-delete-product="${escapeHtml(product.id)}"
        >
          Borrar
        </button>
      </div>
    `;
    productsGrid.appendChild(card);
  });
};

const deletePublishedProduct = async (productId, triggerButton) => {
  if (!productId || !currentUserId) return;
  if (triggerButton instanceof HTMLButtonElement) {
    triggerButton.disabled = true;
    triggerButton.setAttribute("aria-busy", "true");
  }

  try {
    await authorizedJson(`/api/products/${encodeURIComponent(productId)}`, { method: "DELETE" });

    await loadPublishedProducts({ force: true });
  } catch (error) {
    if (publishedProductsStatus) publishedProductsStatus.textContent = error instanceof Error ? error.message : "No se pudo borrar la publicación.";
  } finally {
    if (triggerButton instanceof HTMLButtonElement) {
      triggerButton.disabled = false;
      triggerButton.removeAttribute("aria-busy");
    }
  }
};

const openDeleteModal = (productId, triggerButton) => {
  if (!deleteModal || !productId) return;
  pendingDeleteProductId = productId;
  pendingDeleteTrigger = triggerButton ?? null;
  deleteModal.classList.remove("ab-is-hidden");
  deleteModal.setAttribute("aria-hidden", "false");
  deleteModalConfirm?.focus();
};

const closeDeleteModal = () => {
  if (!deleteModal) return;
  if (deleteModal.contains(document.activeElement)) {
    if (pendingDeleteTrigger instanceof HTMLElement) {
      pendingDeleteTrigger.focus();
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }
  pendingDeleteProductId = "";
  pendingDeleteTrigger = null;
  deleteModal.classList.add("ab-is-hidden");
  deleteModal.setAttribute("aria-hidden", "true");
};


const ensureCurrentUser = async () => {
  const { data: sessionData } = await supabase.auth.getSession();
  const nextUserId = String(sessionData?.session?.user?.id ?? "").trim();
  if (!nextUserId) {
    currentUserId = "";
    await teardownSalesRealtime();
    return false;
  }
  if (currentUserId && currentUserId !== nextUserId) {
    await teardownSalesRealtime();
    lastPublishedProductsSignature = "";
    lastSoldProductsSignature = "";
  }
  currentUserId = nextUserId;
  return true;
};

const clearSoldProductsView = () => {
  soldProductsRequestId += 1;
  soldProductsLoaded = false;
  soldProductCards = [];
  lastSoldProductsSignature = "";
  lastSoldProductsItems = [];
  soldProductsPaginationState = { page: 1, pageSize: 5, total: 0, totalPages: 0 };
  soldProductsList?.replaceChildren();
  soldProductsPagination?.replaceChildren();
  soldProductsPagination?.classList.add("ab-is-hidden");
  soldProductsEmpty?.classList.add("ab-is-hidden");
  if (soldProductsStatus) soldProductsStatus.textContent = "";
  if (!publishedProductsLoaded) void teardownSalesRealtime();
};

const clearPublishedProductsView = () => {
  if (publishedProductsFrom instanceof HTMLInputElement) publishedProductsFrom.value = "";
  if (publishedProductsTo instanceof HTMLInputElement) publishedProductsTo.value = "";
  publishedProductsLoaded = false;
  publishedProductsRequestId += 1;
  publishedProductsPage = 1;
  publishedProductsPagination?.replaceChildren();
  lastPublishedProductsSignature = "";
  productsGrid?.replaceChildren();
  productsEmpty?.classList.add("ab-is-hidden");
  if (publishedProductsStatus) publishedProductsStatus.textContent = "";
  if (!soldProductsLoaded) void teardownSalesRealtime();
};

const markSaleDispatchOnServer = async ({ orderId, productId, status }) => {
  const safeOrderId = String(orderId ?? "").trim();
  const safeProductId = String(productId ?? "").trim();
  const safeStatus = String(status ?? "").trim();
  if (!safeOrderId || !safeProductId) {
    return { ok: false, error: "Faltan datos de venta para actualizar la entrega." };
  }
  if (!safeStatus) {
    return { ok: false, error: "Falta el estado de entrega." };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { ok: false, error: "Sesion expirada." };

  const response = await fetch("/api/sales-dispatch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ orderId: safeOrderId, productId: safeProductId, status: safeStatus }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, error: String(payload?.error ?? "No se pudo guardar el estado de entrega.") };
  }
  return { ok: true, error: "" };
};

/* Carga y resume ventas de productos del usuario autenticado. */
const loadSoldProducts = async ({ page = soldProductsPage } = {}) => {
  if (!soldProductsList || !soldProductsEmpty || !soldProductsStatus) return;
  const requestId = ++soldProductsRequestId;
  soldProductsStatus.textContent = "Cargando productos vendidos...";

  const hasCurrentUser = await ensureCurrentUser();
  if (requestId !== soldProductsRequestId) return;
  if (!hasCurrentUser) {
    soldProductsStatus.textContent = "";
    renderSoldProducts([]);
    lastSoldProductsSignature = "empty";
    lastSoldProductsItems = [];
    return;
  }

  try {
    soldProductsLoaded = true;
    const { data: sessionData } = await supabase.auth.getSession();
    if (requestId !== soldProductsRequestId) return;
    const token = sessionData?.session?.access_token;
    const from = soldProductsFrom instanceof HTMLInputElement ? soldProductsFrom.value : "";
    const to = soldProductsTo instanceof HTMLInputElement ? soldProductsTo.value : "";
    const pendingOnly = soldProductsDispatchFilter instanceof HTMLInputElement && soldProductsDispatchFilter.checked;
    const { items, pagination, error } = await fetchSalesList(token, { from, to, pendingOnly, page });
    if (requestId !== soldProductsRequestId) return;
    if (error) {
      soldProductsStatus.textContent = error;
      renderSoldProducts([]);
      return;
    }

    soldProductsPage = pagination.page;
    soldProductsPaginationState = pagination;
    const nextSoldSignature = `${pagination.page}|${pagination.total}|${buildSoldProductsSignature(items)}`;
    soldProductsStatus.textContent = "";
    lastSoldProductsItems = items;
    if (nextSoldSignature !== lastSoldProductsSignature) {
      renderSoldProducts(items);
      lastSoldProductsSignature = nextSoldSignature;
    }
    await setupSalesRealtime();
    /* El aviso se muestra al confirmar una acción de despacho. Comparar páginas
       distintas produciría falsos positivos porque cada una trae cinco ventas. */
    markLatestSaleSeen(items);
  } catch {
    if (requestId !== soldProductsRequestId) return;
    soldProductsStatus.textContent = "";
    renderSoldProducts([]);
  }
};

/* Consulta una página del catálogo propio y conserva filtros y límites de RLS. */
const loadPublishedProducts = async ({ page = publishedProductsPage } = {}) => {
  if (!productsGrid || !productsEmpty || !isSalesPageActive()) return;
  const requestId = ++publishedProductsRequestId;
  try {
    if (publishedProductsStatus) publishedProductsStatus.textContent = "Cargando productos publicados...";
    const hasUser = await ensureCurrentUser();
    if (requestId !== publishedProductsRequestId) return;
    if (!hasUser) throw new Error("session_missing");
    publishedProductsLoaded = true;
    const from = publishedProductsFrom instanceof HTMLInputElement ? publishedProductsFrom.value : "";
    const to = publishedProductsTo instanceof HTMLInputElement ? publishedProductsTo.value : "";
    const applyFilters = (query) => {
      let filtered = query.eq("user_id", currentUserId);
      if (from) filtered = filtered.gte("created_at", `${from}T00:00:00.000Z`);
      if (to) filtered = filtered.lte("created_at", `${to}T23:59:59.999Z`);
      return filtered;
    };
    const counted = await applyFilters(supabase.from("products").select("id", { count: "exact", head: true }));
    if (counted.error) throw counted.error;
    const total = counted.count ?? 0;
    const totalPages = Math.ceil(total / 5);
    const current = Math.min(Math.max(1, Number(page) || 1), Math.max(1, totalPages));
    const offset = (current - 1) * 5;
    const query = applyFilters(supabase.from("products").select("id,title,description,price,currency,image_url,location,locations,delivery_methods,pickup_address,stock,publication_type,publication_status,publication_expires_at,created_at"));
    const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 4);
    if (requestId !== publishedProductsRequestId) return;
    if (error) throw error;
    publishedProductsPage = current;
    const safeProducts = data ?? [];
    const signature = `${current}|${total}|${buildPublishedProductsSignature(safeProducts)}`;
    if (signature !== lastPublishedProductsSignature) {
      renderMyProducts(safeProducts);
      lastPublishedProductsSignature = signature;
    }
    if (publishedProductsPagination) {
      publishedProductsPagination.classList.toggle("ab-is-hidden", totalPages <= 1);
      publishedProductsPagination.replaceChildren();
      if (totalPages > 1) {
        const previous = document.createElement("button");
        previous.type = "button";
        previous.className = "ab-sales-pagination__button";
        previous.dataset.publishedPage = String(current - 1);
        previous.disabled = current <= 1;
        previous.textContent = "Anterior";
        const summary = document.createElement("span");
        summary.className = "ab-sales-pagination__summary";
        summary.textContent = `Página ${current} de ${totalPages} · ${total} publicaciones`;
        const next = document.createElement("button");
        next.type = "button";
        next.className = "ab-sales-pagination__button";
        next.dataset.publishedPage = String(current + 1);
        next.disabled = current >= totalPages;
        next.textContent = "Siguiente";
        publishedProductsPagination.append(previous, summary, next);
      }
    }
    if (publishedProductsStatus) publishedProductsStatus.textContent = "";
    await setupSalesRealtime();
  } catch {
    if (requestId !== publishedProductsRequestId) return;
    if (publishedProductsStatus) publishedProductsStatus.textContent = "No se pudieron cargar los productos publicados.";
  }
};

const loadPendingPayments = async () => {
  if (!pendingPaymentsList || !pendingPaymentsEmpty) return;
  if (pendingPaymentsStatus) pendingPaymentsStatus.textContent = "Consultando Mercado Pago...";
  try {
    const payload = await authorizedJson("/api/mercadopago/pending-payments");
    const items = Array.isArray(payload?.items) ? payload.items : [];
    pendingPaymentsList.replaceChildren();
    pendingPaymentsEmpty.classList.toggle("ab-is-hidden", items.length > 0);
    items.forEach((item) => {
      const card = document.createElement("article");
      card.className = "ab-provider-product-card ab-sales-product-card ab-payment-pending-card";
      const productNames = (item.products ?? []).map((product) => `${product.name} × ${product.qty ?? 1}`).join(", ");
      const kindLabel = item.kind === "mercadopago_pending"
        ? "Pago pendiente en Mercado Pago"
        : item.kind === "preference_only"
          ? "Preferencia creada, sin intento de pago"
          : item.kind === "mercadopago_resolved"
            ? `Estado Mercado Pago: ${item.payment_status || "resuelto"}`
            : "No se pudo verificar ahora";
      card.innerHTML = `
        <h2>${escapeHtml(productNames || "Compra")}</h2>
        <p class="ab-provider-product-card__price">$${formatPrice(item.total_amount)} <span>${escapeHtml(item.currency || "ARS")}</span></p>
        <ul class="ab-provider-product-card__details">
          <li>Estado: <strong class="ab-card-status-highlight">${escapeHtml(kindLabel)}</strong></li>
          <li>Orden: <strong>${escapeHtml(item.order_id)}</strong></li>
          ${item.payment_id ? `<li>Payment ID: <strong>${escapeHtml(item.payment_id)}</strong></li>` : ""}
          ${item.preference_id ? `<li>Preference ID: <strong>${escapeHtml(item.preference_id)}</strong></li>` : ""}
        </ul>`;
      pendingPaymentsList.appendChild(card);
    });
    if (pendingPaymentsStatus) pendingPaymentsStatus.textContent = payload?.connected === false ? "Conectá Mercado Pago para consultar estados reales." : "";
  } catch (error) {
    if (pendingPaymentsStatus) pendingPaymentsStatus.textContent = error instanceof Error ? error.message : "No se pudieron cargar los pagos pendientes.";
  }
};

/* Inicialización y hooks de navegación. */
const initMySalesProducts = () => {
  refreshMySalesNodes();
  bindMySalesEvents();

  if (!isSalesPageActive()) {
    void teardownSalesRealtime();
    return;
  }

  void loadPendingPayments();

  /* Las listas se cargan sólo ante una acción explícita del vendedor. */
};

const teardownMySalesProducts = () => {
  void teardownSalesRealtime();
};

initMySalesProducts();
document.addEventListener("astro:page-load", initMySalesProducts);
document.addEventListener("astro:after-swap", initMySalesProducts);
window.addEventListener("pageshow", initMySalesProducts);
// Al volver desde otra pestaña, consultar cambios que confirmó el comprador.
window.addEventListener("focus", () => {
  if (isSalesPageActive() && soldProductsLoaded) void loadSoldProducts({ page: soldProductsPage });
});
window.addEventListener("pagehide", teardownMySalesProducts);
