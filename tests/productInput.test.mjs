// Regresiones de normalización y validación server-side de publicaciones.
import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeProductInput } from "../src/lib/productInput.js";

const validProduct = {
  title: "Producto",
  description: "Descripción",
  category_id: "category-id",
  price: 500,
  stock: 12,
  location: "CAMPANA",
  locations: ["CAMPANA"],
  delivery_methods: ["retiro", "envio"],
  shipping_rates: { CAMPANA: 500 },
  pickup_address: "No debe persistirse",
  publication_type: "monthly",
};

test("normaliza stock y deja una sola modalidad de entrega", () => {
  const result = sanitizeProductInput(validProduct);
  assert.equal(result.ok, true);
  assert.equal(result.data.stock, 12);
  assert.deepEqual(result.data.delivery_methods, ["envio"]);
  assert.equal(result.data.pickup_address, null);
  assert.deepEqual(result.data.shipping_rates, { CAMPANA: 500 });
});

test("rechaza stock fuera de 1 a 100", () => {
  const result = sanitizeProductInput({ ...validProduct, stock: 101 });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /stock/i);
});

test("la edición parcial no exige campos ausentes", () => {
  const result = sanitizeProductInput({ stock: 4 }, { partial: true });
  assert.deepEqual(result, { ok: true, errors: [], data: { stock: 4 } });
});

test("normaliza solo la inicial de títulos escritos completamente en minúscula", () => {
  const lowerCase = sanitizeProductInput({ ...validProduct, title: "cotorras" });
  const branded = sanitizeProductInput({ ...validProduct, title: "iPhone USB-C" });

  assert.equal(lowerCase.data.title, "Cotorras");
  assert.equal(branded.data.title, "iPhone USB-C");
});

