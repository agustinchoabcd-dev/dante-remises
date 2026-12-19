export function mountIdentityVerificationPanel({ root, api } = {}) {
  if (!root?.replaceChildren || !api) throw new TypeError("Identity verification panel requires a root and API client");
  const doc = root.ownerDocument;
  root.innerHTML = \`
    <section class="card panel identity-verification-review">
      <div class="admin-section-heading">
        <div><h3>Verificación de identidad</h3><p>Revisá las solicitudes voluntarias de DNI y selfie. Sólo operadores y administradores pueden tomar decisiones.</p></div>
        <button class="secondary" type="button" data-identity-refresh>Actualizar</button>
      </div>
      <div class="field"><label for="identityVerificationFilter">Solicitudes</label>
        <select id="identityVerificationFilter" data-identity-filter>
          <option value="pending">Pendientes de revisión</option>
          <option value="verified">Verificadas</option>
          <option value="rejected">Rechazadas</option>
        </select>
      </div>
      <p class="hint" data-identity-status role="status" aria-live="polite">Cargando solicitudes…</p>
      <div class="identity-verification-layout" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px">
        <div data-identity-list class="admin-history-list" aria-label="Solicitudes de verificación"></div>
        <div data-identity-detail class="admin-passenger-card"><p class="muted">Seleccioná una solicitud para revisar sus documentos.</p></div>
      </div>
    </section>\`;
  const filter = root.querySelector("[data-identity-filter]");
  const refreshButton = root.querySelector("[data-identity-refresh]");
  const status = root.querySelector("[data-identity-status]");
  const list = root.querySelector("[data-identity-list]");
  const detail = root.querySelector("[data-identity-detail]");
  let requests = [], selectedUid = "", generation = 0, disposed = false, objectUrls = [];
  function clearUrls() { for (const url of objectUrls) URL.revokeObjectURL(url); objectUrls = []; }
  function setStatus(message) { if (!disposed) status.textContent = message; }
  function formatDate(value) {
    if (!value) return "Fecha no disponible";
    try { return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
    catch { return "Fecha no disponible"; }
  }
  function renderList() {
    list.replaceChildren();
    if (!requests.length) {
      const empty = doc.createElement("p"); empty.className = "muted"; empty.textContent = "No hay solicitudes en esta categoría."; list.append(empty); return;
    }
    for (const item of requests) {
      const button = doc.createElement("button");
      button.type = "button"; button.className = "admin-history-item"; button.setAttribute("aria-pressed", String(item.uid === selectedUid));
      button.style.textAlign = "left"; button.style.width = "100%";
      const name = doc.createElement("strong"); name.textContent = item.name || "Pasajero";
      const meta = doc.createElement("span"); meta.className = "admin-history-meta";
      meta.textContent = item.status === "pending" ? "Recibida · " + formatDate(item.submittedAt) :
        (item.status === "verified" ? "Verificada · " : "Rechazada · ") + formatDate(item.reviewedAt);
      button.append(name, meta); button.addEventListener("click", () => { void selectRequest(item.uid); }); list.append(button);
    }
  }
  async function selectRequest(uid) {
    selectedUid = uid; const item = requests.find(entry => entry.uid === uid); clearUrls(); detail.replaceChildren(); if (!item) return;
    const heading = doc.createElement("h4"); heading.textContent = item.name || "Pasajero";
    const meta = doc.createElement("p"); meta.className = "muted"; meta.textContent = "Estado: " + item.status + " · Solicitud: " + formatDate(item.submittedAt);
    detail.append(heading, meta);
    if (item.status === "rejected" && item.reviewReason) { const reason = doc.createElement("p"); reason.className = "hint"; reason.textContent = "Motivo: " + item.reviewReason; detail.append(reason); }
    if (item.status === "pending") {
      const docs = doc.createElement("div"); docs.style.display = "grid"; docs.style.gridTemplateColumns = "repeat(auto-fit,minmax(min(100%,180px),1fr))"; docs.style.gap = "10px";
      const loading = doc.createElement("p"); loading.className = "muted"; loading.textContent = "Cargando documentos privados…"; docs.append(loading); detail.append(docs);
      const currentGeneration = generation;
      try {
        const [dni, selfie] = await Promise.all([api.getDocument(uid, "dni"), api.getDocument(uid, "selfie")]);
        if (disposed || currentGeneration !== generation || selectedUid !== uid) return;
        docs.replaceChildren();
        for (const [label, blob] of [["DNI", dni], ["Selfie", selfie]]) {
          const figure = doc.createElement("figure"); figure.style.margin = "0";
          const caption = doc.createElement("figcaption"); caption.textContent = label;
          const image = doc.createElement("img"); const objectUrl = URL.createObjectURL(blob); objectUrls.push(objectUrl);
          image.src = objectUrl; image.alt = label + " del pasajero"; image.loading = "lazy";
          image.style.width = "100%"; image.style.maxHeight = "320px"; image.style.objectFit = "contain"; image.style.borderRadius = "10px"; image.style.background = "var(--surface-2)";
          figure.append(caption, image); docs.append(figure);
        }
      } catch (error) { if (currentGeneration === generation) docs.textContent = error.message || "No se pudieron cargar los documentos privados."; }
    }
    if (item.status === "pending" || item.status === "verified") {
      const reasonLabel = doc.createElement("label"); reasonLabel.textContent = item.status === "verified" ? "Motivo de revocación" : "Motivo (obligatorio para rechazar)";
      const reasonInput = doc.createElement("textarea"); reasonInput.rows = 2; reasonInput.maxLength = 240;
      reasonInput.placeholder = item.status === "verified" ? "Explicá por qué se revoca la verificación…" : "Indicá qué debe corregir el pasajero…";
      reasonLabel.append(reasonInput); const actions = doc.createElement("div"); actions.className = "actions";
      const actionButton = (label, decision, className) => {
        const button = doc.createElement("button"); button.type = "button"; button.className = className; button.textContent = label;
        button.addEventListener("click", () => { void decide(item, decision, reasonInput.value); }); actions.append(button);
      };
      if (item.status === "pending") { actionButton("Aprobar y verificar", "approve", "primary"); actionButton("Rechazar solicitud", "reject", "danger"); }
      else actionButton("Revocar verificación", "revoke", "danger");
      detail.append(reasonLabel, actions);
    }
  }
  async function decide(item, decision, reason) {
    if (disposed) return;
    if ((decision === "reject" || decision === "revoke") && !String(reason || "").trim()) { setStatus("Escribí un motivo para rechazar o revocar."); return; }
    const buttons = [...detail.querySelectorAll("button")]; buttons.forEach(button => { button.disabled = true; }); setStatus("Guardando decisión…");
    try {
      await api.review({ uid: item.uid, decision, reason });
      setStatus(decision === "approve" ? "Identidad verificada." : decision === "reject" ? "Solicitud rechazada." : "Verificación revocada.");
      await refresh();
    } catch (error) { setStatus(error.message || "No se pudo guardar la decisión."); buttons.forEach(button => { button.disabled = false; }); }
  }
  async function refresh() {
    if (disposed) return;
    const currentGeneration = ++generation; clearUrls(); selectedUid = ""; detail.innerHTML = '<p class="muted">Seleccioná una solicitud para revisar sus documentos.</p>';
    list.replaceChildren(); refreshButton.disabled = true; setStatus("Consultando solicitudes…");
    try {
      const result = await api.listRequests(filter.value);
      if (disposed || currentGeneration !== generation) return;
      requests = Array.isArray(result?.requests) ? result.requests : []; renderList();
      setStatus(requests.length + (requests.length === 1 ? " solicitud." : " solicitudes."));
    } catch (error) { if (currentGeneration === generation) setStatus(error.message || "No se pudo consultar la bandeja."); }
    finally { if (!disposed && currentGeneration === generation) refreshButton.disabled = false; }
  }
  const onRefresh = () => { void refresh(); }, onFilter = () => { void refresh(); };
  refreshButton.addEventListener("click", onRefresh); filter.addEventListener("change", onFilter); void refresh();
  return () => {
    if (disposed) return; disposed = true; generation++; clearUrls();
    refreshButton.removeEventListener("click", onRefresh); filter.removeEventListener("change", onFilter); root.replaceChildren();
  };
}
