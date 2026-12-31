/* Presenta una espera local y evita acciones simultáneas sobre la misma gestión. */
export function beginPendingAction(scope, anchor, label) {
  if (!scope || !anchor || scope.dataset.pendingAction === "true") return null;
  scope.dataset.pendingAction = "true";
  const previousBusy = scope.getAttribute("aria-busy");
  scope.setAttribute("aria-busy", "true");
  const controls = Array.from(scope.querySelectorAll("button, select, input, textarea"));
  const disabled = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  const indicator = document.createElement("span");
  indicator.className = "ab-pending-action";
  indicator.setAttribute("role", "status");
  indicator.setAttribute("aria-live", "polite");
  indicator.textContent = label;
  anchor.insertAdjacentElement("afterend", indicator);
  // Restaura los estados previos incluso cuando la solicitud falla.
  return () => {
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    indicator.remove();
    delete scope.dataset.pendingAction;
    if (previousBusy === null) scope.removeAttribute("aria-busy");
    else scope.setAttribute("aria-busy", previousBusy);
  };
}
