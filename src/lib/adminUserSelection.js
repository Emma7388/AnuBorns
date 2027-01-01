/* Una ficha se abre únicamente cuando se eligió un usuario de los resultados. */
export function selectAdminUser(users, selectedId) {
  if (!selectedId || !Array.isArray(users)) return null;
  return users.find((user) => user.id === selectedId) ?? null;
}
