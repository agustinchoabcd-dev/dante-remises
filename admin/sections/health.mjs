import { enhanceAdminHealth, renderChecks, runLocalChecks } from "../health-dashboard.mjs";
import { diagnostics } from "../../diagnostics-monitor.mjs";

export function mount({ renderAdminOperationalHealth, root }) {
  renderAdminOperationalHealth?.();
  enhanceAdminHealth(content);
  const button = root.querySelector("#adminHealthRefreshButton");
  const content = root.querySelector("#adminOperationalHealthContent");
  const refresh = () => {
    renderAdminOperationalHealth?.();
    enhanceAdminHealth(content);
  };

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
    const actionButton = event.target?.closest?.("[data-health-action]");
    if (actionButton && content?.contains(actionButton)) {
      event.preventDefault();
      event.stopPropagation();
      void handleHealthAction(actionButton);
      return;
    }
    const copyButton = event.target?.closest?.("[data-health-copy]");
    if (!copyButton || !content?.contains(copyButton)) return;
    event.preventDefault();
    event.stopPropagation();
    void copyReport(copyButton);
  };

  async function handleHealthAction(actionButton) {
    const action = actionButton.dataset.healthAction;
    const feedback = content?.querySelector("[data-health-feedback]");
    if (action === "copy-all") {
      const report = content?.querySelector("[data-health-full-report]")?.value || "";
      if (!report) return;
      try {
        const clipboard = root.ownerDocument.defaultView?.navigator?.clipboard;
        if (clipboard?.writeText) await clipboard.writeText(report);
        else {
          const field = root.ownerDocument.createElement("textarea");
          field.value = report; field.setAttribute("readonly", "");
          field.style.position = "fixed"; field.style.opacity = "0";
          root.ownerDocument.body.append(field); field.select();
          const copied = root.ownerDocument.execCommand?.("copy"); field.remove();
          if (!copied) throw new Error("Portapapeles no disponible");
        }
        if (feedback) feedback.textContent = "Informe completo copiado.";
      } catch { if (feedback) feedback.textContent = "No se pudo copiar. Abrí el informe y copialo manualmente."; }
      return;
    }
    if (action === "sync") {
      actionButton.disabled = true;
      if (feedback) feedback.textContent = "Intentando enviar los eventos pendientes…";
      try {
        const result = await diagnostics.flush();
        if (feedback) feedback.textContent = result
          ? "Sincronización confirmada. Estado: " + diagnostics.syncStatus + " · pendientes: " + diagnostics.pendingCount
          : "No se confirmó el envío. Estado: " + diagnostics.syncStatus + " · " + (diagnostics.syncError || "sin detalle") + " · pendientes: " + diagnostics.pendingCount;
      } catch (error) {
        if (feedback) feedback.textContent = "Falló el intento: " + String(error?.message || error);
      } finally { actionButton.disabled = false; }
      return;
    }
    if (action === "checks") {
      actionButton.disabled = true;
      if (feedback) feedback.textContent = "Ejecutando comprobaciones locales…";
      try {
        const checks = await runLocalChecks(root.ownerDocument, content);
        renderChecks(content, checks);
        if (feedback) feedback.textContent = "Comprobaciones terminadas. No se modificaron datos ni estados operativos.";
      } finally { actionButton.disabled = false; }
    }
  }

  button?.addEventListener("click", refresh);
  content?.addEventListener("click", onContentClick);
  return () => {
    button?.removeEventListener("click", refresh);
    content?.removeEventListener("click", onContentClick);
  };
}
