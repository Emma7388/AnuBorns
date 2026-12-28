/* Recibe la información mínima para registrar la petición sin exigir una cuenta. */
export function validateWithdrawalInput(input) {
  const kind = input?.kind === undefined ? 'purchase' : input.kind;
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const reference = typeof input?.reference === 'string' ? input.reference.trim() : '';
  const detail = typeof input?.detail === 'string' ? input.detail.trim() : '';
  if (!['purchase', 'service'].includes(kind)) return { ok: false, error: 'Elegí una gestión válida.' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Ingresá un correo electrónico válido.' };
  if (reference.length < 1 || reference.length > 160 || detail.length > 1000) return { ok: false, error: 'Indicá el servicio o la referencia, y hasta 1000 caracteres de información adicional.' };
  // La baja pública no requiere ingresar ni conocer el ID interno del usuario.
  if (kind === 'service' && !['Cuenta', 'Publicidad'].includes(reference)) return { ok: false, error: 'Elegí el servicio que querés dar de baja.' };
  return { ok: true, value: { email, reference, detail, kind } };
}
