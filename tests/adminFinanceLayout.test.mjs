// Protege las cuatro áreas visibles de Comisiones frente a superposiciones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import postcss from "postcss";

test("los paneles financieros tienen áreas independientes en escritorio y móvil", async () => {
  const css = postcss.parse(await readFile(new URL("../src/styles/admin-experience.css", import.meta.url), "utf8"));
  const page = await readFile(new URL("../src/pages/admin/administracion.astro", import.meta.url), "utf8");
  const names = ["activity", "chart", "detail", "orders"];
  const templates = [];
  const assigned = new Map();
  css.walkRules((rule) => {
    if (rule.selector === ".ab-admin-shell .ab-admin-finance__grid") {
      rule.walkDecls("grid-template-areas", (decl) => templates.push(decl.value.match(/[a-z]+/g) ?? []));
    }
    for (const name of names) {
      if (rule.selector === `.ab-admin-shell .ab-admin-finance__panel--${name}`) {
        rule.walkDecls("grid-area", (decl) => assigned.set(name, decl.value));
      }
    }
  });
  assert.equal(templates.length, 2, "debe haber distribución de escritorio y móvil");
  for (const areas of templates) {
    assert.deepEqual(new Set(areas), new Set(names));
    assert.equal(areas.filter((area) => area === "activity").length, 1);
    assert.equal(areas.filter((area) => area === "chart").length, 1);
  }
  for (const name of names) {
    assert.equal(assigned.get(name), name);
    assert.ok(page.includes(`ab-admin-finance__panel--${name}`), `falta el panel ${name}`);
  }
});
