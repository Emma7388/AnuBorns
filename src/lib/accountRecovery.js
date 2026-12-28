/* Solicita confirmación antes de recuperar una cuenta voluntariamente desactivada. */
export async function recoverAccountAfterLogin({ enabled, session, dialog, signOut, fetchImpl = fetch }) {
  if (!enabled) return { ok: true };
  const closeSession = async () => { try { await signOut(); } catch { /* No continuar con una sesión sin validar. */ } };
  const token = String(session?.access_token ?? '').trim();
  if (!token || typeof fetchImpl !== 'function') {
    await closeSession();
    return { ok: false, error: 'No se pudo verificar el estado de tu cuenta.' };
  }
  const call = async (method, body) => {
    const response = await fetchImpl('/api/account-recovery', {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(12_000), cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(payload.error || 'No se pudo consultar la recuperación.');
    return payload;
  };
  try {
    const state = await call('GET');
    if (state.status === 'active') return { ok: true };
    if (state.status === 'expired') {
      await closeSession();
      return { ok: false, error: 'El plazo de recuperación terminó. Contactá a administración.' };
    }
    if (state.status !== 'inactive' || !dialog || typeof dialog.showModal !== 'function') throw Error('No se pudo verificar el estado de tu cuenta.');
    const deadline = dialog.querySelector('[data-account-recovery-deadline]');
    const date = new Date(state.recoverUntil);
    if (!deadline || Number.isNaN(date.getTime())) throw Error('La cuenta necesita revisión.');
    deadline.textContent = `Podés recuperarla hasta el ${date.toLocaleDateString('es-AR')}.`;
    dialog.returnValue = '';
    const confirmed = await new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
      dialog.showModal();
    });
    if (!confirmed) {
      await closeSession();
      return { ok: false, error: 'Tu cuenta continúa desactivada.' };
    }
    const result = await call('POST', { confirm: true });
    if (result.ok !== true || result.status !== 'active') throw Error('No se pudo recuperar la cuenta.');
    return { ok: true };
  } catch (error) {
    await closeSession();
    return { ok: false, error: String(error?.message || 'No se pudo recuperar la cuenta.') };
  }
}
