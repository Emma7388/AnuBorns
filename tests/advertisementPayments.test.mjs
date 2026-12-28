// Contratos de seguridad para la publicidad paga y su revisión humana.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  ADVERTISEMENT_DURATION_DAYS,
  ADVERTISEMENT_MONTHLY_PRICE,
  ADVERTISEMENT_REFERENCE_PREFIX,
  getAdvertisementPaymentIdFromReference,
} from "../src/lib/advertisementPayments.js";

test("la publicidad conserva un precio, duración y referencia independientes", () => {
  assert.equal(ADVERTISEMENT_MONTHLY_PRICE, 5000);
  assert.equal(ADVERTISEMENT_DURATION_DAYS, 30);
  assert.equal(getAdvertisementPaymentIdFromReference(`${ADVERTISEMENT_REFERENCE_PREFIX}abc-123`), "abc-123");
  assert.equal(getAdvertisementPaymentIdFromReference("publication:abc-123"), "");
});

test("el cobro publicitario usa la cuenta de plataforma y requiere revisión", async () => {
  const [checkout, webhook, adminApi, migration, page, client] = await Promise.all([
    readFile(new URL("../src/pages/api/advertisement-checkout.js", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/api/mercadopago-webhook.js", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/api/admin/advertisements.js", import.meta.url), "utf8"),
    readFile(new URL("../docs/supabase-advertisements.sql", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/publicidad.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/scripts/advertisements.js", import.meta.url), "utf8"),
  ]);
  assert.match(checkout, /MERCADOPAGO_ACCESS_TOKEN/);
  assert.doesNotMatch(checkout, /seller_mercadopago_accounts/);
  assert.match(webhook, /applyAdvertisementPayment/);
  assert.match(adminApi, /requireAdmin/);
  assert.match(adminApi, /writeAdminAudit/);
  assert.match(migration, /'pending_review'/);
  assert.match(migration, /revoke insert, update, delete on public\.advertisements from public, anon, authenticated/i);
  assert.ok(checkout.indexOf("const auth = await getAuthenticatedUser") < checkout.indexOf("const accessToken"));
  assert.match(page, /data-advertising-page aria-busy="true" hidden/);
  assert.match(client, /window\.location\.replace\(`\/login\?returnTo=\$\{encodeURIComponent\(returnTo\)\}`\)/);
});

// Control estático del contrato: no reemplaza pruebas de concurrencia ni un pago real.
test("una publicidad pendiente ofrece retomar la preferencia sólo tras consultar Mercado Pago", async () => {
  const [checkout, client] = await Promise.all([
    readFile(new URL("../src/pages/api/advertisement-checkout.js", import.meta.url), "utf8"),
    readFile(new URL("../src/scripts/advertisements.js", import.meta.url), "utf8"),
  ]);
  assert.match(client, /Continuar pago/);
  assert.ok(checkout.indexOf("getAuthenticatedUser") < checkout.indexOf('eq("user_id", auth.user.id)'));
  // La rama de Orders tiene su propia consulta; aquí verificamos Preferences.
  const preferenceBranch = checkout.slice(checkout.indexOf("payments/search?external_reference="));
  assert.ok(preferenceBranch.indexOf("payments/search?external_reference=") >= 0 && preferenceBranch.indexOf("reused: true") > 0);
  assert.match(checkout, /applyAdvertisementPayment\(supabaseAdmin, payment\)/);
  assert.match(checkout, /if \(pending\.payment_id && search\.payments\.length === 0\)/);
  assert.doesNotMatch(checkout, /stale_preference/);
});

