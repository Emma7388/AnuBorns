/* Presenta comisiones, pagos y gráficos del resumen financiero administrativo. */
import { supabase } from "../lib/supabaseClient";
import { renderAdminAccessState } from "../lib/adminPageAccess.js";
import { escapeHtml, formatCurrency, formatDateTime } from "../lib/displayFormat.js";

const adminRoot = document.querySelector(".ab-admin-finance");
const statusElement = document.getElementById("admin-finance-status");
const approvedFeeElement = document.getElementById("admin-fee-approved");
const registeredFeeElement = document.getElementById("admin-fee-registered");
const feeOrdersElement = document.getElementById("admin-fee-orders");
const detailElement = document.getElementById("admin-finance-detail");
const chartElement = document.getElementById("admin-finance-chart");
const ordersElement = document.getElementById("admin-finance-orders");
const activityElement = document.getElementById("admin-finance-activity");
const refreshButton = document.getElementById("admin-finance-refresh");
let loading = false;

const setStatus = (message) => {
  if (statusElement) statusElement.textContent = message;
};

const formatMoney = (value, currency = "ARS") =>
  formatCurrency(value, {
    currency,
    maximumFractionDigits: 0,
  });

const formatDate = (value) => formatDateTime(value);

const statusLabel = (order) => {
  if (order?.mp_without_fee_trace) return "Sin traza fee";
  if (order?.fee_approved) return "Aprobado";
  const state = String(order?.payment_state ?? "").toLowerCase();
  if (state === "pending") return "Pendiente";
  if (state === "rejected") return "Rechazado";
  if (state === "cancelled" || state === "canceled") return "Cancelado";
  if (state === "refunded") return "Reembolsado";
  return state || "-";
};

const formatPercent = (value, total) => {
  const safeTotal = Number(total) || 0;
  if (safeTotal <= 0) return "0%";
  return `${Math.round(((Number(value) || 0) / safeTotal) * 100)}%`;
};

const renderSummary = (payload) => {
  const summary = payload?.summary ?? {};
  const currency = payload?.currency ?? "ARS";
  if (approvedFeeElement) approvedFeeElement.textContent = formatMoney(summary.approved_fee_total, currency);
  if (registeredFeeElement) registeredFeeElement.textContent = formatMoney(summary.registered_fee_total, currency);
  if (feeOrdersElement) feeOrdersElement.textContent = String(summary.mp_approved_orders ?? 0);

  if (!detailElement) return;
  detailElement.innerHTML = `
    <div class="ab-admin-users__detail-row">
      <span>Órdenes revisadas</span>
      <strong>${escapeHtml(summary.reviewed_orders ?? 0)}</strong>
    </div>
    <div class="ab-admin-users__detail-row">
      <span>Pagos MP registrados</span>
      <strong>${escapeHtml(summary.mp_orders ?? 0)}</strong>
    </div>
    <div class="ab-admin-users__detail-row">
      <span>Con fee local</span>
      <strong>${escapeHtml(summary.fee_orders ?? 0)}</strong>
    </div>
    <div class="ab-admin-users__detail-row">
      <span>Sin traza de fee</span>
      <strong>${escapeHtml(summary.mp_without_fee_trace_orders ?? 0)}</strong>
    </div>
    <div class="ab-admin-users__detail-row">
      <span>Fee pendiente</span>
      <strong>${escapeHtml(formatMoney(summary.pending_fee_total, currency))}</strong>
    </div>
    <div class="ab-admin-users__detail-row">
      <span>Órdenes aprobadas</span>
      <strong>${escapeHtml(summary.approved_fee_orders ?? 0)}</strong>
    </div>
  `;
};

const renderOrders = (payload) => {
  if (!ordersElement) return;
  const currency = payload?.currency ?? "ARS";
  const orders = Array.isArray(payload?.recent) ? payload.recent : [];
  if (!orders.length) {
    ordersElement.innerHTML = `<div class="ab-cart-empty"><p>No hay operaciones Mercado Pago registradas.</p></div>`;
    return;
  }

  ordersElement.innerHTML = orders
    .map((order) => `
      <article class="ab-admin-finance-order">
        <div>
          <strong>${escapeHtml(String(order.id ?? "").slice(0, 8).toUpperCase())}</strong>
          <span>${escapeHtml(formatDate(order.created_at))}</span>
        </div>
        <div>
          <strong>${escapeHtml(formatMoney(order.marketplace_fee, currency))}</strong>
          <span class="ab-card-status-highlight">${escapeHtml(statusLabel(order))}</span>
        </div>
      </article>
    `)
    .join("");
};

// Cada barra representa una orden de la muestra, sin interpolar datos faltantes.
const renderActivity = (payload) => {
  if (!activityElement) return;
  const currency = payload?.currency ?? "ARS";
  const rows = (Array.isArray(payload?.recent) ? payload.recent : [])
    .filter((order) => (order.currency || "ARS") === currency)
    .slice(0, 10).reverse();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "ab-admin-finance-activity__empty";
    empty.textContent = "Todavía no hay operaciones para mostrar.";
    activityElement.replaceChildren(empty);
    return;
  }
  const max = Math.max(...rows.map((order) => Math.max(0, Number(order.marketplace_fee) || 0)), 1);
  const bars = document.createElement("div");
  bars.className = "ab-admin-finance-activity__bars";
  rows.forEach((order) => {
    const amount = Math.max(0, Number(order.marketplace_fee) || 0);
    const column = document.createElement("div");
    column.className = "ab-admin-finance-activity__column";
    column.title = `${String(order.id ?? "").slice(0, 8).toUpperCase()} · ${formatMoney(amount, currency)} · ${formatDate(order.created_at)}`;
    column.setAttribute("role", "img");
    column.setAttribute("aria-label", column.title);
    const value = document.createElement("span");
    value.className = "ab-admin-finance-activity__value";
    value.textContent = formatMoney(amount, currency);
    const track = document.createElement("span");
    track.className = "ab-admin-finance-activity__track";
    const bar = document.createElement("span");
    bar.style.height = `${Math.round((amount / max) * 100)}%`;
    track.append(bar);
    const label = document.createElement("span");
    label.className = "ab-admin-finance-activity__label";
    label.textContent = String(order.id ?? "").slice(0, 4).toUpperCase();
    column.append(value, track, label);
    bars.append(column);
  });
  const caption = document.createElement("p");
  caption.className = "ab-admin-finance__caption";
  caption.textContent = `Una barra por orden · moneda ${currency} · consultá el detalle abajo`;
  activityElement.replaceChildren(bars, caption);
};

const renderChart = (payload) => {
  if (!chartElement) return;
  const currency = payload?.currency ?? "ARS";
  const summary = payload?.summary ?? {};
  const approved = Math.max(0, Number(summary.approved_fee_total) || 0);
  const pending = Math.max(0, Number(summary.pending_fee_total) || 0);
  const registered = Math.max(0, Number(summary.registered_fee_total) || 0);
  const other = Math.max(0, registered - approved - pending);
  const total = Math.max(0, approved + pending + other);

  if (total <= 0) {
    chartElement.innerHTML = `<div class="ab-cart-empty"><p>No hay fee registrado para graficar.</p></div>`;
    return;
  }

  const approvedAngle = (approved / total) * 360;
  const pendingAngle = ((approved + pending) / total) * 360;

  chartElement.innerHTML = `
    <div class="ab-admin-finance-pie" style="--approved-angle: 0deg; --pending-angle: 0deg;" aria-hidden="true">
      <div class="ab-admin-finance-pie__center">
        <strong>${escapeHtml(formatMoney(registered, currency))}</strong>
        <span>Registrado</span>
      </div>
    </div>
    <div class="ab-admin-finance-legend">
      <div class="ab-admin-finance-legend__item ab-admin-finance-legend__item--approved">
        <span></span>
        <div>
          <strong>${escapeHtml(formatMoney(approved, currency))}</strong>
          <small>Aprobado · ${escapeHtml(formatPercent(approved, total))}</small>
        </div>
      </div>
      <div class="ab-admin-finance-legend__item ab-admin-finance-legend__item--pending">
        <span></span>
        <div>
          <strong>${escapeHtml(formatMoney(pending, currency))}</strong>
          <small>Pendiente · ${escapeHtml(formatPercent(pending, total))}</small>
        </div>
      </div>
      <div class="ab-admin-finance-legend__item ab-admin-finance-legend__item--other">
        <span></span>
        <div>
          <strong>${escapeHtml(formatMoney(other, currency))}</strong>
          <small>Otros · ${escapeHtml(formatPercent(other, total))}</small>
        </div>
      </div>
    </div>
  `;

  const pieElement = chartElement.querySelector(".ab-admin-finance-pie");
  window.requestAnimationFrame(() => {
    pieElement?.style.setProperty("--approved-angle", `${approvedAngle}deg`);
    pieElement?.style.setProperty("--pending-angle", `${pendingAngle}deg`);
  });
};

const loadAdministration = async () => {
  if (loading) return;
  loading = true;
  if (refreshButton) refreshButton.disabled = true;
  try {
  setStatus("Cargando administración...");
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) {
    renderAdminAccessState({ root: adminRoot, response: { status: 401 } });
    return;
  }

  const response = await fetch("/api/admin/administracion", {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (renderAdminAccessState({ root: adminRoot, response, payload })) return;
    setStatus(payload?.error ?? "No se pudo cargar la administración.");
    // La consulta fallida no debe representarse como ventas o comisiones en cero.
    [approvedFeeElement, registeredFeeElement, feeOrdersElement].forEach((node) => { if (node) node.textContent = "—"; });
    return;
  }

  renderSummary(payload);
  renderChart(payload);
  renderOrders(payload);
  renderActivity(payload);
  setStatus(`Datos locales actualizados · ${formatDate(payload.generated_at)} · actualización automática cada 90 s`);
  } catch {
    setStatus("No se pudo actualizar la administración. Intentá nuevamente.");
  } finally {
    loading = false;
    if (refreshButton) refreshButton.disabled = false;
  }
};

refreshButton?.addEventListener("click", loadAdministration);
// Evita consultas cuando la pestaña está oculta; no contacta a Mercado Pago.
window.setInterval(() => { if (document.visibilityState === "visible") void loadAdministration(); }, 90_000);
void loadAdministration();
