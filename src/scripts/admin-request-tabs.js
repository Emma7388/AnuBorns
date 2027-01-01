/* Agrupa las bandejas sin reemplazar sus cargas ni sus validaciones. */
const container = document.querySelector('[data-admin-request-tabs]');
const tabs = [...document.querySelectorAll('[data-request-tab]')];
const panels = [...document.querySelectorAll('[data-request-panel]')];

if (container && tabs.length === 3 && panels.length === 3) {
  const activate = (name, focus = false) => {
    for (const tab of tabs) {
      const selected = tab.dataset.requestTab === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    }
    for (const panel of panels) panel.hidden = panel.dataset.requestPanel !== name;
  };

  // Repite los mensajes reales de cada bandeja; nunca inventa contadores.
  const statuses = [
    ['cases', '#admin-after-sales-status'],
    ['public', '#admin-public-requests-status'],
    ['closures', '#admin-closure-requests-status'],
  ];
  for (const [name, selector] of statuses) {
    const source = document.querySelector(selector);
    const target = container.querySelector(`[data-request-tab-status="${name}"]`);
    if (!source || !target) continue;
    const sync = () => { target.textContent = source.textContent?.trim() || 'Sin información'; };
    new MutationObserver(sync).observe(source, { childList: true, characterData: true, subtree: true });
    sync();
  }

  // Ante una sesión sin permisos, mostrar la explicación aunque la respuesta
  // llegue desde una bandeja que estaba oculta en ese momento.
  const showRestrictedPanel = () => {
    const restricted = panels.find((panel) => panel.classList.contains('is-access-restricted'));
    if (!restricted) return;
    activate(restricted.dataset.requestPanel);
    container.hidden = true;
  };
  for (const panel of panels) {
    new MutationObserver(showRestrictedPanel).observe(panel, { attributes: true, attributeFilter: ['class'] });
  }

  container.addEventListener('click', (event) => {
    const tab = event.target instanceof Element ? event.target.closest('[data-request-tab]') : null;
    if (tab instanceof HTMLElement) activate(tab.dataset.requestTab);
  });
  container.addEventListener('keydown', (event) => {
    const current = tabs.indexOf(document.activeElement);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    activate(tabs[next].dataset.requestTab, true);
  });

  // Sin JavaScript no se oculta ninguna bandeja: el marcado sigue utilizable.
  activate('cases');
  container.hidden = false;
}
