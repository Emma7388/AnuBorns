import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const script = await readFile(new URL("../public/theme-init.js", import.meta.url), "utf8");

/* Simula el arranque antes de cargar los módulos de la aplicación. */
function startTheme(saved, blocked = false) {
  const root = { dataset: {}, style: {} };
  const localStorage = { getItem() { if (blocked) throw new Error("blocked"); return saved; } };
  vm.runInNewContext(script, { document: { documentElement: root }, localStorage });
  return root;
}

test("aplica el tema guardado antes de cargar estilos", () => {
  for (const theme of ["light", "dark"]) {
    const root = startTheme(theme);
    assert.equal(root.dataset.theme, theme);
    assert.equal(root.style.colorScheme, theme);
    assert.match(root.style.backgroundColor, /var\(--color-bg/);
  }
});

test("usa oscuro si no hay preferencia válida o el almacenamiento falla", () => {
  for (const root of [startTheme(null), startTheme("invalid"), startTheme(null, true)]) {
    assert.equal(root.dataset.theme, "dark");
    assert.equal(root.style.colorScheme, "dark");
  }
});

test("el layout carga el script síncrono al inicio del head", async () => {
  const layout = await readFile(new URL("../src/layouts/BaseLayout.astro", import.meta.url), "utf8");
  assert.match(layout, /<html lang="es" data-theme="dark">/);
  assert.match(layout, /<script is:inline src="\/theme-init\.js"><\/script>/);
  assert.ok(layout.indexOf('src="/theme-init.js"') < layout.indexOf('rel="stylesheet"'));
});
