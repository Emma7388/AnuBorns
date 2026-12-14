/* Desafío bajo demanda de Cloudflare Turnstile para los flujos de Supabase Auth. */
const API_WAIT_MS = 12_000;
let activeChallenge = null;

const getModalElements = () => {
  const modal = document.querySelector("[data-turnstile-modal]");
  if (!(modal instanceof HTMLElement)) return null;

  const mount = modal.querySelector("[data-turnstile-mount]");
  const status = modal.querySelector("[data-turnstile-status]");
  if (!(mount instanceof HTMLElement) || !(status instanceof HTMLElement)) return null;

  return { modal, mount, status };
};

const waitForTurnstile = () => new Promise((resolve, reject) => {
  const startedAt = Date.now();
  const check = () => {
    if (window.turnstile?.render) {
      resolve(window.turnstile);
      return;
    }
    if (Date.now() - startedAt >= API_WAIT_MS) {
      reject(new Error("turnstile_unavailable"));
      return;
    }
    window.setTimeout(check, 80);
  };
  check();
});

const clearMount = (mount, turnstile, widgetId) => {
  if (widgetId !== undefined) {
    try {
      turnstile.remove(widgetId);
    } catch {
      // El widget puede haberse eliminado al navegar entre páginas de Astro.
    }
  }
  mount.replaceChildren();
};

/* Abre el modal, espera el callback válido y lo cierra automáticamente. */
export const requestCaptcha = async (form, action) => {
  const enabled = form?.dataset?.turnstileEnabled === "true";
  if (!enabled) return { enabled: false, ok: true, token: undefined };
  if (activeChallenge) return activeChallenge;

  const elements = getModalElements();
  const sitekey = String(elements?.modal.dataset.sitekey ?? "").trim();
  if (!elements || !sitekey) throw new Error("turnstile_configuration_missing");

  activeChallenge = (async () => {
    const { modal, mount, status } = elements;
    modal.hidden = false;
    status.textContent = "Cargando verificación…";
    /* Móvil usa siempre el formato compacto (150 × 140 px), que no depende
       del ancho disponible. Tablet y escritorio conservan flexible. */
    const size = window.matchMedia("(max-width: 559px)").matches
      ? "compact"
      : "flexible";
    modal.dataset.turnstileSize = size;
    let turnstile;
    try {
      turnstile = await waitForTurnstile();
    } catch (error) {
      modal.hidden = true;
      status.textContent = "";
      delete modal.dataset.turnstileSize;
      throw error;
    }

    return new Promise((resolve, reject) => {
      let widgetId;
      const close = () => {
        clearMount(mount, turnstile, widgetId);
        modal.hidden = true;
        status.textContent = "";
        delete modal.dataset.turnstileSize;
      };

      try {
        widgetId = turnstile.render(mount, {
          sitekey,
          action,
          theme: "auto",
          size,
          language: "es",
          callback: (token) => {
            close();
            resolve({ enabled: true, ok: true, token });
          },
          "expired-callback": () => {
            status.textContent = "La verificación venció. Intentá nuevamente.";
            turnstile.reset(widgetId);
          },
          "error-callback": () => {
            close();
            reject(new Error("turnstile_error"));
          },
        });
        status.textContent = "";
      } catch (error) {
        close();
        reject(error);
      }
    });
  })();

  try {
    return await activeChallenge;
  } finally {
    activeChallenge = null;
  }
};
