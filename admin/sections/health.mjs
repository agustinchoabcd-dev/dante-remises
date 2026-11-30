export function mount({ renderAdminOperationalHealth, root }) {
  renderAdminOperationalHealth?.();
  const button = root.querySelector("#adminHealthRefreshButton");
  const content = root.querySelector("#adminOperationalHealthContent");
  const refresh = () => renderAdminOperationalHealth?.();

  async function copyReport(button) {
    const id = button?.dataset?.healthCopy;
    const report = id ? content?.querySelector('[data-health-report="' + id + '"]') : null;
    if (!report?.textContent) return;
    const text = report.textContent;
    try {
      const clipboard = root.ownerDocument.defaultView?.navigator?.clipboard;
      if (clipboard?.writeText) {
        await clipboard.writeText(text);
      } else {
        const field = root.ownerDocument.createElement("textarea");
        field.value = text;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        root.ownerDocument.body.append(field);
        field.select();
        const copied = root.ownerDocument.execCommand?.("copy");
        field.remove();
        if (!copied) throw new Error("El portapapeles no está disponible.");
      }
      button.textContent = "✓";
      button.setAttribute("aria-label", "Informe copiado");
      button.title = "Informe copiado";
    } catch {
      button.textContent = "!";
      button.setAttribute("aria-label", "No se pudo copiar; abrí el detalle y copiá el texto");
      button.title = "No se pudo copiar automáticamente";
    }
  }

  const onContentClick = event => {
    const copyButton = event.target?.closest?.("[data-health-copy]");
    if (!copyButton || !content?.contains(copyButton)) return;
    event.preventDefault();
    event.stopPropagation();
    void copyReport(copyButton);
  };

  button?.addEventListener("click", refresh);
  content?.addEventListener("click", onContentClick);
  return () => {
    button?.removeEventListener("click", refresh);
    content?.removeEventListener("click", onContentClick);
  };
}
