/* Comparte el producto de forma explícita; nunca envía datos personales. */
const initProductShare = () => {
  const button = document.querySelector("[data-share-product]");
  if (!(button instanceof HTMLButtonElement) || button.dataset.shareBound === "true") return;
  button.dataset.shareBound = "true";
  button.addEventListener("click", async () => {
    const container = button.closest(".ab-provider-product-card__actions");
    const status = container?.querySelector("[data-share-status]");
    const input = container?.querySelector("[data-share-link]");
    const path = String(button.dataset.shareProduct ?? "");
    // La ruta se genera en servidor: no se incluyen parámetros ni fragmentos de navegación.
    if (!path.startsWith("/producto/") || path.includes("?") || path.includes("#")) return;
    const url = new URL(path, window.location.origin).href;
    if (status) status.textContent = "";
    input?.classList.add("ab-is-hidden");
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: button.dataset.shareTitle || "Producto", url });
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(url);
      if (status) status.textContent = "Enlace copiado.";
    } catch {
      // Si no hay portapapeles, el enlace seleccionable permite copiarlo manualmente.
      if (status) status.textContent = "Copiá el enlace del producto:";
      if (input instanceof HTMLInputElement) {
        input.value = url;
        input.classList.remove("ab-is-hidden");
        input.focus();
        input.select();
      }
    }
  });
};

initProductShare();
document.addEventListener("astro:page-load", initProductShare);
document.addEventListener("astro:after-swap", initProductShare);
