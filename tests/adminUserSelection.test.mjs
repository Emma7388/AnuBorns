// Comprobar que no se seleccionen fichas automáticamente ni fuera de resultados.
import test from "node:test";
import assert from "node:assert/strict";
import { selectAdminUser } from "../src/lib/adminUserSelection.js";

test("la ficha se abre solo al seleccionar un resultado vigente", () => {
  const users = [{ id: "a" }, { id: "b" }];
  assert.equal(selectAdminUser(users, ""), null);
  assert.equal(selectAdminUser(users, "x"), null);
  assert.equal(selectAdminUser(users, "b"), users[1]);
  assert.equal(selectAdminUser(null, "a"), null);
});
