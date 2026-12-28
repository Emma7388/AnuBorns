// Regresiones de cobertura geográfica y filtros de ubicación de productos.
import test from "node:test";
import assert from "node:assert/strict";
import {
  formatProductLocation,
  formatProductLocations,
  normalizeProfileCity,
  normalizeShippingRates,
  getShippingRateForLocation,
  productMatchesLocation,
} from "../src/lib/productLocation.js";

test("formatea la cobertura de todas las ciudades", () => {
  assert.equal(formatProductLocation("TODAS"), "Campana, Zárate, Lima");
  assert.equal(formatProductLocation("ZARATE"), "Zárate");
});

test("una publicación para todas aparece en cualquier filtro de ciudad", () => {
  assert.equal(productMatchesLocation("TODAS", "CAMPANA"), true);
  assert.equal(productMatchesLocation("TODAS", "ZARATE"), true);
  assert.equal(productMatchesLocation("TODAS", "LIMA"), true);
  assert.equal(productMatchesLocation("todas", "campana"), true);
  assert.equal(productMatchesLocation("CAMPANA", "CAMPANA"), true);
  assert.equal(productMatchesLocation("CAMPANA", "LIMA"), false);
  assert.equal(productMatchesLocation("CAMPANA", ""), true);
});

// Una tarifa faltante no se convierte silenciosamente en un envío gratuito.
test("distingue tarifas ausentes de cero explícito", () => {
  for (const value of [null, "", "  ", false, [], {}]) {
    assert.deepEqual(normalizeShippingRates({ CAMPANA: value }, ["CAMPANA"]), {});
    assert.equal(getShippingRateForLocation({ CAMPANA: value }, ["CAMPANA"], "Campana"), null);
  }
  assert.equal(getShippingRateForLocation({ CAMPANA: 0 }, ["CAMPANA"], "Campana"), 0);
  assert.equal(getShippingRateForLocation({ CAMPANA: "0" }, ["CAMPANA"], "Campana"), 0);
});

// Las tarjetas muestran todas las ciudades y conservan productos históricos.
test("formatea cobertura múltiple y conserva respaldo legado", () => {
  assert.equal(formatProductLocations(["CAMPANA", "ZARATE"], "CAMPANA"), "Campana, Zárate");
  assert.equal(formatProductLocations(null, "CAMPANA"), "Campana");
  assert.equal(formatProductLocations([], "TODAS"), "Campana, Zárate, Lima");
});

// Los perfiles antiguos normalizan acentos y mayúsculas sin aceptar otras ciudades.
test("valida las ciudades del perfil", () => {
  assert.equal(normalizeProfileCity("campana"), "Campana");
  assert.equal(normalizeProfileCity(" ZARATE "), "Zárate");
  assert.equal(normalizeProfileCity("LIMA"), "Lima");
  assert.equal(normalizeProfileCity("TODAS"), "");
  assert.equal(normalizeProfileCity("Buenos Aires"), "");
  assert.equal(normalizeProfileCity(""), "");
});
