/* Carga las publicidades para revisión y nunca habilita acciones fuera del endpoint admin. */
import { supabase } from "../lib/supabaseClient.js";
import { renderAdminAccessState } from "../lib/adminPageAccess.js";
import { formatCurrency, formatDateTime, shortId } from "../lib/displayFormat.js";

const root = document.querySelector("[data-admin-advertising]");
const list = document.getElementById("admin-advertising-list");
const status = document.getElementById("admin-advertising-status");
const filter = document.getElementById("admin-advertising-filter");
const refresh = document.getElementById("admin-advertising-refresh");
const previous = document.getElementById("admin-advertising-prev");
const next = document.getElementById("admin-advertising-next");
const pageLabel = document.getElementById("admin-advertising-page");
const searchForm = document.getElementById("admin-advertising-search-form");
const searchInput = document.getElementById("admin-advertising-search");
let rows = [];
let page = 1;
let search = "";
let hasNext = false;
let loading = false;
let requestVersion = 0;
let paymentsMayBeIncomplete = false;
const setStatus = (text) => { if (status) status.textContent = text; };
const labels = { pending_review: "Pendiente de revisión", approved: "Activa", paid_pending_material: "Falta imagen", awaiting_payment: "Pago pendiente", rejected: "Rechazada", expired: "Vencida", draft: "Borrador", cancelled: "Cancelada", pending: "Pendiente" };
const readable = (value) => labels[value] ?? value ?? "Sin estado";
const node = (tag, className, text) => { const item = document.createElement(tag); if (className) item.className = className; if (text !== undefined) item.textContent = text; return item; };
const getToken = async () => (await supabase.auth.getSession()).data?.session?.access_token || "";
const adminRequest = async (url, options = {}) => { const token = await getToken(); const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers ?? {}) } }); const payload = await response.json().catch(() => ({})); if (renderAdminAccessState({ root, response, payload })) return null; if (!response.ok) throw new Error(payload?.error || "No se pudo completar la revisión."); return payload; };

const render = () => {
  if (!list) return;
  list.replaceChildren();
  if (!rows.length) { list.append(node("div", "ab-cart-empty", "No hay publicidades para este filtro.")); return; }
  for (const ad of rows) {
    const card = node("article", "ab-admin-ad-card");
    const media = node("div", "ab-admin-ad-card__media");
    if (ad.image_url) {
      const image = document.createElement("img");
      image.className = "ab-admin-ad-card__image"; image.src = ad.image_url; image.alt = `Imagen enviada por ${ad.brand_name}`;
      image.loading = "lazy"; image.decoding = "async"; media.append(image);
    } else media.append(node("span", "", "Sin imagen"));
    const body = node("div", "ab-admin-ad-card__body");
    const head = node("div", "ab-admin-ad-card__head");
    const title = node("div", "ab-admin-ad-card__title"); title.append(node("p", "ab-admin-dashboard__eyebrow", `PUBLICIDAD · ${shortId(ad.id)}`), node("h3", "", ad.brand_name));
    head.append(title, node("span", `ab-admin-overview__status ${ad.status === "approved" ? "is-ok" : ad.status === "pending_review" ? "is-warning" : ""}`, ad.archived_at ? "Retirada" : readable(ad.status)));
    body.append(head);
    const facts = node("div", "ab-admin-ad-card__facts");
    const latest = ad.payments?.[0];
    for (const [label, value] of [["Usuario", shortId(ad.user_id)], ["Pago", latest ? `${formatCurrency(latest.amount, { currency: latest.currency || "ARS", maximumFractionDigits: 0 })} · ${readable(latest.status)}` : paymentsMayBeIncomplete ? "No encontrado en esta muestra" : "Sin comprobante"], ["Creada", formatDateTime(ad.created_at)], ["Vence", ad.expires_at ? formatDateTime(ad.expires_at) : "Sin vigencia"]]) { const fact = node("span"); fact.append(node("small", "", label), node("strong", "", value)); facts.append(fact); }
    body.append(facts);
    if (ad.review_note) body.append(node("p", "ab-admin-overview__notice is-info", `Motivo registrado: ${ad.review_note}`));
    if (ad.archived_at) body.append(node("p", "ab-admin-overview__notice is-info", "Retirada por su titular. Si tiene un pago acreditado, revisá el comprobante antes de resolverlo."));
    if (ad.image_url) {
      // La pieza completa queda disponible sin agrandar todas las tarjetas.
      const preview = node("details", "ab-admin-ad-card__preview");
      preview.append(node("summary", "", "Ver imagen completa"));
      const full = document.createElement("img"); full.alt = `Vista completa de ${ad.brand_name}`; full.loading = "lazy"; full.dataset.previewSrc = ad.image_url;
      preview.addEventListener("toggle", () => { if (preview.open && !full.src) full.src = full.dataset.previewSrc; });
      preview.append(full); body.append(preview);
    }
    if (!ad.archived_at && ad.status === "pending_review") { const controls = node("div", "ab-admin-advertising__review"); const reason = document.createElement("textarea"); reason.placeholder = "Motivo opcional al aprobar, obligatorio si rechazás."; reason.setAttribute("aria-label", `Motivo de revisión de ${ad.brand_name}`); reason.maxLength = 300; reason.dataset.reviewReason = ad.id; const approve = node("button", "ab-admin-primary-button", "Aprobar 30 días"); approve.type = "button"; approve.dataset.reviewAction = "approve"; approve.dataset.advertisementId = ad.id; const reject = node("button", "ab-secondary-button", "Rechazar"); reject.type = "button"; reject.dataset.reviewAction = "reject"; reject.dataset.advertisementId = ad.id; controls.append(reason, approve, reject); body.append(controls); }
    card.append(media, body);
    list.append(card);
  }
};
const updatePagination = () => {
  if (previous) previous.disabled = loading || page <= 1;
  if (next) next.disabled = loading || !hasNext;
  if (pageLabel) pageLabel.textContent = `Página ${page}`;
};
const load = async () => {
  const version = ++requestVersion;
  loading = true; updatePagination(); setStatus("Cargando publicidades...");
  try {
    const query = new URLSearchParams({ page: String(page), status: filter?.value || "all", search });
    const payload = await adminRequest(`/api/admin/advertisements?${query}`);
    if (version !== requestVersion || !payload) return;
    rows = payload.advertisements ?? []; hasNext = payload.hasNext === true;
    paymentsMayBeIncomplete = payload.paymentsMayBeIncomplete === true;
    render();
    setStatus(`${rows.length} publicidades en esta página.${paymentsMayBeIncomplete ? " Los comprobantes corresponden a una muestra limitada." : ""}`);
  } catch (error) { if (version === requestVersion) { list?.replaceChildren(); hasNext = false; setStatus(error.message); } }
  finally { if (version === requestVersion) { loading = false; updatePagination(); } }
};
list?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-review-action]"); if (!button) return;
  const id = button.dataset.advertisementId; const action = button.dataset.reviewAction;
  const reason = list.querySelector(`[data-review-reason="${CSS.escape(id)}"]`)?.value || "";
  const controls = button.closest(".ab-admin-advertising__review");
  const buttons = [...controls.querySelectorAll("button")];
  try {
    buttons.forEach((item) => { item.disabled = true; });
    setStatus("Guardando revisión...");
    const result = await adminRequest("/api/admin/advertisements", { method: "POST", body: JSON.stringify({ advertisement_id: id, action, reason }) });
    if (result) await load();
  } catch (error) { setStatus(error.message); }
  finally { buttons.forEach((item) => { item.disabled = false; }); }
});
filter?.addEventListener("change", () => { page = 1; void load(); });
searchForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = String(searchInput?.value || "").trim().replace(/\s+/gu, " ");
  if (value && !/^[\p{L}\p{N} '\-]{2,60}$/u.test(value)) {
    setStatus("Ingresá al menos 2 letras o números, o el código de 8 caracteres.");
    return;
  }
  search = value; page = 1; void load();
});
previous?.addEventListener("click", () => { if (!loading && page > 1) { page -= 1; void load(); } });
next?.addEventListener("click", () => { if (!loading && hasNext) { page += 1; void load(); } });
refresh?.addEventListener("click", load); load();

