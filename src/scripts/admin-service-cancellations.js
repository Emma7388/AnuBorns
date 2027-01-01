/* Muestra solicitudes al administrador sin ejecutar bajas ni pagos. */
import { supabase } from '../lib/supabaseClient.js';
import { renderAdminAccessState } from '../lib/adminPageAccess.js';
const root = document.querySelector('[data-admin-service-cancellations]');
const list = document.querySelector('[data-admin-service-cancellations-list]');
const message = document.querySelector('[data-admin-service-cancellations-status]');
const el = (tag,text) => { const node = document.createElement(tag); node.textContent = text; return node; };
async function api(options = {}, query = "") {
  const token = (await supabase.auth.getSession()).data?.session?.access_token || '';
  const response = await fetch(`/api/admin/solicitudes-baja${query}`,{...options,headers:{Authorization:`Bearer ${token}`,...(options.body ? {'Content-Type':'application/json'} : {})},cache:'no-store'});
  const payload = await response.json().catch(()=>({}));
  if (renderAdminAccessState({root,response,payload})) return null;
  if (!response.ok) throw Error(payload.error || 'No se pudo cargar la bandeja.');
  return payload;
}
async function load() {
  try {
    if (message) message.textContent = 'Cargando solicitudes...';
    const result = await api(); if (!result || !list) return;
    list.replaceChildren();
    for (const row of result.requests ?? []) {
      const card = el('article',''); card.className = 'ab-admin-operation';
      card.append(el('h3',row.kind === 'account' ? 'Baja de cuenta' : 'Baja de publicidad'),el('p',`Código: ${row.id}`),el('p',`Usuario: ${row.user_id}`),el('p',`Fecha: ${new Date(row.created_at).toLocaleString('es-AR')}`));
      if (row.advertisement_id) card.append(el('p',`Publicidad: ${row.advertisement_id}`));
      // Una revisión no completa la baja: mantenerla visible hasta su resolución.
      // Sin la función habilitada el servidor no informa completed_at: no inferir el resultado.
      const closureStatus = row.kind === 'account' && result.readinessEnabled !== true && row.status !== 'pending'
        ? 'Revisada; estado de la baja no disponible'
        : row.completed_at ? 'Baja confirmada' : row.status === 'pending' ? 'Pendiente de revisión' : 'Revisada; baja aún no confirmada';
      card.append(el('p',closureStatus));
      if (row.kind === 'account' && result.readinessEnabled !== true) {
        const notice = el('p','La gestión de bajas está desactivada en este servidor. No se pueden comprobar operaciones ni confirmar la baja hasta habilitarla.');
        notice.className = 'ab-admin-overview__notice is-warning';
        card.append(notice);
      }
      if (row.status === 'pending') {
        const review = el('button','Marcar revisada'); review.type = 'button'; review.className = 'ab-admin-primary-button';
        review.addEventListener('click',async()=>{ review.disabled = true; try { const done = await api({method:'POST',body:JSON.stringify({id:row.id})}); if(done) await load(); } catch(error) { if(message) message.textContent = error.message; review.disabled = false; } });
        card.append(review);
      }
      // La confirmación es explícita; no se elimina información de la cuenta.
      if (row.kind === 'account' && row.status === 'reviewed' && !row.completed_at && result.readinessEnabled === true) {
        const button = el('button','Dar de baja'); button.type = 'button'; button.className = 'ab-admin-primary-button';
        const confirmation = el('div',''); confirmation.hidden = true;
        confirmation.append(el('p','Se desactivará el acceso y se ocultarán sus publicaciones. No se eliminan los datos.'));
        const confirm = el('button','Confirmar baja'); confirm.type = 'button'; confirm.className = 'ab-admin-primary-button';
        const cancel = el('button','Cancelar'); cancel.type = 'button'; cancel.className = 'ab-admin-primary-button';
        button.addEventListener('click',()=>{ confirmation.hidden=false; button.hidden=true; });
        cancel.addEventListener('click',()=>{ confirmation.hidden=true; button.hidden=false; });
        confirm.addEventListener('click',async()=>{ confirm.disabled=true; cancel.disabled=true;
          try { const done=await api({method:'POST',body:JSON.stringify({id:row.id,action:'deactivate'})}); if(done) await load(); }
          catch(error) { if(message) message.textContent=error.message; confirm.disabled=false; cancel.disabled=false; }
        });
        confirmation.append(confirm,cancel); card.append(button,confirmation);
      }
      if (row.kind === 'account' && result.readinessEnabled === true) {
        const diagnose = el('button','Comprobar operaciones'); diagnose.type = 'button'; diagnose.className = 'ab-admin-primary-button';
        const detail = el('p',''); detail.setAttribute('aria-live','polite');
        diagnose.addEventListener('click',async()=>{
          diagnose.disabled = true; detail.textContent = 'Consultando operaciones...';
          try {
            const response = await api({},`?readiness=${encodeURIComponent(row.id)}`);
            if (!response) return;
            const labels = { compras_pendientes:'Compras', ventas_pendientes:'Ventas', ventas_sin_vendedor_identificado:'Ventas sin vendedor identificado', reclamos_abiertos:'Reclamos', reembolsos_pendientes:'Reembolsos', stock_por_decidir:'Stock por decidir', pagos_publicidad_pendientes:'Pagos de publicidad', pagos_publicacion_pendientes:'Pagos de publicación', publicidades_vigentes_o_en_revision:'Publicidades vigentes o en revisión' };
            const counts = Object.entries(labels).map(([key,label]) => {
              const value = response.readiness?.[key];
              return `${label}: ${Number.isSafeInteger(value) && value >= 0 ? value : 'sin verificar'}`;
            });
            if (response.readiness?.administrador_en_base === true || response.configuredAdmin === true) counts.push('Cuenta administradora: requiere revisión');
            detail.textContent = `${counts.join(' · ')}. Consulta informativa: no confirma la baja.`;
          } catch(error) { detail.textContent = error.message; }
          finally { diagnose.disabled = false; }
        });
        card.append(diagnose,detail);
      }
      list.append(card);
    }
    if (message) message.textContent = `${result.requests.length} solicitudes en seguimiento.`;
  } catch(error) { if(message) message.textContent = error.message; }
}
document.querySelector('[data-admin-service-cancellations-refresh]')?.addEventListener('click',()=>void load());
void load();
