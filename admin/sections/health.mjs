import { enhanceAdminHealth, renderChecks, runLocalChecks, summarizeGpsMeasurements } from "../health-dashboard.mjs";
import { performanceMonitor } from "../../perf-monitor.mjs";
import { diagnostics } from "../../diagnostics-monitor.mjs";

function reportText(content) { return content?.querySelector("[data-health-full-report]")?.value || ""; }

export function mount({ renderAdminOperationalHealth, root }) {
  const button = root.querySelector("#adminHealthRefreshButton");
  const content = root.querySelector("#adminOperationalHealthContent");
  renderAdminOperationalHealth?.();
  enhanceAdminHealth(content);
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
      const report = reportText(content);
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
    if (action === "download") {
      const win = root.ownerDocument.defaultView;
      try {
        if (!win?.Blob || !win.URL?.createObjectURL) throw new Error("Descarga no disponible en este entorno.");
        const blob = new win.Blob([reportText(content)], { type: "application/json;charset=utf-8" });
        const url = win.URL.createObjectURL(blob);
        const link = root.ownerDocument.createElement("a");
        link.href = url;
        link.download = "dante-remises-diagnostico-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
        root.ownerDocument.body.append(link); link.click(); link.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 1500);
        if (feedback) feedback.textContent = "Informe JSON preparado para descargar.";
      } catch (error) { if (feedback) feedback.textContent = String(error?.message || error); }
      return;
    }
    if (action === "clear-local") {
      const win = root.ownerDocument.defaultView;
      const confirmed = win?.confirm?.("Se eliminarán los registros técnicos guardados en este dispositivo para esta sesión, incluidos los eventos pendientes y las mediciones de rendimiento. No se borrará el historial remoto ni ningún viaje, usuario o dato operativo. ¿Continuar?") === true;
      if (!confirmed) return;
      const removed = diagnostics.clearLocal();
      if (removed === false) {
        if (feedback) feedback.textContent = "Hay una sincronización en curso. Esperá a que termine y volvé a intentar.";
        return;
      }
      performanceMonitor.clear();
      refresh();
      const updatedFeedback = content?.querySelector("[data-health-feedback]");
      if (updatedFeedback) updatedFeedback.textContent = "Registros locales limpiados: " + removed + " eventos y mediciones de rendimiento. No se modificó ningún dato remoto ni operativo.";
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
        const reportField = content?.querySelector("[data-health-full-report]");
        try {
          const report = JSON.parse(reportField?.value || "{}");
          report.checks = checks;
          report.performance = performanceMonitor.summary();
          report.performanceRecords = performanceMonitor.records.slice(-100);
          report.gpsQuality = summarizeGpsMeasurements(performanceMonitor.records);
          report.recentDiagnosticEvents = diagnostics.snapshot().slice(-80);
          if (reportField) reportField.value = JSON.stringify(report, null, 2);
        } catch {}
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
