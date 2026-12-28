/* Mantiene privada la navegación de la cuenta y conserva la ruta al iniciar sesión. */
import { supabase } from '../lib/supabaseClient.js';
const page = document.querySelector('[data-subscription-menu]');
if (page) {
  const { data } = await supabase.auth.getSession();
  if (!data?.session?.user) window.location.replace('/login?returnTo=%2Fsuscripciones');
  else { page.hidden = false; page.setAttribute('aria-busy','false'); }
}
