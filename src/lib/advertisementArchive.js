/* Solo permite compatibilidad temporal cuando aún falta esta columna concreta. */
export const isArchiveColumnUnavailable = error =>
  String(error?.code ?? '') === '42703' && /archived_at/i.test(String(error?.message ?? ''));
