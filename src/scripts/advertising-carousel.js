/* Una firma por vez, con pausa y controles manuales para cada visitante. */
const ROTATION_MS = 3000;

const initAdvertisingCarousel = () => {
  document.querySelectorAll("[data-advertising-carousel]").forEach((carousel) => {
    if (carousel.dataset.carouselBound === "true") return;
    const slides = [...carousel.querySelectorAll("[data-advertising-slide]")];
    if (slides.length < 2) return;
    carousel.dataset.carouselBound = "true";
    const pause = carousel.querySelector("[data-advertising-pause]");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let paused = reducedMotion.matches;
    let index = 0;

    // Actualizar hidden y aria-hidden juntos para no enfocar enlaces ocultos.
    const show = (next) => {
      index = (next + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        slide.hidden = i !== index;
        slide.setAttribute("aria-hidden", String(i !== index));
      });
    };
    const updatePause = () => {
      if (!pause) return;
      pause.textContent = paused ? "Reproducir" : "Pausar";
      pause.setAttribute("aria-pressed", String(paused));
    };
    carousel.querySelector("[data-advertising-prev]")?.addEventListener("click", () => show(index - 1));
    carousel.querySelector("[data-advertising-next]")?.addEventListener("click", () => show(index + 1));
    pause?.addEventListener("click", () => { paused = !paused; updatePause(); });
    updatePause();

    // No avanzar mientras está oculto, en otra pestaña o bajo interacción.
    const timer = window.setInterval(() => {
      if (!carousel.isConnected) { window.clearInterval(timer); return; }
      if (paused || document.hidden || carousel.closest("[hidden]") || carousel.matches(":hover") || carousel.contains(document.activeElement)) return;
      show(index + 1);
    }, ROTATION_MS);
  });
};

initAdvertisingCarousel();
document.addEventListener("astro:page-load", initAdvertisingCarousel);
