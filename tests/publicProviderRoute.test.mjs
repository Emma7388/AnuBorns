// Regresiones de enlaces públicos legibles de proveedores.
import test from "node:test";
import assert from "node:assert/strict";
import { getProviderIdFromRouteParam, getPublicProviderHref, isPublicProviderId } from "../src/lib/publicProviderRoute.js";

const USER_ID = "50aba2e0-57f3-49c2-9df9-c2a5474ce9a0";

test("genera un enlace de proveedor legible y conserva el UUID completo", () => {
  const href = getPublicProviderHref(USER_ID, "Nirvana Ayren Molina");
  assert.equal(href, `/proveedor-publico/nirvana-ayren-molina--${USER_ID}`);
  assert.equal(getProviderIdFromRouteParam(href.split("/").at(-1)), USER_ID);
});

test("mantiene compatibilidad con UUID histórico y rechaza rutas manipuladas", () => {
  assert.equal(isPublicProviderId(USER_ID), true);
  assert.equal(getProviderIdFromRouteParam(USER_ID), USER_ID);
  assert.equal(getProviderIdFromRouteParam("../../admin"), "");
  assert.equal(getPublicProviderHref("eq.id=anything", "Prueba"), "#");
});
