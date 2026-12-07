/* Menú desplegable para alternar categorías/acciones de compra. */
const notifyBuySwitchState = (switchEl) => {
  document.dispatchEvent(new CustomEvent("ab:buy-switch-change", {
    detail: { open: switchEl.classList.contains("is-open") },
  }));
};

const closeProductMenus = (exceptSwitch = null) => {
  document.querySelectorAll("[data-buy-switch]").forEach((switchEl) => {
    if (switchEl === exceptSwitch) return;
    const wasOpen = switchEl.classList.contains("is-open");
    switchEl.classList.remove("is-open");
    switchEl.querySelectorAll(".ab-buy-switch__item.is-open").forEach((item) => {
      item.classList.remove("is-open");
      item.querySelector("[data-buy-switch-trigger]")?.setAttribute("aria-expanded", "false");
    });
    if (wasOpen) notifyBuySwitchState(switchEl);
  });
};

/* Vincula cada trigger una sola vez para soportar navegación Astro. */
const initBuySwitchMenus = () => {
  document.querySelectorAll("[data-buy-switch-trigger]").forEach((trigger) => {
    if (trigger.dataset.buySwitchBound === "true") return;
    const switchEl = trigger.closest("[data-buy-switch]");
    const item = trigger.closest(".ab-buy-switch__item");
    const menu = switchEl?.querySelector("[data-buy-switch-menu]");
    if (!switchEl || !item || !menu) return;

    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      const willOpen = !switchEl.classList.contains("is-open");
      closeProductMenus(switchEl);
      switchEl.classList.toggle("is-open", willOpen);
      item.classList.toggle("is-open", willOpen);
      trigger.setAttribute("aria-expanded", String(willOpen));
      notifyBuySwitchState(switchEl);
    });

    trigger.dataset.buySwitchBound = "true";
  });
};

/* Cierra menús cuando el usuario hace click fuera. */
const closeMenusFromOutside = (event) => {
  if (event.target?.closest?.("[data-buy-switch]")) return;
  closeProductMenus();
};

/* Escape cierra cualquier menú abierto. */
const closeMenusWithEscape = (event) => {
  if (event.key !== "Escape") return;
  closeProductMenus();
};

initBuySwitchMenus();

/* Eventos globales compartidos por todas las navegaciones de la app. */
if (!window.__abBuySwitchMenusBound) {
  document.addEventListener("click", closeMenusFromOutside);
  document.addEventListener("keydown", closeMenusWithEscape);
  document.addEventListener("astro:page-load", initBuySwitchMenus);
  document.addEventListener("astro:after-swap", initBuySwitchMenus);
  window.addEventListener("pageshow", initBuySwitchMenus);
  window.__abBuySwitchMenusBound = true;
}
