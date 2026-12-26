/* Aplica la preferencia antes del primer pintado; oscuro es el valor predeterminado. */
(() => {
  let theme = "dark";
  try {
    const savedTheme = localStorage.getItem("ab_theme");
    if (savedTheme === "light" || savedTheme === "dark") theme = savedTheme;
  } catch {
    // Si el almacenamiento está bloqueado, se conserva el tema oscuro.
  }
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  // El color de respaldo cubre el intervalo anterior a la carga del CSS.
  root.style.backgroundColor = theme === "light"
    ? "var(--color-bg, #f6f8f4)"
    : "var(--color-bg, #030507)";
})();
