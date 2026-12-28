/* Entrega la constancia únicamente si la API confirma la recepción. */
const form = document.querySelector('[data-withdrawal-form]');
const message = document.querySelector('[data-withdrawal-message]');
form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  if (message) message.textContent = 'Enviando solicitud...';
  try {
    const response = await fetch('/api/arrepentimiento', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: form.dataset.withdrawalKind || 'purchase', email: data.get('email'), reference: data.get('reference'), detail: data.get('detail') }) });
    const result = await response.json();
    if (!response.ok || !result.code) throw Error(result.error || 'No se pudo registrar la solicitud.');
    if (message) message.textContent = `Solicitud recibida. Guardá tu código de identificación: ${result.code}`;
    form.reset();
  } catch (error) {
    if (message) message.textContent = error.message || 'No se pudo registrar la solicitud. Intentá nuevamente.';
  } finally { if (submit) submit.disabled = false; }
});
