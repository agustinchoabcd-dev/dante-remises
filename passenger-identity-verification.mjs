function compressIdentityImage(file, maxBytes = 1_800_000) {
  if (!file || !String(file.type || "").startsWith("image/")) throw new Error("Elegí una imagen válida.");
  return createImageBitmap(file).then(async bitmap => {
    try {
      const ratio = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No se pudo preparar la imagen.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.88, 0.84, 0.8, 0.76, 0.7, 0.64]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= maxBytes) return blob;
      }
      throw new Error("La imagen supera el tamaño permitido. Probá con otra foto.");
    } finally { bitmap.close?.(); }
  });
}
function makeIdentityRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16); globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}
export function mountPassengerIdentityVerification({ root, api } = {}) {
  if (!root?.replaceChildren || !api) throw new TypeError("Passenger identity verification requires a root and API client");
  const doc = root.ownerDocument;
  root.innerHTML = `
    <section class="card panel passenger-identity-verification" style="margin-top:14px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div><h3>Verificación de identidad <span aria-hidden="true">✓</span></h3>
          <p class="muted">Es opcional. Si querés, podés verificar tu cuenta enviando el frente de tu DNI y una selfie tomada con la cámara frontal.</p></div>
        <span data-identity-badge class="identity-verified-badge hidden">Cuenta verificada</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><p data-passenger-identity-status class="hint" role="status" aria-live="polite">Consultando el estado…</p><button type="button" class="secondary" data-identity-refresh>Actualizar estado</button></div>
      <div data-passenger-identity-form>
        <p class="hint" role="note">Entorno de pruebas: usá únicamente imágenes ficticias y propias. No cargues DNI, selfies reales ni documentos de terceros; la política de conservación y eliminación todavía está pendiente. Los archivos quedan en B2 privado después de la decisión y aún no hay borrado automático.</p>
        <div class="field"><label for="passengerIdentityDni">Frente del DNI</label>
          <input id="passengerIdentityDni" type="file" accept="image/*">
          <small class="muted">Asegurate de que el nombre, número y fotografía se lean con claridad.</small></div>
        <div class="field"><label for="passengerIdentitySelfie">Selfie con cámara frontal</label>
          <input id="passengerIdentitySelfie" type="file" accept="image/*" capture="user">
          <small class="muted">Se solicitará abrir la cámara frontal. No se ofrece una opción de galería para la selfie.</small></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:10px">
          <figure style="margin:0"><img data-identity-dni-preview alt="Vista previa del DNI" class="hidden" style="width:100%;max-height:180px;object-fit:contain;border-radius:10px"><figcaption class="hint">DNI</figcaption></figure>
          <figure style="margin:0"><img data-identity-selfie-preview alt="Vista previa de la selfie" class="hidden" style="width:100%;max-height:180px;object-fit:contain;border-radius:10px"><figcaption class="hint">Selfie</figcaption></figure>
        </div>
        <div class="actions"><button type="button" class="primary" data-identity-submit disabled>Enviar para revisión</button></div>
        <p class="hint">La solicitud no es obligatoria y no afecta tu posibilidad de pedir viajes. Los documentos se guardan en almacenamiento privado y sólo los revisan operadores y administradores autorizados.</p>
      </div>
    </section>`;
  const status = root.querySelector("[data-passenger-identity-status]");
  const refreshButton = root.querySelector("[data-identity-refresh]");
  const form = root.querySelector("[data-passenger-identity-form]");
  const dniInput = root.querySelector("#passengerIdentityDni"), selfieInput = root.querySelector("#passengerIdentitySelfie");
  const submitButton = root.querySelector("[data-identity-submit]"), badge = root.querySelector("[data-identity-badge]");
  const dniPreview = root.querySelector("[data-identity-dni-preview]"), selfiePreview = root.querySelector("[data-identity-selfie-preview]");
  let dniBlob = null, selfieBlob = null, dniUrl = "", selfieUrl = "", busy = false, disposed = false;
  function say(message) { if (!disposed) status.textContent = message; }
  function setPreview(image, blob, previousUrl) {
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    if (!blob) { image.removeAttribute("src"); image.classList.add("hidden"); return ""; }
    const url = URL.createObjectURL(blob); image.src = url; image.classList.remove("hidden"); return url;
  }
  function updateSubmit() { submitButton.disabled = busy || !dniBlob || !selfieBlob; }
  async function selectImage(event, kind) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (!file || disposed) return;
    say(kind === "dni" ? "Preparando la imagen del DNI…" : "Preparando la selfie…");
    try {
      const blob = await compressIdentityImage(file); if (disposed) return;
      if (kind === "dni") { dniBlob = blob; dniUrl = setPreview(dniPreview, blob, dniUrl); }
      else { selfieBlob = blob; selfieUrl = setPreview(selfiePreview, blob, selfieUrl); }
      say("Las dos imágenes están listas. Podés enviar la solicitud cuando quieras.");
    } catch (error) { say(error.message || "No se pudo preparar la imagen."); }
    updateSubmit();
  }
  async function refreshStatus() {
    try {
      const result = await api.getStatus(); if (disposed) return;
      const state = result?.status || "unverified";
      if (state === "pending") { form.classList.add("hidden"); badge.classList.add("hidden"); say("Tu solicitud fue recibida y está pendiente de revisión por el personal de Dante Remises."); }
      else if (state === "verified") { form.classList.add("hidden"); badge.classList.remove("hidden"); say("Tu identidad fue revisada y aprobada. Tu cuenta está verificada."); }
      else if (state === "rejected") { form.classList.remove("hidden"); badge.classList.add("hidden"); say("La solicitud anterior fue rechazada. " + (result.reviewReason ? "Motivo: " + result.reviewReason : "Podés enviar nuevas imágenes.")); }
      else { form.classList.remove("hidden"); badge.classList.add("hidden"); say(result.reviewReason ? "La verificación anterior fue revocada: " + result.reviewReason : "Todavía no verificaste tu identidad. Es un proceso voluntario."); }
    } catch (error) { if (!disposed) { form.classList.remove("hidden"); badge.classList.add("hidden"); say(error.message || "No se pudo consultar el estado de verificación."); } }
  }
  async function submit() {
    if (busy || !dniBlob || !selfieBlob || disposed) return;
    busy = true; updateSubmit(); say("Preparando una carga privada y segura…");
    const requestId = makeIdentityRequestId();
    try {
      const dniTicket = await api.requestUpload({ requestId, kind: "dni" });
      await api.upload(dniTicket.uploadUrl, dniBlob);
      say("DNI cargado. Subiendo la selfie…");
      const selfieTicket = await api.requestUpload({ requestId, kind: "selfie" });
      await api.upload(selfieTicket.uploadUrl, selfieBlob);
      say("Enviando la solicitud a revisión…");
      await api.submit({ requestId, dniKey: dniTicket.key, selfieKey: selfieTicket.key });
      dniBlob = null; selfieBlob = null;
      dniUrl = setPreview(dniPreview, null, dniUrl); selfieUrl = setPreview(selfiePreview, null, selfieUrl);
      await refreshStatus();
    } catch (error) { say(error.message || "No se pudo enviar la solicitud. Revisá tu conexión e intentá nuevamente."); }
    finally { busy = false; updateSubmit(); }
  }
  const onDni = event => { void selectImage(event, "dni"); }, onSelfie = event => { void selectImage(event, "selfie"); }, onRefresh = () => { void refreshStatus(); };
  dniInput.addEventListener("change", onDni); selfieInput.addEventListener("change", onSelfie); submitButton.addEventListener("click", submit); refreshButton.addEventListener("click", onRefresh);
  void refreshStatus();
  return () => {
    if (disposed) return; disposed = true;
    dniInput.removeEventListener("change", onDni); selfieInput.removeEventListener("change", onSelfie); submitButton.removeEventListener("click", submit); refreshButton.removeEventListener("click", onRefresh);
    if (dniUrl) URL.revokeObjectURL(dniUrl); if (selfieUrl) URL.revokeObjectURL(selfieUrl);
    root.replaceChildren();
  };
}
