/* Carga las publicidades para revisión y nunca habilita acciones fuera del endpoint admin. */
import { supabase } from "../lib/supabaseClient.js";
import { renderAdminAccessState } from "../lib/adminPageAccess.js";
import { formatCurrency, formatDateTime, shortId } from "../lib/displayFormat.js";

const root = document.querySelector("[data-admin-advertising]");
const list = document.getElementById("admin-advertising-list");
const status = document.getElementById("admin-advertising-status");
const filter = document.getElementById("admin-advertising-filter");
const refresh = document.getElementById("admin-advertising-refresh");
let rows = [];
const setStatus = (text) => { if (status) status.textContent = text; };
const labels = { pending_review: "Pendiente de revisión", approved: "Activa", paid_pending_material: "Falta imagen", awaiting_payment: "Pago pendiente", rejected: "Rechazada", expired: "Vencida", draft: "Borrador", cancelled: "Cancelada", pending: "Pendiente" };
const readable = (value) => labels[value] ?? value ?? "Sin estado";
const node = (tag, className, text) => { const item = document.createElement(tag); if (className) item.className = className; if (text !== undefined) item.textContent = text; return item; };
const getToken = async () => (await supabase.auth.getSession()).data?.session?.access_token || "";
const adminRequest = async (url, options = {}) => { const token = await getToken(); const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers ?? {}) } }); const payload = await response.json().catch(() => ({})); if (renderAdminAccessState({ root, response, payload })) return null; if (!response.ok) throw new Error(payload?.error || "No se pudo completar la revisión."); return payload; };

const render = () => {
  if (!list) return;
  list.replaceChildren();
  const selected = filter?.value || "all";
  const visible = rows.filter((item) => selected === "all" || item.status === selected);
  if (!visible.length) { list.append(node("div", "ab-cart-empty", "No hay publicidades para este filtro.")); return; }
  for (const ad of visible) {
    const card = node("article", "ab-admin-operation");
    const head = node("div", "ab-admin-operation__head");
    const title = node("div"); title.append(node("p", "ab-admin-dashboard__eyebrow", `Publicidad ${shortId(ad.id)}`), node("h4", "", ad.brand_name));
    head.append(title, node("span", `ab-admin-overview__status ${ad.status === "approved" ? "is-ok" : ad.status === "pending_review" ? "is-warning" : ""}`, ad.archived_at ? "Retirada" : readable(ad.status))); card.append(head);
    if (ad.image_url) { const image = document.createElement("img"); image.className = "ab-admin-advertising__image"; image.src = ad.image_url; image.alt = `Imagen enviada por ${ad.brand_name}`; card.append(image); }
    const facts = node("div", "ab-admin-operation__facts");
    const latest = ad.payments?.[0];
    for (const [label, value] of [["Usuario", shortId(ad.user_id)], ["Pago", latest ? `${formatCurrency(latest.amount, { currency: latest.currency || "ARS", maximumFractionDigits: 0 })} · ${readable(latest.status)}` : "Sin comprobante"], ["Creada", formatDateTime(ad.created_at)], ["Vence", ad.expires_at ? formatDateTime(ad.expires_at) : "Sin vigencia"]]) { const fact = node("span"); fact.append(node("small", "", label), node("strong", "", value)); facts.append(fact); }
    card.append(facts);
    if (ad.review_note) card.append(node("p", "ab-admin-overview__notice is-info", `Motivo registrado: ${ad.review_note}`));
    if (ad.archived_at) card.append(node("p", "ab-admin-overview__notice is-info", "Retirada por su titular. Si tiene un pago acreditado, revisá el comprobante antes de resolverlo."));
    if (!ad.archived_at && ad.status === "pending_review") { const controls = node("div", "ab-admin-advertising__review"); const reason = document.createElement("textarea"); reason.placeholder = "Motivo opcional al aprobar, obligatorio si rechazás."; reason.maxLength = 300; reason.dataset.reviewReason = ad.id; const approve = node("button", "ab-admin-primary-button", "Aprobar 30 días"); approve.type = "button"; approve.dataset.reviewAction = "approve"; approve.dataset.advertisementId = ad.id; const reject = node("button", "ab-secondary-button", "Rechazar"); reject.type = "button"; reject.dataset.reviewAction = "reject"; reject.dataset.advertisementId = ad.id; controls.append(reason, approve, reject); card.append(controls); }
    list.append(card);
  }
};
const load = async () => { try { setStatus("Cargando publicidades..."); const payload = await adminRequest("/api/admin/advertisements"); if (!payload) return; rows = payload.advertisements ?? []; render(); setStatus(`${rows.length} publicidades registradas.`); } catch (error) { setStatus(error.message); } };
list?.addEventListener("click", async (event) => { const button = event.target.closest("[data-review-action]"); if (!button) return; const id = button.dataset.advertisementId; const action = button.dataset.reviewAction; const reason = list.querySelector(`[data-review-reason="${CSS.escape(id)}"]`)?.value || ""; try { button.disabled = true; setStatus("Guardando revisión..."); await adminRequest("/api/admin/advertisements", { method: "POST", body: JSON.stringify({ advertisement_id: id, action, reason }) }); await load(); } catch (error) { setStatus(error.message); button.disabled = false; } });
filter?.addEventListener("change", render); refresh?.addEventListener("click", load); load();

