/* Obtiene el catálogo del vendedor con categoría sin impedir su lectura si falla la relación. */
export async function fetchSellerCatalogProducts(supabaseAdmin, userId, productSelect) {
  const query = (fields) => supabaseAdmin
    .from("products")
    .select(fields)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  const withCategory = await query(`${productSelect},categories(name,slug)`);
  if (!withCategory.error) return withCategory;
  return query(productSelect);
}
