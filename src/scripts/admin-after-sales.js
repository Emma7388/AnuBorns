/* Panel de posventa: consulta casos y envía notas que ven ambas partes. */
import { supabase } from "../lib/supabaseClient";
import { beginPendingAction } from "../lib/uiPendingAction.js";
import { renderAdminAccessState } from "../lib/adminPageAccess.js";

const root = document.querySelector("[data-admin-after-sales]");
const list = document.getElementById("admin-after-sales-list");
const status = document.getElementById("admin-after-sales-status");
const filter = document.getElementById("admin-after-sales-filter");
const refreshButton = document.getElementById("admin-after-sales-refresh");
let cases = [];
const states = { requested: "Nueva", accepted: "Aceptada", awaiting_return: "Esperando devolución", received: "Producto recibido", exchange_processing: "Reemplazo listo", refund_processing: "Reembolso en proceso", completed: "Finalizada", withdrawn: "Retirada", needs_review: "Necesita revisión" };
const events = { requested: "Solicitud creada", seller_refund_requested: "Reembolso iniciado por vendedor", replacement_reserved: "Reemplazo reservado", replacement_released: "Reemplazo liberado", return_received: "Devolución recibida", replacement_ready: "Reemplazo listo", replacement_received: "Reemplazo recibido", withdrawn: "Solicitud retirada", refund_prepared: "Reembolso preparado", refund_submitted: "Reembolso solicitado", refund_needs_review: "Reembolso en revisión", refund_confirmed: "Reembolso confirmado", review_requested: "Solicitud de ayuda", review_note: "Nota administrativa", review_resumed: "Gestión reanudada" };

/* El texto de usuarios se inserta como texto, nunca como HTML. */
function node(tag, text = "", className = "") {
  const item = document.createElement(tag); if (text) item.textContent = text; if (className) item.className = className; return item;
}
async function api(options = {}) {
  const token = (await supabase.auth.getSession()).data?.session?.access_token || "";
  const response = await fetch("/api/admin/after-sales", { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { "Content-Type": "application/json" } : {}) }, cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (renderAdminAccessState({ root, response, payload })) return null;
  if (!response.ok) throw Error(payload.error || "No se pudo completar la gestión.");
  return payload;
}
function render() {
  if (!list) return;
  list.replaceChildren();
  const visible = cases.filter((item) => !filter?.value || filter.value === "all" || item.status === filter.value);
  if (!visible.length) { list.append(node("p", "No hay solicitudes para este filtro.")); return; }
  for (const claim of visible) {
    const card = node("article", "", "ab-admin-operation");
    card.append(node("h3", `${claim.kind === "exchange" ? "Cambio" : "Reembolso total"} · Compra #${String(claim.order_id).slice(0, 8).toUpperCase()}`));
    card.append(node("p", `Estado: ${states[claim.status] || "En revisión"}`), node("p", `Motivo: ${claim.reason}`), node("p", `Cantidad: ${claim.quantity}`));
    // El enlace es administrativo; el endpoint vuelve a comprobar permisos.
    const orderId = String(claim.order_id || "").trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
      const operation = node("a", "Ver operación y movimientos", "ab-admin-primary-button");
      operation.href = `/admin/operaciones?order=${encodeURIComponent(orderId)}`;
      // Recarga completa: los scripts de administración no comparten DOM entre páginas.
      operation.setAttribute("data-astro-reload", "");
      card.append(operation);
    }
    if (claim.events?.length) {
      const history = node("details"); history.append(node("summary", "Ver historial"));
      const items = node("ul");
      for (const event of claim.events) {
        const date = new Date(event.created_at);
        const when = Number.isNaN(date.valueOf()) ? "" : ` · ${date.toLocaleString("es-AR")}`;
        items.append(node("li", `${events[event.event] || "Actualización"}${when}${event.note ? `: ${event.note}` : ""}`));
      }
      history.append(items); card.append(history);
    }
    if (claim.status === "needs_review") {
      const note = node("textarea"); note.maxLength = 1000; note.placeholder = "Escribí una respuesta visible para comprador y vendedor";
      const save = node("button", "Guardar respuesta", "ab-admin-primary-button"); save.type = "button";
      const resume = node("button", "Guardar y reanudar", "ab-secondary-button"); resume.type = "button"; resume.disabled = !claim.resume_status;
      const submit = async (_button, shouldResume) => {
        if (note.value.trim().length < 5) { if (status) status.textContent = "Escribí una respuesta de al menos 5 caracteres."; return; }
        // El indicador se ubica entre las dos acciones y evita envíos simultáneos.
        const finish = beginPendingAction(card, save, shouldResume ? "Guardando y reanudando…" : "Guardando respuesta…");
        if (!finish) return;
        try { const result = await api({ method: "POST", body: JSON.stringify({ caseId: claim.id, note: note.value, resume: shouldResume }) }); if (result) await load(); }
        catch (error) { if (status) status.textContent = error.message; }
        finally { finish(); }
      };
      save.addEventListener("click", () => void submit(save, false)); resume.addEventListener("click", () => void submit(resume, true));
      card.append(node("p", "La respuesta será visible para ambas partes."), note, save, resume);
    }
    list.append(card);
  }
}
async function load() {
  try { if (status) status.textContent = "Cargando solicitudes..."; const result = await api(); if (!result) return; cases = result.cases ?? []; render(); if (status) status.textContent = `${cases.length} solicitudes registradas.`; }
  catch (error) { if (status) status.textContent = error.message; }
}
filter?.addEventListener("change", render); refreshButton?.addEventListener("click", () => void load());
void load();
