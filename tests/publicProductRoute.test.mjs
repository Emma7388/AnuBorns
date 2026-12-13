// Regresiones de enlaces públicos y validación temprana del identificador de producto.
import test from "node:test";
import assert from "node:assert/strict";
import { getPublicProductHref, isPublicProductId } from "../src/lib/publicProductRoute.js";

const PRODUCT_ID = "5e6f398f-1a43-41a1-a8fe-cb2b0ba56454";

test("genera un enlace público limpio para un UUID de producto válido", () => {
  assert.equal(isPublicProductId(PRODUCT_ID), true);
  assert.equal(getPublicProductHref(PRODUCT_ID), `/producto/${PRODUCT_ID}`);
});

test("rechaza identificadores de producto que no son UUID", () => {
  assert.equal(isPublicProductId("eq.id=anything"), false);
  assert.equal(isPublicProductId("../../admin"), false);
  assert.equal(getPublicProductHref("https://otro-sitio.test"), "#");
});
