/* Las solicitudes requieren sesión y la API valida la titularidad nuevamente. */
import { supabase } from '../lib/supabaseClient.js';
const page = document.querySelector('[data-subscriptions-page]');
const kind = page?.getAttribute("data-subscriptions-kind") || "";
const status = document.querySelector('[data-subscriptions-status]');
const select = document.querySelector('[data-cancel-advertisement]');
const accountButton = document.querySelector('[data-cancel-account]');
const adButton = document.querySelector('[data-cancel-ad-button]');
const requests = document.querySelector('[data-subscriptions-requests]');
const dialog = document.querySelector('[data-subscriptions-confirm]');
const dialogText = document.querySelector('[data-subscriptions-confirm-text]');
let next = null;
let loading = false;
async function request(path,options = {}) {
  const token = (await supabase.auth.getSession()).data?.session?.access_token;
  if (!token) { window.location.replace(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`); throw Error('Iniciá sesión para continuar.'); }
  const response = await fetch(path,{...options,headers:{Authorization:`Bearer ${token}`,...(options.body ? {'Content-Type':'application/json'} : {})},cache:'no-store'});
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || 'No se pudo completar la operación.');
  return body;
}
async function load() {
  if (loading) return; loading = true;
  if (accountButton) accountButton.disabled = true;
  if (adButton) adButton.disabled = true;
  try {
    const [ads,history] = await Promise.all([kind === 'advertising' ? request('/api/advertisements') : Promise.resolve({ advertisements: [] }),request('/api/solicitudes-baja')]);
    if (select) {
      select.replaceChildren();
      for (const ad of (ads.advertisements ?? []).filter((item) => !item.archived_at)) { const option = document.createElement('option'); option.value = ad.id; option.textContent = ad.brand_name; select.append(option); }
      if (!select.options.length) { const option = document.createElement('option'); option.value = ''; option.textContent = 'No tenés publicidades'; select.append(option); }
    }
    if (requests) {
      requests.replaceChildren();
      for (const row of (history.requests ?? []).filter((item) => item.kind === kind)) {
        const item = document.createElement('p');
        item.textContent = `${row.kind === 'account' ? 'Cuenta' : 'Publicidad'} · ${row.completed_at ? 'Baja confirmada' : row.status === 'pending' ? 'Solicitud pendiente de revisión' : 'Revisada; baja aún no confirmada'} · Código: ${row.id}`;
        requests.append(item);
      }
    }
    if (status) status.textContent = 'La baja se revisa antes de modificar la cuenta o la publicidad.';
    if (accountButton) accountButton.disabled = false;
    if (adButton) adButton.disabled = !select?.value;
  } catch (error) { if (status) status.textContent = error.message; }
  finally { loading = false; if (page) { page.hidden = false; page.setAttribute('aria-busy','false'); } }
}
function confirm(kind) {
  if (!(dialog instanceof HTMLDialogElement) || !dialogText) return;
  next = { kind, ...(kind === 'advertising' ? { advertisementId:select?.value } : {}) };
  dialogText.textContent = kind === 'account' ? 'Se enviará una solicitud para revisar la baja de tu cuenta. Esto no elimina ni desactiva tu cuenta de inmediato.' : 'Se enviará una solicitud para revisar la baja de esta publicidad. Esto no la retira ni devuelve dinero de inmediato.';
  dialog.returnValue = ''; dialog.showModal();
}
accountButton?.addEventListener('click',()=>confirm('account'));
adButton?.addEventListener('click',()=>confirm('advertising'));
dialog?.addEventListener('close',async()=>{
  if (dialog.returnValue !== 'confirm' || !next) { next = null; return; }
  const payload = next; next = null;
  if (accountButton) accountButton.disabled = true;
  if (adButton) adButton.disabled = true;
  try { const result = await request('/api/solicitudes-baja',{method:'POST',body:JSON.stringify(payload)}); if (status) status.textContent = `Solicitud registrada. Código: ${result.code}`; await load(); }
  catch (error) { if (status) status.textContent = error.message; if (accountButton) accountButton.disabled = false; if (adButton) adButton.disabled = !select?.value; }
});
void load();
