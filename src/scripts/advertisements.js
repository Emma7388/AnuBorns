/* Gestiona borradores, cobros, imagen y comprobantes sin confiar en datos del DOM. */
import { supabase } from "../lib/supabaseClient.js";
import { formatCurrency, formatDateTime } from "../lib/displayFormat.js";

const ADVERTISEMENT_IMAGE_BUCKET = "advertisement-images";

const root = document.querySelector("[data-advertising-manager]");
const page = document.querySelector("[data-advertising-page]");
const form = document.getElementById("advertisement-create-form");
const statusElement = document.getElementById("advertisement-status");
const list = document.getElementById("advertisement-list");
const filter = document.getElementById("advertisement-status-filter");
let advertisements = [];
let sessionUser = null;
let archiveAvailable = false;
let retirementEnabled = false;
const archiveDialog = document.querySelector("[data-advertisement-archive-dialog]");
const archiveDescription = document.querySelector("[data-advertisement-archive-description]");
let archiveTarget = null;
// Evita consultas duplicadas mientras Mercado Pago confirma el retiro.
let retirementBusy = false;

const setStatus = (message) => { if (statusElement) statusElement.textContent = message; };
/* La sesión se guarda en el navegador; nunca se confía en este salto como control
   de acceso. Las APIs vuelven a validar el Bearer token y la propiedad del dato. */
const redirectToLogin = () => {
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
};
const labels = { draft: "Borrador", awaiting_payment: "Pago pendiente", paid_pending_material: "Pago aprobado · falta imagen", pending_review: "En revisión", approved: "Activa", rejected: "Requiere corrección", expired: "Vencida", cancelled: "Cancelada", pending: "Pendiente" };
const readable = (value) => labels[String(value ?? "")] ?? String(value ?? "Sin estado");
const request = async (url, options = {}) => {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    redirectToLogin();
    throw new Error("Iniciá sesión para administrar publicidad.");
  }
  const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers ?? {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || "No se pudo completar la operación.");
  return payload;
};
const make = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; };

const render = () => {
  if (!list) return;
  list.replaceChildren();
  const selected = filter?.value || "all";
  const rows = advertisements.filter((item) => selected === "archived" ? Boolean(item.archived_at) : !item.archived_at && (selected === "all" || item.status === selected));
  if (!rows.length) { list.append(make("div", "ab-cart-empty", "No hay publicidades para este filtro.")); return; }
  for (const advertisement of rows) {
    // La imagen, el resumen y las acciones comparten la misma tira que las ventas.
    const card = make("article", "ab-advertising-record");
    const media = make("div", "ab-advertising-record__media");
    if (advertisement.image_url) {
      const image = document.createElement("img");
      image.className = "ab-advertising-record__image";
      image.src = advertisement.image_url;
      image.alt = `Material de ${advertisement.brand_name}`;
      image.loading = "lazy";
      media.append(image);
    } else {
      media.append(make("span", "ab-advertising-record__placeholder", "Sin imagen"));
    }
    const content = make("div", "ab-advertising-record__content");
    const head = make("div", "ab-advertising-record__head");
    head.append(make("h3", "", advertisement.brand_name));
    const payments = Array.isArray(advertisement.payments) ? advertisement.payments : [];
    if (payments.length) head.append(make("span", "ab-advertising-record__price", formatCurrency(payments[0].amount, { currency: payments[0].currency || "ARS", maximumFractionDigits: 0 })));
    const details = make("div", "ab-advertising-record__details");
    // Separar el valor permite destacar el estado sin subrayar la etiqueta.
    const status = make("p");
    status.append("Estado: ", make("span", "ab-advertising-record__status", advertisement.archived_at ? "Retirada" : advertisement.retirement_started_at ? "Retiro en verificación" : readable(advertisement.status)));
    details.append(
      status,
      make("p", "", advertisement.expires_at ? `Vence: ${formatDateTime(advertisement.expires_at)}` : "Sin vigencia activa"),
    );
    if (advertisement.review_note) details.append(make("p", "ab-advertising-record__note", `Revisión: ${advertisement.review_note}`));
    // Conservar visibles todos los comprobantes, incluidos los ciclos anteriores.
    if (payments.length) {
      const receipts = make("div", "ab-advertising-record__receipts");
      for (const payment of payments) {
        const receipt = make("p");
        receipt.append(
          `Comprobante: ${formatCurrency(payment.amount, { currency: payment.currency || "ARS", maximumFractionDigits: 0 })} · `,
          make("span", "ab-advertising-record__status", readable(payment.status)),
          ` · ${formatDateTime(payment.created_at)}`,
        );
        receipts.append(receipt);
      }
      details.append(receipts);
    }
    content.append(head, details);
    const actions = make("div", "ab-advertising-record__actions");
    if (!advertisement.archived_at && !advertisement.retirement_started_at && ["draft", "expired", "cancelled"].includes(advertisement.status)) { const button = make("button", "ab-cta-button ab-profile-action ab-profile-action--buy", "Pagar $5.000"); button.type = "button"; button.dataset.payAdvertisement = advertisement.id; actions.append(button); }
    if (!advertisement.archived_at && !advertisement.retirement_started_at && ["paid_pending_material", "rejected"].includes(advertisement.status)) { const upload = document.createElement("input"); upload.type = "file"; upload.accept = "image/jpeg,image/png,image/webp"; upload.dataset.uploadAdvertisement = advertisement.id; upload.setAttribute("aria-label", `Cargar imagen para ${advertisement.brand_name}`); actions.append(upload); }
    // La API decide si puede retomarse el intento o si hay un estado que sincronizar.
    if (!advertisement.archived_at && !advertisement.retirement_started_at && advertisement.status === "awaiting_payment") {
      const button = make("button", "ab-cta-button ab-profile-action ab-profile-action--buy", "Continuar pago");
      button.type = "button";
      button.dataset.payAdvertisement = advertisement.id;
      actions.append(button);
    }
    if (archiveAvailable && !advertisement.archived_at) { const remove = make("button", "ab-cta-button ab-profile-action ab-profile-action--edit", advertisement.retirement_started_at ? "Reintentar retiro" : "Eliminar publicidad"); remove.type = "button"; remove.dataset.archiveAdvertisement = advertisement.id; actions.append(remove); }
    // Las publicidades retiradas antes de esta mejora pueden tener un pago sin cerrar.
    if (archiveAvailable && retirementEnabled && advertisement.archived_at && payments.some((payment) => payment.status === "pending")) { const retry = make("button", "ab-cta-button ab-profile-action ab-profile-action--edit", "Verificar pago pendiente"); retry.type = "button"; retry.dataset.archiveAdvertisement = advertisement.id; actions.append(retry); }
    card.append(media, content);
    if (actions.childElementCount) {
      card.classList.add("ab-advertising-record--with-actions");
      card.append(actions);
    }
    list.append(card);
  }
};

const load = async () => { try { setStatus("Cargando publicidades..."); const payload = await request("/api/advertisements"); advertisements = payload.advertisements ?? []; archiveAvailable = payload.archiveAvailable === true; retirementEnabled = payload.retirementEnabled === true; render(); setStatus(`${advertisements.length} ${advertisements.length === 1 ? "publicidad registrada" : "publicidades registradas"}.`); } catch (error) { setStatus(error.message); } };
// Bloquea clics repetidos mientras se consulta el resultado del intento.
const pay = async (advertisementId, button) => { if (button.disabled) return; button.disabled = true; try { setStatus("Verificando el estado del pago..."); const payload = await request("/api/advertisement-checkout", { method: "POST", body: JSON.stringify({ advertisement_id: advertisementId }) }); if (payload.init_point) { window.location.assign(payload.init_point); return; } await load(); setStatus(payload.message || "Estado de pago actualizado."); } catch (error) { setStatus(error.message); button.disabled = false; } };
const upload = async (advertisementId, file) => {
  if (!sessionUser || !file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) { setStatus("La imagen debe ser JPG, PNG o WebP y pesar hasta 2 MB."); return; }
  const extension = file.name.split(".").pop()?.toLowerCase() || "webp";
  const path = `${sessionUser.id}/${advertisementId}/${crypto.randomUUID()}.${extension}`;
  try { setStatus("Subiendo imagen..."); const { error } = await supabase.storage.from(ADVERTISEMENT_IMAGE_BUCKET).upload(path, file, { contentType: file.type, upsert: false }); if (error) throw error; const { data } = supabase.storage.from(ADVERTISEMENT_IMAGE_BUCKET).getPublicUrl(path); await request(`/api/advertisements/${encodeURIComponent(advertisementId)}`, { method: "PATCH", body: JSON.stringify({ image_url: data.publicUrl }) }); setStatus("Imagen cargada: la publicidad quedó pendiente de revisión."); await load(); } catch (error) { setStatus(error.message || "No se pudo cargar la imagen."); }
};

form?.addEventListener("submit", async (event) => { event.preventDefault(); const values = new FormData(form); try { const payload = await request("/api/advertisements", { method: "POST", body: JSON.stringify({ brand_name: values.get("brand_name"), link_to_catalog: values.get("link_to_catalog") === "on" }) }); form.reset(); setStatus("Borrador creado. Ahora podés iniciar el pago."); advertisements.unshift({ ...payload.advertisement, payments: [] }); render(); } catch (error) { setStatus(error.message); } });
// Abre el modal sin modificar datos hasta confirmar la acción.
list?.addEventListener("click", (event) => {
  const payButton = event.target.closest("[data-pay-advertisement]");
  if (payButton) { pay(payButton.dataset.payAdvertisement, payButton); return; }
  const remove = event.target.closest("[data-archive-advertisement]");
  if (retirementBusy) return;
  const ad = advertisements.find((item) => item.id === remove?.dataset.archiveAdvertisement);
  if (!ad || !(archiveDialog instanceof HTMLDialogElement) || !archiveDescription) return;
  archiveTarget = ad.id;
  archiveDescription.textContent = ad.status === "awaiting_payment"
    ? retirementEnabled ? "Verificaremos el pago en Mercado Pago antes de cerrar el intento. Si ya se inició un pago o no podemos comprobarlo, tendrás que intentarlo más tarde." : "Se retirará de tu lista, pero esto no cancela un pago ya iniciado en Mercado Pago. Si llega a acreditarse, su comprobante quedará disponible para revisión. Cerrá cualquier ventana de pago que tengas abierta."
    : "Dejará de mostrarse y se conservarán sus comprobantes en Retiradas. No genera un reembolso ni cancela un pago que ya se haya iniciado.";
  archiveDialog.returnValue = ""; archiveDialog.showModal();
});
archiveDialog?.addEventListener("close", async () => {
  const id = archiveTarget; archiveTarget = null;
  if (archiveDialog.returnValue !== "confirm" || !id) return;
  retirementBusy = true;
  try { setStatus("Comprobando el pago y retirando la publicidad..."); await request(`/api/advertisements/${encodeURIComponent(id)}`, { method: "DELETE" }); await load(); setStatus("Publicidad retirada. Podés consultar sus comprobantes en el filtro Retiradas."); }
  catch (error) { await load(); setStatus(error.message); }
  finally { retirementBusy = false; }
});
list?.addEventListener("change", (event) => { const input = event.target; if (input instanceof HTMLInputElement && input.dataset.uploadAdvertisement) upload(input.dataset.uploadAdvertisement, input.files?.[0]); });
filter?.addEventListener("change", render);

const initialize = async () => {
  if (!root) return;
  const { data } = await supabase.auth.getSession();
  sessionUser = data?.session?.user ?? null;
  if (!sessionUser) {
    redirectToLogin();
    return;
  }
  page?.removeAttribute("hidden");
  page?.setAttribute("aria-busy", "false");
  const params = new URLSearchParams(window.location.search);
  const payment = params.get("payment");
  if (payment) {
    try {
      setStatus("Confirmando pago en Mercado Pago...");
      await request("/api/advertisement-payment-sync", { method: "POST", body: JSON.stringify({ payment_record_id: payment }) });
      window.history.replaceState({}, "", "/publicidad");
    } catch (error) {
      setStatus(error.message);
    }
  }
  await load();
};
initialize();

