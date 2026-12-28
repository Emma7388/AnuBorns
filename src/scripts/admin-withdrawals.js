/* La bandeja requiere sesión administrativa; los textos recibidos no son HTML. */
import { supabase } from '../lib/supabaseClient';
import { renderAdminAccessState } from '../lib/adminPageAccess.js';
const root = document.querySelector('[data-admin-withdrawals]');
const list = document.querySelector('[data-admin-withdrawals-list]');
const message = document.querySelector('[data-admin-withdrawals-status]');
const make = (tag, value) => { const el = document.createElement(tag); el.textContent = value; return el; };
async function api(options = {}) {
  const token = (await supabase.auth.getSession()).data?.session?.access_token || '';
  const response = await fetch('/api/admin/arrepentimientos', { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (renderAdminAccessState({ root, response, payload })) return null;
  if (!response.ok) throw Error(payload.error || 'No se pudo cargar la bandeja.');
  return payload;
}
async function load() {
  try {
    if (message) message.textContent = 'Cargando...';
    const payload = await api(); if (!payload || !list) return;
    list.replaceChildren();
    for (const row of payload.requests ?? []) {
      const item = make('article', ''); item.className = 'ab-admin-operation';
      item.append(make('p', `Código: ${row.id}`), make('p', `Recibida: ${new Date(row.created_at).toLocaleString('es-AR')}`), make('p', `Contacto: ${row.contact_email}`), make('p', `${row.request_kind === 'service' ? 'Baja de servicio' : 'Compra'}: ${row.purchase_reference}`));
      if (row.detail) item.append(make('p', `Información adicional: ${row.detail}`));
      // Revisar una solicitud no significa que la cancelación esté resuelta.
      item.append(make('p', row.status === 'new' ? 'Pendiente de revisión' : 'Revisada; gestión aún no confirmada'));
      if (row.status === 'new') {
        const done = make('button', 'Marcar revisada'); done.type = 'button'; done.className = 'ab-admin-primary-button';
        done.addEventListener('click', async () => { done.disabled = true; try { await api({ method: 'POST', body: JSON.stringify({ id: row.id }) }); await load(); } catch (error) { if (message) message.textContent = error.message; done.disabled = false; } });
        item.append(done);
      }
      list.append(item);
    }
    if (message) message.textContent = `${payload.requests.length} solicitudes en seguimiento.`;
  } catch (error) { if (message) message.textContent = error.message; }
}
document.querySelector('[data-admin-withdrawals-refresh]')?.addEventListener('click', () => void load());
void load();
