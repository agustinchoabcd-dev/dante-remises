function sectionCleanup(mountedSection) {
  if (typeof mountedSection === "function") return mountedSection;
  if (typeof mountedSection?.unmount === "function") return () => mountedSection.unmount();
  return null;
}

const SECTION_FILES = Object.freeze({
  overview: "./views/admin/overview.html",
  fleet: "./views/admin/fleet.html",
  trips: "./views/admin/trips.html",
  passengers: "./views/admin/passengers.html",
  verifications: "./views/admin/verifications.html",
  health: "./views/admin/health.html",
  staff: "./views/admin/staff.html"
});
const SECTION_MODULES = Object.freeze({
  overview: () => import("./admin/sections/overview.mjs"),
  fleet: () => import("./admin/sections/fleet.mjs"),
  trips: () => import("./admin/sections/trips.mjs"),
  passengers: () => import("./admin/sections/passengers.mjs"),
  verifications: () => import("./admin/sections/verifications.mjs"),
  health: () => import("./admin/sections/health.mjs"),
  staff: () => import("./admin/sections/staff.mjs")
});
const LABELS = Object.freeze({
  overview: "Resumen", fleet: "Flota", trips: "Viajes",
  passengers: "Pasajeros", verifications: "Verificaciones", health: "Salud operativa", staff: "Personal"
});

export async function mount(root, context = {}) {
  if (!root?.replaceChildren) throw new TypeError("Admin panel mount point is required");
  const fetchImpl = context.fetch || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new TypeError("Admin panel requires fetch");
  let generation = 0, activeSection = "", disposed = false;
  const document = root.ownerDocument;
  const shellResponse = await fetchImpl("./views/admin/shell.html", { credentials: "same-origin" });
  if (!shellResponse?.ok) throw new Error("No se pudo cargar el panel administrativo");
  const shell = await shellResponse.text();
  if (disposed || (context.isCurrent && !context.isCurrent())) return { stale: true };
  root.innerHTML = shell;
  context.flushRoleDomBindings?.();

  const nav = root.querySelector("[data-admin-nav]");
  const content = root.querySelector("[data-admin-content]");
  const title = root.querySelector("[data-admin-title]");
  const status = root.querySelector("[data-admin-status]");
  const menu = root.querySelector("#adminMenuPanel");
  const menuToggle = root.querySelector("#adminMenuToggle");
  const menuClose = root.querySelector("#adminMenuClose");
  const backdrop = root.querySelector("[data-admin-menu-backdrop]");
  const diagnosticButton = root.querySelector("#adminVisualDiagnosticButton");
  const diagnosticPanel = root.querySelector("#adminVisualDiagnosticPanel");
  const diagnosticClose = root.querySelector("#adminVisualDiagnosticClose");
  const diagnosticRun = root.querySelector("#adminVisualDiagnosticRun");
  const diagnosticCopy = root.querySelector("#adminVisualDiagnosticCopy");
  const diagnosticReport = root.querySelector("#adminVisualDiagnosticReport");
  if (!nav || !content || !title || !menu || !menuToggle || !menuClose || !backdrop) {
    throw new Error("La estructura del panel administrativo está incompleta");
  }

  function describeElement(element) {
    if (!element || element.nodeType !== 1) return "unknown";
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && parts.length < 5; node = node.parentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += "#" + node.id;
      if (node.classList?.length) part += "." + [...node.classList].slice(0, 3).join(".");
      parts.unshift(part);
    }
    return parts.join(" > ");
  }

  function buildVisualDiagnostic() {
    const win = document.defaultView || globalThis;
    const doc = document;
    const width = win.innerWidth || doc.documentElement.clientWidth;
    const height = win.innerHeight || doc.documentElement.clientHeight;
    const centerX = width * 0.5;
    const targetY = height * 0.32;
    const describeStyle = style => ({
      display: style.display, visibility: style.visibility, opacity: style.opacity,
      position: style.position, zIndex: style.zIndex, width: style.width, height: style.height,
      background: style.backgroundColor, border: style.border, borderRadius: style.borderRadius,
      boxShadow: style.boxShadow, outline: style.outline, transform: style.transform,
      filter: style.filter, content: style.content
    });
    const visible = element => {
      const style = win.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
    };
    const rectData = rect => ({
      x: +rect.x.toFixed(1), y: +rect.y.toFixed(1),
      width: +rect.width.toFixed(1), height: +rect.height.toFixed(1),
      centerX: +(rect.x + rect.width / 2).toFixed(1),
      centerY: +(rect.y + rect.height / 2).toFixed(1)
    });
    const candidates = [];
    const all = [...doc.querySelectorAll("body *")];
    for (const element of all) {
      if (!visible(element)) continue;
      const rect = element.getBoundingClientRect();
      const style = win.getComputedStyle(element);
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const inTargetBand = cx >= width * .38 && cx <= width * .62 && cy >= height * .20 && cy <= height * .46;
      const smallCircle = rect.width >= 3 && rect.height >= 3 && rect.width <= 90 && rect.height <= 90 &&
        (style.borderRadius.includes("50%") || /999|50%/.test(style.borderRadius) ||
         Math.abs(rect.width - rect.height) <= 3 && style.borderRadius !== "0px");
      const before = win.getComputedStyle(element, "::before");
      const after = win.getComputedStyle(element, "::after");
      const generated = value => value && value !== "none" && value !== "normal" && value !== '""' && value !== "''";
      const hasPseudo = generated(before.content) || generated(after.content);
      if (!inTargetBand && !smallCircle && !hasPseudo) continue;
      candidates.push({
        path: describeElement(element), tag: element.tagName.toLowerCase(),
        rect: rectData(rect), targetBand: inTargetBand, smallCircle,
        style: describeStyle(style),
        before: generated(before.content) ? describeStyle(before) : null,
        after: generated(after.content) ? describeStyle(after) : null
      });
    }
    const hitTests = [];
    for (const yFactor of [.25, .29, .32, .35, .39, .43]) {
      for (const xFactor of [.44, .5, .56]) {
        const x = width * xFactor, y = height * yFactor;
        const stack = doc.elementsFromPoint?.(x, y) || [doc.elementFromPoint?.(x, y)].filter(Boolean);
        hitTests.push({
          point: { x: +x.toFixed(1), y: +y.toFixed(1), xPercent: xFactor * 100, yPercent: yFactor * 100 },
          stack: stack.slice(0, 6).map(element => ({
            path: describeElement(element),
            style: describeStyle(win.getComputedStyle(element)),
            rect: rectData(element.getBoundingClientRect())
          }))
        });
      }
    }
    const mounts = ["adminViewMount", "centralViewMount", "roleViewMount"].map(id => {
      const element = doc.getElementById(id);
      if (!element) return { id, exists: false };
      const style = win.getComputedStyle(element);
      return { id, exists: true, className: String(element.className || ""),
        hidden: element.hidden, display: style.display, visibility: style.visibility,
        rect: rectData(element.getBoundingClientRect()), childCount: element.children.length };
    });
    return JSON.stringify({
      title: "Dante Remises - WebView visual diagnostic",
      capturedAt: new Date().toISOString(),
      viewport: { width, height, devicePixelRatio: win.devicePixelRatio || 1,
        screenWidth: win.screen?.width, screenHeight: win.screen?.height,
        visualViewport: win.visualViewport ? { width: win.visualViewport.width, height: win.visualViewport.height, scale: win.visualViewport.scale, offsetTop: win.visualViewport.offsetTop } : null,
        targetReference: { x: centerX, y: targetY, xPercent: 50, yPercent: 32 } },
      workspace: { bodyClass: doc.body.className, currentView: doc.querySelector("#central")?.className,
        adminWorkspacePresent: !!doc.querySelector(".admin-workspace"),
        roleMounts: mounts },
      candidateCount: candidates.length, candidates: candidates.slice(0, 180),
      hitTests
    }, null, 2);
  }

  function closeVisualDiagnostic() {
    if (diagnosticPanel) diagnosticPanel.classList.add("hidden");
    if (diagnosticButton && !disposed) diagnosticButton.focus();
  }
  function onDiagnosticOpen() {
    if (!diagnosticPanel) return;
    diagnosticPanel.classList.remove("hidden");
    diagnosticReport.value = "Listo para analizar. Tocá «Analizar pantalla ahora» mientras el círculo esté visible.";
    diagnosticCopy.disabled = true;
  }
  function onDiagnosticClose() { closeVisualDiagnostic(); }
  function onDiagnosticRun() {
    if (!diagnosticReport || disposed) return;
    try {
      diagnosticReport.value = buildVisualDiagnostic();
      diagnosticCopy.disabled = false;
    } catch (error) {
      diagnosticReport.value = "No se pudo completar el diagnóstico: " + String(error?.message || error);
      diagnosticCopy.disabled = true;
    }
  }
  async function onDiagnosticCopy() {
    if (!diagnosticReport?.value) return;
    try {
      if (winClipboardAvailable()) await document.defaultView.navigator.clipboard.writeText(diagnosticReport.value);
      else { diagnosticReport.focus(); diagnosticReport.select(); document.execCommand("copy"); }
      diagnosticCopy.textContent = "Informe copiado";
    } catch {
      diagnosticReport.focus(); diagnosticReport.select();
      diagnosticCopy.textContent = "Seleccioná y copiá el texto";
    }
  }
  function winClipboardAvailable() {
    return !!document.defaultView?.navigator?.clipboard?.writeText;
  }

  function closeMenu(restoreFocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    backdrop.hidden = true;
    menuToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus && !disposed) menuToggle.focus();
  }

  function openMenu() {
    if (disposed || !menu.hidden) return;
    menu.hidden = false;
    backdrop.hidden = false;
    menuToggle.setAttribute("aria-expanded", "true");
    menuClose.focus();
  }

  function onMenuToggle() {
    if (menu.hidden) openMenu();
    else closeMenu();
  }
  function onMenuClose() { closeMenu(); }
  function onBackdropClick() { closeMenu(); }
  function onMenuKeydown(event) {
    if (menu.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...menu.querySelectorAll('button:not(:disabled):not([hidden])')];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  let activeModule = null, activeModuleContext = null, activeCleanup = null;
  async function openSection(section) {
    if (!SECTION_FILES[section] || disposed || (context.isCurrent && !context.isCurrent())) return false;
    const request = ++generation;
    const previousModule = activeModule;
    const previousContext = activeModuleContext;
    const previousCleanup = activeCleanup;
    activeModule = null;
    activeModuleContext = null;
    activeCleanup = null;
    if (previousModule?.unmount) {
      try { await previousModule.unmount(previousContext); }
      catch (error) { console.warn("No se pudo desmontar la sección administrativa:", error); }
    }
    if (disposed || request !== generation || (context.isCurrent && !context.isCurrent())) return false;
    if (previousCleanup) {
      try { await previousCleanup(); }
      catch (error) { console.warn("No se pudo liberar la sección administrativa:", error); }
    }
    if (disposed || request !== generation || (context.isCurrent && !context.isCurrent())) return false;

    activeSection = section;
    nav.querySelectorAll("[data-admin-section]").forEach(button => {
      const selected = button.dataset.adminSection === section;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-current", selected ? "page" : "false");
    });
    title.textContent = LABELS[section];
    if (status) status.textContent = "Cargando sección…";
    content.replaceChildren();
    try {
      const [response, module] = await Promise.all([
        fetchImpl(SECTION_FILES[section], { credentials: "same-origin" }),
        SECTION_MODULES[section]()
      ]);
      if (!response?.ok) throw new Error("HTTP " + (response?.status ?? "desconocido"));
      const markup = await response.text();
      if (disposed || request !== generation || (context.isCurrent && !context.isCurrent())) return false;
      const template = root.ownerDocument.createElement("template");
      template.innerHTML = markup;
      content.replaceChildren(template.content.cloneNode(true));
      context.flushRoleDomBindings?.();
      const sectionContext = { ...context, root: content, section, openSection };
      activeModule = module;
      activeModuleContext = sectionContext;
      const mountedSection = module.mount?.(sectionContext);
      const isStale = () => disposed || request !== generation || (context.isCurrent && !context.isCurrent());
      if (mountedSection && typeof mountedSection.then === "function") {
        const resolvedSection = await mountedSection;
        const cleanup = sectionCleanup(resolvedSection);
        if (isStale()) {
          try { await cleanup?.(); }
          catch (error) { console.warn("No se pudo liberar una sección administrativa obsoleta:", error); }
          if (activeModule === module && activeModuleContext === sectionContext) {
            activeModule = null;
            activeModuleContext = null;
            activeCleanup = null;
          }
          return false;
        }
        activeCleanup = cleanup;
      } else {
        activeCleanup = sectionCleanup(mountedSection);
        if (isStale()) {
          const cleanup = activeCleanup;
          activeCleanup = null;
          try { await cleanup?.(); }
          catch (error) { console.warn("No se pudo liberar una sección administrativa obsoleta:", error); }
          if (activeModule === module && activeModuleContext === sectionContext) {
            activeModule = null;
            activeModuleContext = null;
          }
          return false;
        }
      }
      if (status) status.textContent = "Módulo activo · " + LABELS[section];
      return true;
    } catch (error) {
      if (request !== generation || disposed) return false;
      content.textContent = "No se pudo cargar esta sección. Podés volver a intentarlo.";
      if (status) status.textContent = "Error de carga";
      console.error("Admin section load failed:", section, error);
      return false;
    }
  }

  const onNavigation = event => {
    const button = event.target.closest?.("[data-admin-section]");
    if (!button || !nav.contains(button)) return;
    closeMenu();
    void openSection(button.dataset.adminSection);
  };
  nav.addEventListener("click", onNavigation);
  diagnosticButton?.addEventListener("click", onDiagnosticOpen);
  diagnosticClose?.addEventListener("click", onDiagnosticClose);
  diagnosticRun?.addEventListener("click", onDiagnosticRun);
  diagnosticCopy?.addEventListener("click", onDiagnosticCopy);
  menuToggle.addEventListener("click", onMenuToggle);
  menuClose.addEventListener("click", onMenuClose);
  backdrop.addEventListener("click", onBackdropClick);
  menu.addEventListener("keydown", onMenuKeydown);

  const controller = Object.freeze({
    openSection,
    get activeSection() { return activeSection; },
    async unmount() {
      if (disposed) return;
      disposed = true;
      generation++;
      nav.removeEventListener("click", onNavigation);
      diagnosticButton?.removeEventListener("click", onDiagnosticOpen);
      diagnosticClose?.removeEventListener("click", onDiagnosticClose);
      diagnosticRun?.removeEventListener("click", onDiagnosticRun);
      diagnosticCopy?.removeEventListener("click", onDiagnosticCopy);
      menuToggle.removeEventListener("click", onMenuToggle);
      menuClose.removeEventListener("click", onMenuClose);
      backdrop.removeEventListener("click", onBackdropClick);
      menu.removeEventListener("keydown", onMenuKeydown);
      menu.hidden = true;
      backdrop.hidden = true;
      menuToggle.setAttribute("aria-expanded", "false");
      const previousModule = activeModule;
      const previousContext = activeModuleContext;
      const previousCleanup = activeCleanup;
      activeModule = null;
      activeModuleContext = null;
      activeCleanup = null;
      try { await previousModule?.unmount?.(previousContext); if (previousCleanup) await previousCleanup(); }
      catch (error) { console.warn("No se pudo desmontar el panel administrativo:", error); }
      root.replaceChildren();
    }
  });
  await openSection("overview");
  return controller;
}
