// Regresiones del catálogo canónico de categorías visibles en Compra.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { categories } from "../src/data/categories.js";

test("el catálogo local conserva únicamente las nueve categorías vigentes", () => {
  assert.deepEqual(
    categories.map(({ name, slug }) => ({ name, slug })),
    [
      { name: "Hogar", slug: "hogar" },
      { name: "Electrodomésticos", slug: "electrodomesticos" },
      { name: "Tecnología", slug: "tecnologia" },
      { name: "Automóviles y accesorios", slug: "automoviles-y-accesorios" },
      { name: "Belleza y cuidado personal", slug: "belleza-y-cuidado-personal" },
      { name: "Artículos para mascotas", slug: "articulos-para-mascotas" },
      { name: "Deportes", slug: "deportes" },
      { name: "Jardín y exteriores", slug: "jardin-y-exteriores" },
      { name: "Moda y calzado", slug: "moda-y-calzado" },
    ],
  );
});

test("Vender usa el mismo catálogo canónico y no vuelve a mostrar categorías históricas", async () => {
  const [publisher, consolidation, obsoleteSeed] = await Promise.all([
    readFile(new URL("../src/scripts/product-create.js", import.meta.url), "utf8"),
    readFile(new URL("../docs/supabase-category-catalog-consolidation.sql", import.meta.url), "utf8"),
    readFile(new URL("../docs/supabase-new-product-categories.sql", import.meta.url), "utf8"),
  ]);

  assert.match(publisher, /\.in\("slug", CANONICAL_CATEGORY_SLUGS\)/);
  assert.match(publisher, /return localCategories\.flatMap/);
  assert.match(consolidation, /\('plomeria', 'hogar'\)/);
  assert.match(consolidation, /\('cocina', 'electrodomesticos'\)/);
  assert.doesNotMatch(obsoleteSeed, /insert into public\.categories/i);
});
