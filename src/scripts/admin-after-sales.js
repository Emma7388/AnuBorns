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
    const card = node("article", "", "ab-admin-operation ab-admin-case");
    const header = node("div", "", "ab-admin-case__header");
    const heading = node("div", "", "ab-admin-case__heading");
    heading.append(
      node("span", claim.kind === "exchange" ? "CAMBIO DE PRODUCTO" : "REEMBOLSO TOTAL", "ab-admin-case__type"),
      node("h3", `Compra #${String(claim.order_id).slice(0, 8).toUpperCase()}`)
    );
    const badge = node("span", states[claim.status] || "En revisión", "ab-admin-case__state");
    header.append(heading, badge);
    // Los datos se presentan por separado para facilitar la lectura en móvil.
    const facts = node("dl", "", "ab-admin-case__facts");
    for (const [label, value] of [["Motivo", claim.reason], ["Cantidad", claim.quantity]]) {
      const fact = node("div");
      fact.append(node("dt", label), node("dd", String(value ?? "—")));
      facts.append(fact);
    }
    card.append(header, facts);
    // El enlace es administrativo; el endpoint vuelve a comprobar permisos.
    const orderId = String(claim.order_id || "").trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
      const operation = node("a", "Ver operación y movimientos →", "ab-admin-primary-button ab-admin-case__operation");
      operation.href = `/admin/operaciones?order=${encodeURIComponent(orderId)}`;
      // Recarga completa: los scripts de administración no comparten DOM entre páginas.
      operation.setAttribute("data-astro-reload", "");
      card.append(operation);
    }
    if (claim.events?.length) {
      const history = node("details", "", "ab-admin-case__history"); history.append(node("summary", "Ver historial"));
      const items = node("ol", "", "ab-admin-case__timeline");
      // El historial largo conserva todos sus eventos y permite desplazarse con teclado.
      items.tabIndex = 0;
      items.setAttribute("aria-label", "Historial de la solicitud; desplazate para ver todos los eventos");
      if (claim.events.length > 4) history.append(node("p", "Deslizá para ver todos los movimientos.", "ab-admin-case__history-hint"));
      for (const event of claim.events) {
        const date = new Date(event.created_at);
        const entry = node("li", "", "ab-admin-case__event");
        const description = node("div");
        description.append(node("strong", events[event.event] || "Actualización"));
        if (event.note) description.append(node("p", event.note));
        entry.append(description);
        if (!Number.isNaN(date.valueOf())) {
          const time = node("time", date.toLocaleString("es-AR"));
          time.dateTime = date.toISOString();
          entry.append(time);
        }
        items.append(entry);
      }
      history.append(items); card.append(history);
    }
    if (claim.status === "needs_review") {
      const note = node("textarea"); note.maxLength = 1000; note.placeholder = "Escribí una respuesta visible para comprador y vendedor";
      note.setAttribute("aria-label", "Respuesta visible para comprador y vendedor");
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
      const reply = node("div", "", "ab-admin-case__reply");
      const actions = node("div", "", "ab-admin-case__actions");
      actions.append(save, resume);
      reply.append(node("p", "La respuesta será visible para ambas partes."), note, actions);
      card.append(reply);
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
