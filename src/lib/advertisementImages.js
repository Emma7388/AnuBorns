/* Valida que la URL pública de una imagen pertenezca a la publicidad y a su dueño. */
export const ADVERTISEMENT_IMAGE_BUCKET = "advertisement-images";

const getSupabaseOrigin = () => {
  const raw = String(process.env.SUPABASE_URL ?? import.meta.env?.SUPABASE_URL ?? process.env.PUBLIC_SUPABASE_URL ?? import.meta.env?.PUBLIC_SUPABASE_URL ?? "").trim();
  try { return new URL(raw).origin; } catch { return ""; }
};

export const getOwnedAdvertisementImagePath = (value, {
  userId,
  advertisementId,
  supabaseOrigin = getSupabaseOrigin(),
} = {}) => {
  const safeUserId = String(userId ?? "").trim();
  const safeAdvertisementId = String(advertisementId ?? "").trim();
  if (!value || !safeUserId || !safeAdvertisementId || !supabaseOrigin) return "";
  try {
    const url = new URL(String(value));
    const marker = `/storage/v1/object/public/${ADVERTISEMENT_IMAGE_BUCKET}/`;
    if (url.origin !== supabaseOrigin || !url.pathname.startsWith(marker)) return "";
    const path = decodeURIComponent(url.pathname.slice(marker.length));
    const expectedPrefix = `${safeUserId}/${safeAdvertisementId}/`;
    return path.startsWith(expectedPrefix) && !path.includes("..") ? path : "";
  } catch {
    return "";
  }
};

