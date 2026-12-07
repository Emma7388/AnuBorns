/* Alterna el contenido inferior de Compra según el menú de categorías. */
const TRANSITION_MS = 160;
let contentTransitionTimer = null;

const setContentVisibility = (element, isVisible) => {
  element.hidden = !isVisible;
  element.setAttribute("aria-hidden", String(!isVisible));
};

const revealContent = (element) => {
  setContentVisibility(element, true);
  element.classList.add("is-entering");
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => element.classList.remove("is-entering"));
  });
};

const syncBuyContent = (menuIsOpen = false, { immediate = false } = {}) => {
  const featured = document.querySelector('[data-buy-content="featured"]');
  const signatures = document.querySelector('[data-buy-content="signatures"]');
  if (!featured || !signatures) return;

  window.clearTimeout(contentTransitionTimer);
  const next = menuIsOpen ? signatures : featured;
  const previous = menuIsOpen ? featured : signatures;

  if (immediate) {
    [featured, signatures].forEach((element) => element.classList.remove("is-entering", "is-leaving"));
    setContentVisibility(featured, !menuIsOpen);
    setContentVisibility(signatures, menuIsOpen);
    return;
  }

  if (!next.hidden) {
    next.classList.remove("is-entering", "is-leaving");
    previous.classList.remove("is-entering", "is-leaving");
    setContentVisibility(previous, false);
    return;
  }

  previous.classList.remove("is-entering");
  previous.classList.add("is-leaving");
  contentTransitionTimer = window.setTimeout(() => {
    setContentVisibility(previous, false);
    previous.classList.remove("is-leaving");
    revealContent(next);
    contentTransitionTimer = null;
  }, TRANSITION_MS);
};

const syncBuyContentFromMenu = () => {
  const menuIsOpen = document.querySelector('[data-buy-switch].is-open') !== null;
  syncBuyContent(menuIsOpen, { immediate: true });
};

syncBuyContentFromMenu();

if (!window.__abBuyContentSwitchBound) {
  document.addEventListener("ab:buy-switch-change", (event) => {
    syncBuyContent(Boolean(event.detail?.open));
  });
  document.addEventListener("astro:page-load", syncBuyContentFromMenu);
  document.addEventListener("astro:after-swap", syncBuyContentFromMenu);
  window.addEventListener("pageshow", syncBuyContentFromMenu);
  window.__abBuyContentSwitchBound = true;
}
