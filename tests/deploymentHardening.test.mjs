// Regresiones de encabezados defensivos, CSP y navegación administrativa segura.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const readProjectFile = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Vercel conserva los encabezados defensivos globales", async () => {
  const config = JSON.parse(await readProjectFile("vercel.json"));
  const globalRule = config.headers?.find((rule) => rule.source === "/(.*)");
  assert.ok(globalRule, "Falta la regla global de encabezados");

  const headers = new Map(globalRule.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(headers.get("permissions-policy") ?? "", /camera=\(\)/);
  assert.match(headers.get("permissions-policy") ?? "", /microphone=\(\)/);
  assert.match(headers.get("permissions-policy") ?? "", /geolocation=\(\)/);
});

test("Astro genera una CSP estricta para scripts y recursos externos conocidos", async () => {
  const configSource = await readProjectFile("astro.config.mjs");
  const baseLayoutSource = await readProjectFile("src/layouts/BaseLayout.astro");

  assert.match(configSource, /security:\s*\{[\s\S]*?csp:\s*\{/);
  assert.match(configSource, /default-src 'self'/);
  assert.match(configSource, /object-src 'none'/);
  assert.match(configSource, /base-uri 'self'/);
  assert.match(configSource, /frame-ancestors 'none'/);
  assert.match(configSource, /connect-src 'self' https:\/\/\*\.supabase\.co wss:\/\/\*\.supabase\.co/);
  assert.match(configSource, /https:\/\/fonts\.googleapis\.com/);
  assert.match(configSource, /https:\/\/fonts\.gstatic\.com/);
  assert.doesNotMatch(configSource, /scriptDirective:[\s\S]*?'unsafe-inline'/);
  assert.match(configSource, /resource:\s*"'unsafe-inline'",\s*kind:\s*"attribute"/);
  assert.doesNotMatch(configSource, /resource:\s*"'unsafe-inline'",\s*kind:\s*"(?:default|element)"/);
  assert.match(configSource, /hash:\s*purchaseDetailStyleHash,\s*kind:\s*"element"/);
  assert.match(configSource, /syntaxHighlight:\s*"prism"/);
  assert.doesNotMatch(baseLayoutSource, /ClientRouter|astro:transitions/);
});

test("la navegación administrativa evita reutilizar módulos ligados a un DOM anterior", async () => {
  const files = [
    "src/components/Header.astro",
    "src/components/AdminNavigation.astro",
    "src/components/AdminShortcuts.astro",
    "src/pages/admin/index.astro",
    "src/pages/admin/administracion.astro",
    "src/pages/admin/mercadopago.astro",
    "src/pages/admin/operaciones.astro",
    "src/pages/admin/publicidad.astro",
    "src/pages/admin/usuarios.astro",
    "src/pages/admin/posventa.astro",
  ];

  let linkCount = 0;
  for (const file of files) {
    const source = await readProjectFile(file);
    const links = [...source.matchAll(/<a\b[^>]*href="\/admin[^"]*"[^>]*>/g)];
    linkCount += links.length;
    links.forEach(([link]) => {
      assert.match(link, /\bdata-astro-reload\b/, `${file} contiene un enlace admin sin recarga segura`);
    });
  }

  assert.ok(linkCount > 0, "No se encontraron enlaces administrativos para auditar");
  const layout = await readProjectFile("src/layouts/MainLayout.astro");
  assert.match(layout, /pageBack\.toggleAttribute\("data-astro-reload", requiresFullReload\)/);
});

test("las páginas administrativas reutilizan una única navegación lateral", async () => {
  const pages = [
    "src/pages/admin/index.astro",
    "src/pages/admin/administracion.astro",
    "src/pages/admin/mercadopago.astro",
    "src/pages/admin/operaciones.astro",
    "src/pages/admin/usuarios.astro",
  ];

  for (const page of pages) {
    const source = await readProjectFile(page);
    assert.match(source, /import AdminNavigation from/);
    assert.match(source, /<AdminNavigation>/);
    // Se permite el enlace contextual de retorno al reclamo, no otro menú lateral.
    const contextualReturn = /<a\b[^>]*id="admin-operations-back-claims"[^>]*href="\/admin\/posventa"[^>]*data-astro-reload[^>]*>/g;
    assert.doesNotMatch(source.replace(contextualReturn, ""), /<a\b[^>]*href="\/admin/);
  }

  const navigation = await readProjectFile("src/components/AdminNavigation.astro");
  assert.equal((navigation.match(/href:/g) ?? []).length, 7);
  assert.match(navigation, /aria-current/);
  assert.match(navigation, /data-astro-reload/);
});
