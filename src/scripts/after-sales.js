/* Interfaz de posventa compartida por compras y ventas. */
import { supabase } from "../lib/supabaseClient";
import { beginPendingAction } from "../lib/uiPendingAction.js";

const panel = document.querySelector("[data-after-sales-panel]");
const role = panel?.getAttribute("data-after-sales-panel");
const list = panel?.querySelector("[data-after-sales-cases]");
const message = panel?.querySelector("[data-after-sales-message]");
const stockList = panel?.querySelector("[data-after-sales-stock]");
const historyPanel = document.querySelector("[data-after-sales-history-panel]");
const historyList = historyPanel?.querySelector("[data-after-sales-history-list]");
// El componente conserva sus estilos al ubicarse después de compras o ventas.
const historyPlacement = document.querySelector("[data-after-sales-history-placement]");
if (historyPanel && historyPlacement) historyPlacement.append(historyPanel);
const dialog = document.querySelector("[data-after-sales-dialog]");
const form = document.querySelector("[data-after-sales-form]");
const refundDialog = document.querySelector("[data-after-sales-refund-dialog]");
const refundForm = document.querySelector("[data-after-sales-refund-form]");
let available = false;
let activeCases = [];
let currentOrder = "";
let refundOrder = "";
let refundCase = "";
let refundQuote = null;

const labels = {
  requested: "Solicitud recibida", accepted: "Solicitud aceptada", awaiting_return: "Esperando devolución",
  received: "Producto recibido", exchange_processing: "Reemplazo listo para entregar",
  refund_processing: "Reembolso en proceso", completed: "Finalizada", withdrawn: "Retirada", needs_review: "En revisión",
};
const eventLabels = {
  requested: "Solicitud creada", seller_refund_requested: "Reembolso iniciado por el vendedor",
  replacement_reserved: "Reemplazo reservado", replacement_released: "Reemplazo liberado",
  return_received: "Devolución recibida", replacement_ready: "Reemplazo listo para entregar",
  replacement_received: "Reemplazo recibido", withdrawn: "Solicitud retirada",
  refund_prepared: "Reembolso preparado", refund_submitted: "Reembolso solicitado a Mercado Pago",
  refund_needs_review: "Reembolso en revisión", refund_confirmed: "Reembolso confirmado",
  review_requested: "Se pidió ayuda a administración", review_note: "Respuesta de administración", review_resumed: "Gestión reanudada",
};

/* Construye texto con textContent para no interpretar lo escrito por otra persona. */
function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/* Las API validan nuevamente la sesión y la relación con cada compra. */
async function request(url, payload) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) return { ok: false, error: "Iniciá sesión para continuar." };
  try {
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(payload ? { "Content-Type": "application/json" } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      cache: "no-store",
    });
    const json = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, ...json } : { ok: false, error: json.error || "No se pudo completar la acción." };
  } catch {
    return { ok: false, error: "No se pudo conectar. Intentá nuevamente." };
  }
}

/* Cada acción vuelve a consultar el estado autorizado después de ejecutarse. */
async function perform(button, payload) {
  const scope = button.closest(".ab-after-sales-case");
  const finish = beginPendingAction(scope, button, "Guardando cambios…");
  if (!finish) return;
  try {
    const result = await request("/api/after-sales-actions", payload);
    if (!result.ok) { if (message) message.textContent = result.error; return; }
    await refresh();
    if (message) message.textContent = "La gestión se actualizó.";
  } catch {
    if (message) message.textContent = "No se pudo completar la acción. Revisá su estado antes de intentar de nuevo.";
  } finally { finish(); }
}

function button(text) {
  // Reutiliza el botón elevado de la aplicación para acciones de posventa.
  const node = element("button", text, "ab-provider-product-card__button ab-provider-product-card__button--buy ab-after-sales-case__action");
  node.type = "button";
  return node;
}

/* El vendedor debe confirmar la recepción antes de decidir el destino del stock. */
function addStockDecision(card, callback) {
  const label = element("label");
  const checkbox = element("input");
  checkbox.type = "checkbox";
  label.append(checkbox, document.createTextNode(" Confirmo que tengo el producto en mi poder"));
  const select = element("select");
  select.setAttribute("aria-label", "Destino del producto recibido");
  for (const [value, text] of [["", "Elegí qué hacer con el stock"], ["restock", "Volver a poner en stock"], ["do_not_restock", "No volver a poner en stock"]]) {
    const option = element("option", text); option.value = value; select.append(option);
  }
  const save = button("Guardar decisión");
  save.addEventListener("click", () => {
    if (!checkbox.checked || !select.value) {
      if (message) message.textContent = "Confirmá que tenés el producto y elegí qué hacer con el stock.";
      return;
    }
    void callback(save, select.value);
  });
  card.append(label, select, save);
}

/* El vendedor elige una publicación propia; el servidor confirma stock y propiedad. */
async function addReplacementChoice(card, claim) {
  const result = await request(`/api/after-sales-actions?caseId=${encodeURIComponent(claim.id)}`);
  if (!result.ok) { card.append(element("p", result.error)); return; }
  const products = Array.isArray(result.products) ? result.products : [];
  if (!products.length) { card.append(element("p", "No hay publicaciones disponibles con stock suficiente.")); return; }
  const select = element("select"); select.setAttribute("aria-label", "Producto de reemplazo");
  const blank = element("option", "Elegí el reemplazo"); blank.value = ""; select.append(blank);
  for (const product of products) {
    const option = element("option", `${product.title || "Producto"} · $${Number(product.price || 0).toLocaleString("es-AR")} ${product.currency || "ARS"}`);
    option.value = String(product.id); select.append(option);
  }
  const save = button("Reservar reemplazo");
  save.addEventListener("click", () => {
    if (!select.value) { if (message) message.textContent = "Elegí una publicación."; return; }
    void perform(save, { action: "choose_replacement", caseId: claim.id, productId: select.value });
  });
  card.append(element("p", "La elección reserva unidades del reemplazo. No genera un nuevo cobro."), select, save);
}

/* Muestra el estado de cada caso solo a sus participantes. */
function renderCase(claim) {
  const card = element("article", "", "ab-after-sales-case");
  // La tarjeta de venta puede llevar al reclamo correspondiente sin abrir un pago.
  card.dataset.afterSalesOrder = String(claim.order_id || "");
  card.tabIndex = -1;
  // Cabecera y datos se construyen con texto seguro, sin interpretar entradas del usuario.
  const heading = element("div", "", "ab-after-sales-case__heading");
  const headingText = element("div", "", "ab-after-sales-case__heading-text");
  headingText.append(
    element("span", claim.kind === "exchange" ? "Cambio de producto" : "Reembolso total", "ab-after-sales-case__eyebrow"),
    element("strong", `Compra #${String(claim.order_id).slice(0, 8).toUpperCase()}`, "ab-after-sales-case__title"),
  );
  const tone = claim.status === "completed" ? "is-complete" : ["needs_review", "withdrawn"].includes(claim.status) ? "is-neutral" : "is-active";
  const state = element("span", labels[claim.status] || "En revisión", `ab-after-sales-case__state ${tone}`);
  heading.append(headingText, state);
  const facts = element("dl", "", "ab-after-sales-case__facts");
  const addFact = (label, value) => {
    const fact = element("div", "", "ab-after-sales-case__fact");
    fact.append(element("dt", label), element("dd", String(value ?? "") || "Sin especificar"));
    facts.append(fact);
  };
  addFact("Producto", claim.item_name);
  addFact("Cantidad", claim.quantity);
  addFact("Motivo", claim.reason);
  if (claim.replacement_name) addFact("Reemplazo", claim.replacement_name);
  card.append(heading, facts);
  if (Array.isArray(claim.events) && claim.events.length) {
    const history = element("details", "", "ab-after-sales-case__history");
    history.append(element("summary", "Ver historial"));
    const entries = element("ol", "", "ab-after-sales-case__timeline");
    for (const event of claim.events) {
      const entry = element("li", "", "ab-after-sales-case__event");
      const date = new Date(event.created_at);
      entry.append(element("strong", eventLabels[event.event] || "Actualización"));
      if (!Number.isNaN(date.valueOf())) entry.append(element("time", date.toLocaleString("es-AR")));
      if (event.note) entry.append(element("p", event.note, "ab-after-sales-case__note"));
      entries.append(entry);
    }
    history.append(entries); card.append(history);
  }
  if (role === "seller" && claim.kind === "exchange" && claim.status === "requested") void addReplacementChoice(card, claim);
  if (role === "seller" && claim.kind === "refund" && ["requested", "accepted"].includes(claim.status)) {
    const refund = button("Reembolsar compra completa");
    refund.addEventListener("click", () => void openRefund(claim.order_id, claim.id));
    card.append(refund);
  }
  if (role === "seller" && claim.kind === "refund" && ["refund_processing", "needs_review"].includes(claim.status)) {
    const check = button("Consultar estado en Mercado Pago");
    check.addEventListener("click", async () => {
      const finish = beginPendingAction(card, check, "Consultando estado…");
      if (!finish) return;
      try {
        const result = await request("/api/after-sales-refunds", { action: "check", orderId: claim.order_id });
        await refresh();
        if (message) message.textContent = result.ok
          ? result.status === "confirmed" ? "Mercado Pago confirmó el reembolso." : "Mercado Pago todavía no informó el reembolso total."
          : result.error;
      } catch { if (message) message.textContent = "No se pudo consultar el estado. Intentá nuevamente."; }
      finally { finish(); }
    });
    card.append(check);
  }
  if (role === "seller" && claim.kind === "exchange" && claim.status === "awaiting_return") {
    addStockDecision(card, (save, decision) => perform(save, { action: "receive_exchange", caseId: claim.id, received: true, decision }));
    const change = button("Elegir otro reemplazo");
    change.addEventListener("click", () => void perform(change, { action: "release_replacement", caseId: claim.id }));
    card.append(change);
  }
  if (role === "seller" && claim.kind === "exchange" && claim.status === "received") {
    const ready = button("Reemplazo listo para entregar");
    ready.addEventListener("click", () => void perform(ready, { action: "replacement_ready", caseId: claim.id }));
    card.append(ready);
  }
  if (role === "buyer" && claim.kind === "exchange" && claim.status === "exchange_processing") {
    const received = button("Confirmo que recibí el reemplazo");
    received.addEventListener("click", () => void perform(received, { action: "replacement_received", caseId: claim.id }));
    card.append(received);
  }
  if (role === "buyer" && claim.status === "requested") {
    const withdraw = button("Retirar solicitud");
    withdraw.addEventListener("click", () => void perform(withdraw, { action: "withdraw_request", caseId: claim.id }));
    card.append(withdraw);
  }
  if (!["completed", "withdrawn", "needs_review"].includes(claim.status)) {
    const review = element("details", "", "ab-after-sales-case__help"); review.append(element("summary", "Pedir ayuda a administración"));
    const note = element("textarea"); note.maxLength = 1000; note.setAttribute("aria-label", "Motivo de la consulta a administración");
    const send = button("Enviar consulta");
    send.addEventListener("click", () => {
      if (note.value.trim().length < 5) { if (message) message.textContent = "Contanos brevemente qué pasó."; return; }
      void perform(send, { action: "request_review", caseId: claim.id, note: note.value });
    });
    review.append(element("p", "Este mensaje será visible para ambas partes y administración."), note, send); card.append(review);
  }
  return card;
}

function exposeRequestButtons() {
  if (!available) return;
  const selector = role === "buyer" ? "[data-after-sales-request]" : "[data-after-sales-refund]";
  document.querySelectorAll(selector).forEach((node) => {
    node.hidden = false; node.classList.remove("ab-is-hidden");
  });
  if (role === "seller") {
    const pausedOrders = new Set(activeCases.map((claim) => String(claim.order_id)));
    // Una gestión abierta se revisa antes de ofrecer otra devolución.
    document.querySelectorAll("[data-after-sales-refund]").forEach((node) => {
      const label = pausedOrders.has(String(node.dataset.afterSalesRefund || "")) ? "Revisar reclamo" : "Reembolsar compra";
      if (node.textContent !== label) node.textContent = label;
    });
    document.querySelectorAll("[data-dispatch-sale]").forEach((node) => {
      if (!(node instanceof HTMLButtonElement)) return;
      const pause = pausedOrders.has(String(node.dataset.dispatchSale || ""));
      if (pause && node.dataset.afterSalesPaused !== "true") {
        node.dataset.afterSalesOldText = node.textContent?.trim() || "";
        node.dataset.afterSalesOldDisabled = String(node.disabled);
        node.dataset.afterSalesPaused = "true";
        node.disabled = true; node.setAttribute("aria-disabled", "true"); node.textContent = "Solicitud en curso";
      } else if (!pause && node.dataset.afterSalesPaused === "true") {
        node.disabled = node.dataset.afterSalesOldDisabled === "true";
        node.setAttribute("aria-disabled", String(node.disabled));
        node.textContent = node.dataset.afterSalesOldText || "Continuar";
        delete node.dataset.afterSalesPaused;
      }
    });
  }
}

/* Si la migración no está instalada, la función queda oculta y no afecta otras páginas. */
async function refresh() {
  if (!panel || !list) return;
  const result = await request("/api/after-sales");
  available = result.ok;
  if (!available) return;
  const cases = (result.cases ?? []).filter((item) => item.role === role);
  activeCases = cases.filter((item) => !["completed", "withdrawn"].includes(item.status));
  // Las solicitudes cerradas siguen accesibles sin desplazar los listados.
  const closedCases = cases.filter((item) => ["completed", "withdrawn"].includes(item.status));
  list.replaceChildren(...activeCases.map(renderCase));
  historyList?.replaceChildren(...closedCases.map(renderCase));
  if (historyPanel) historyPanel.hidden = closedCases.length === 0;
  let holds = [];
  if (role === "seller" && stockList) {
    const stock = await request("/api/after-sales-actions?view=stock");
    holds = stock.ok && Array.isArray(stock.holds) ? stock.holds : [];
    stockList.replaceChildren();
    for (const hold of holds) {
      const card = element("article", "", "ab-after-sales-case");
      card.append(element("strong", `Compra #${String(hold.order_id).slice(0, 8).toUpperCase()} · ${hold.product_name} · ${hold.quantity} unidad(es)`));
      addStockDecision(card, (save, decision) => perform(save, { action: "decide_refunded_stock", orderId: hold.order_id, productId: hold.product_id, received: true, decision }));
      stockList.append(card);
    }
  }
  panel.hidden = activeCases.length === 0 && holds.length === 0;
  exposeRequestButtons();
}

/* Presenta el total de la orden antes de solicitar un movimiento irreversible. */
async function openRefund(orderId, caseId = "") {
  if (!(refundDialog instanceof HTMLDialogElement) || !(refundForm instanceof HTMLFormElement)) return;
  refundOrder = String(orderId || ""); refundCase = String(caseId || "");
  refundQuote = null;
  const summary = refundForm.querySelector("[data-after-sales-refund-summary]");
  const output = refundForm.querySelector("[data-after-sales-refund-message]");
  const submit = refundForm.querySelector('button[type="submit"]');
  if (summary) summary.textContent = "Consultando el importe…";
  if (output) output.textContent = "";
  if (submit instanceof HTMLButtonElement) submit.disabled = true;
  refundDialog.showModal();
  const requestedOrder = refundOrder;
  const result = await request(`/api/after-sales-refunds?orderId=${encodeURIComponent(requestedOrder)}`);
  if (!refundDialog.open || refundOrder !== requestedOrder) return;
  if (!result.ok) { if (output) output.textContent = result.error; return; }
  refundQuote = { amount: result.amount, currency: result.currency };
  if (summary) summary.textContent = `Compra #${refundOrder.slice(0, 8).toUpperCase()} · Total: $${Number(result.amount).toLocaleString("es-AR")} ${result.currency || "ARS"}`;
  if (submit instanceof HTMLButtonElement) submit.disabled = false;
}

/* El botón de la card entrega únicamente IDs y etiquetas; la API no confía en ellos. */
document.addEventListener("click", (event) => {
  const trigger = event.target instanceof Element ? event.target.closest("[data-after-sales-request]") : null;
  if (trigger && available && dialog instanceof HTMLDialogElement && form instanceof HTMLFormElement) {
    let items = [];
    try { items = JSON.parse(trigger.dataset.afterSalesItems || "[]"); } catch { return; }
    const select = form.elements.namedItem("item");
    if (!(select instanceof HTMLSelectElement) || !Array.isArray(items)) return;
    select.replaceChildren();
    for (const item of items) {
      const option = element("option", `${item.name || "Producto"} (${item.qty})`); option.value = String(item.id); select.append(option);
    }
    if (!select.options.length) return;
    currentOrder = String(trigger.dataset.afterSalesRequest || "");
    form.reset();
    const output = form.querySelector("[data-after-sales-form-message]"); if (output) output.textContent = "";
    dialog.showModal();
  }
  const refund = event.target instanceof Element ? event.target.closest("[data-after-sales-refund]") : null;
  if (refund && available && role === "seller") {
    const orderId = String(refund.dataset.afterSalesRefund || "");
    if (activeCases.some((claim) => String(claim.order_id) === orderId)) {
      // El reclamo existente conserva el control del flujo y no dispara Mercado Pago.
      const target = Array.from(list?.querySelectorAll("[data-after-sales-order]") || [])
        .find((node) => node.dataset.afterSalesOrder === orderId);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      target?.focus({ preventScroll: true });
      if (message) message.textContent = "Esta venta tiene un reclamo en curso. Revisá su estado antes de continuar.";
    } else void openRefund(orderId);
  }
  if (event.target instanceof Element && event.target.closest("[data-after-sales-close]") && dialog instanceof HTMLDialogElement) dialog.close();
  if (event.target instanceof Element && event.target.closest("[data-after-sales-refund-close]") && refundDialog instanceof HTMLDialogElement) refundDialog.close();
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!(form instanceof HTMLFormElement)) return;
  const values = new FormData(form);
  const output = form.querySelector("[data-after-sales-form-message]");
  const submit = form.querySelector('button[type="submit"]');
  // El texto de confirmación identifica la opción que eligió el comprador.
  const requestType = String(values.get("type") || "");
  if (!["exchange", "refund"].includes(requestType)) {
    if (output) output.textContent = "Elegí si querés un cambio o un reembolso total.";
    return;
  }
  const finish = beginPendingAction(form, submit, "Enviando solicitud…");
  if (!finish) return;
  try {
    const result = await request("/api/after-sales", {
      orderId: currentOrder, itemId: String(values.get("item") || ""), type: requestType,
      quantity: Number(values.get("quantity")), reason: String(values.get("reason") || ""),
    });
    if (!result.ok) { if (output) output.textContent = result.error; return; }
    if (dialog instanceof HTMLDialogElement) dialog.close();
    await refresh();
    if (message) message.textContent = requestType === "refund"
      ? "Tu solicitud de reembolso total quedó registrada."
      : "Tu solicitud de cambio de producto quedó registrada.";
  } catch { if (output) output.textContent = "No se pudo enviar. Revisá su estado antes de intentar nuevamente."; }
  finally { finish(); }
});

refundForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!(refundForm instanceof HTMLFormElement)) return;
  const output = refundForm.querySelector("[data-after-sales-refund-message]");
  const submit = refundForm.querySelector('button[type="submit"]');
  const finish = beginPendingAction(refundForm, submit, "Enviando devolución…");
  if (!finish) return;
  try {
    const result = await request("/api/after-sales-refunds", {
      orderId: refundOrder, caseId: refundCase || null, confirmed: true,
      expectedAmount: refundQuote?.amount, expectedCurrency: refundQuote?.currency,
    });
    if (!result.ok) {
      if (output) output.textContent = result.error;
      await refresh();
      return;
    }
    if (refundDialog instanceof HTMLDialogElement) refundDialog.close();
    await refresh();
    if (message) message.textContent = "Se solicitó el reembolso. Esperamos la confirmación de Mercado Pago.";
  } catch { if (output) output.textContent = "No se pudo confirmar el resultado. Revisá el estado antes de intentar nuevamente."; }
  finally {
    finish();
    // Un reembolso incierto requiere revisar el estado antes de volver a abrirlo.
    if (submit instanceof HTMLButtonElement) submit.disabled = true;
  }
});

if (panel) {
  const observer = new MutationObserver(exposeRequestButtons);
  const cards = document.getElementById(role === "buyer" ? "orders-list" : "my-sold-products-list");
  if (cards) observer.observe(cards, { childList: true, subtree: true });
  void refresh();
}
