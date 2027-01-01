import assert from 'node:assert/strict';
import { test } from 'node:test';

// La prueba simula el DOM local sin iniciar sesión ni llamar a Supabase.
test('las bandejas admiten teclado y muestran acceso restringido incluso si estaba oculto', async () => {
  const previous = { document: globalThis.document, Element: globalThis.Element, HTMLElement: globalThis.HTMLElement, MutationObserver: globalThis.MutationObserver };
  const observers = [];
  class FakeElement {
    constructor(dataset = {}) { this.dataset = dataset; this.hidden = false; this.tabIndex = 0; this.textContent = ''; this.attributes = {}; this.handlers = {}; this.classes = new Set(); this.classList = { contains: (name) => this.classes.has(name) }; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name]; }
    addEventListener(name, handler) { this.handlers[name] = handler; }
    closest() { return this; }
    focus() { document.activeElement = this; }
  }
  class FakeObserver {
    constructor(callback) { this.callback = callback; }
    observe(target, options) { observers.push({ target, options, callback: this.callback }); }
  }
  const names = ['cases', 'public', 'closures'];
  const tabs = names.map((name) => new FakeElement({ requestTab: name }));
  const panels = names.map((name) => new FakeElement({ requestPanel: name }));
  const statuses = names.map(() => new FakeElement());
  const mirrors = names.map(() => new FakeElement());
  const container = new FakeElement();
  container.hidden = true;
  container.querySelector = (selector) => mirrors[names.findIndex((name) => selector.includes(`"${name}"`))] || null;
  globalThis.Element = FakeElement;
  globalThis.HTMLElement = FakeElement;
  globalThis.MutationObserver = FakeObserver;
  globalThis.document = {
    activeElement: null,
    querySelector: (selector) => ({ '[data-admin-request-tabs]': container, '#admin-after-sales-status': statuses[0], '#admin-public-requests-status': statuses[1], '#admin-closure-requests-status': statuses[2] })[selector] || null,
    querySelectorAll: (selector) => selector === '[data-request-tab]' ? tabs : selector === '[data-request-panel]' ? panels : [],
  };
  try {
    statuses[1].textContent = '2 solicitudes en seguimiento.';
    await import(`../src/scripts/admin-request-tabs.js?test=${Date.now()}`);
    assert.equal(container.hidden, false);
    assert.deepEqual(panels.map((panel) => panel.hidden), [false, true, true]);
    assert.equal(mirrors[1].textContent, '2 solicitudes en seguimiento.');
    tabs[0].focus();
    let prevented = false;
    container.handlers.keydown({ key: 'ArrowRight', preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(document.activeElement, tabs[1]);
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.deepEqual(panels.map((panel) => panel.hidden), [true, false, true]);
    panels[2].classes.add('is-access-restricted');
    observers.find((entry) => entry.target === panels[2]).callback();
    assert.equal(container.hidden, true);
    assert.deepEqual(panels.map((panel) => panel.hidden), [true, true, false]);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});
