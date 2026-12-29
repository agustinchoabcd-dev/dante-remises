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
const reminderKey = (uid, kind) => "dante-identity-reminder:" + encodeURIComponent(uid || "passenger") + ":" + kind;
function getGlobalStorage(name) { try { return globalThis[name]; } catch { return null; } }
function readStorage(storage, key) { try { return storage?.getItem(key); } catch { return null; } }
function writeStorage(storage, key, value) { try { storage?.setItem(key, value); return true; } catch { return false; } }
export function shouldShowIdentityReminder(status, uid, stores = {}) {
  const local = stores.local ?? getGlobalStorage("localStorage"), session = stores.session ?? getGlobalStorage("sessionStorage");
  if (!["unverified", "rejected"].includes(status)) return false;
  if (readStorage(local, reminderKey(uid, "never")) === "1") return false;
  if (readStorage(session, reminderKey(uid, "later")) === "1") return false;
  return true;
}
function nativeImageBlob(result) {
  if (!result || result.cancelled) return null;
  if (typeof result.base64 !== "string") throw new Error("Android no devolvió la imagen de la cámara.");
  const binary = atob(result.base64), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: result.mimeType || "image/jpeg" });
}
export function mountPassengerIdentityReminder(options = {}) {
  const { api, uid = "", onVerifyAccount } = options;
  if (!api?.getStatus) throw new TypeError("Passenger identity reminder requires an API client");
  const doc = options.reminderRoot?.ownerDocument || globalThis.document;
  if (!doc?.body) throw new TypeError("A document body is required for the identity reminder");
  let disposed = false, overlay = null;
  function close() { if (overlay) overlay.remove(); overlay = null; }
  function show(state) {
    if (disposed || !shouldShowIdentityReminder(state, uid)) return;
    close();
    overlay = doc.createElement("div");
    overlay.className = "identity-reminder-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "identityReminderTitle");
    const dialog = doc.createElement("section"); dialog.className = "identity-reminder-dialog";
    const title = doc.createElement("h2"); title.id = "identityReminderTitle"; title.textContent = "🛡️ Verificá tu cuenta";
    const copy = doc.createElement("p"); copy.textContent = "La verificación es opcional. Podés confirmar tu identidad con una selfie tomada en el momento y el frente de tu DNI. No es necesaria para solicitar viajes.";
    const actions = doc.createElement("div"); actions.className = "identity-reminder-actions";
    const verify = doc.createElement("button"); verify.type = "button"; verify.className = "primary"; verify.textContent = "Verificar cuenta";
    const later = doc.createElement("button"); later.type = "button"; later.className = "secondary"; later.textContent = "Recordarme más tarde";
    const preference = doc.createElement("label"); preference.className = "identity-reminder-preference";
    const checkbox = doc.createElement("input"); checkbox.type = "checkbox";
    const preferenceText = doc.createElement("span"); preferenceText.textContent = "No volver a mostrar este mensaje";
    const accept = doc.createElement("button"); accept.type = "button"; accept.className = "secondary"; accept.textContent = "Aceptar"; accept.hidden = true;
    checkbox.addEventListener("change", () => { accept.hidden = !checkbox.checked; });
    preference.append(checkbox, preferenceText);
    verify.addEventListener("click", () => { close(); onVerifyAccount?.(); });
    later.addEventListener("click", () => { writeStorage(getGlobalStorage("sessionStorage"), reminderKey(uid, "later"), "1"); close(); });
    accept.addEventListener("click", () => { if (checkbox.checked) { writeStorage(getGlobalStorage("localStorage"), reminderKey(uid, "never"), "1"); close(); } });
    actions.append(verify, later, accept); dialog.append(title, copy, actions, preference); overlay.append(dialog); doc.body.append(overlay);
    verify.focus?.();
  }
  void api.getStatus().then(result => { if (!disposed) show(result?.status || "unverified"); })
    .catch(error => { if (!disposed) console.warn("No se pudo consultar el estado de verificación para el aviso:", error); });
  return () => { disposed = true; close(); };
}

export function mountPassengerIdentityVerification(options = {}) {
  const { root, api, native = false, nativeCapture } = options;
  if (!root?.replaceChildren || !api) throw new TypeError("Passenger identity verification requires a root and API client");
  const doc = root.ownerDocument;
  root.innerHTML = '<section class="card panel passenger-identity-verification" style="margin-top:12px">' +
    '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><h3>Verificación de identidad ✓</h3><p class="muted">Es opcional. Podés verificar tu cuenta enviando el frente de tu DNI y una selfie tomada en el momento con la cámara frontal.</p></div><span data-identity-badge class="identity-verified-badge hidden">Cuenta verificada</span></div>' +
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><p data-passenger-identity-status class="hint" role="status" aria-live="polite">Consultando el estado…</p><button type="button" class="secondary" data-identity-refresh>Actualizar estado</button></div>' +
    '<div data-passenger-identity-form><p class="hint" role="note">Entorno de pruebas: usá únicamente imágenes ficticias y propias. No cargues DNI, selfies reales ni documentos de terceros; la política de conservación y eliminación todavía está pendiente. Los archivos quedan en B2 privado después de la decisión y aún no hay borrado automático.</p>' +
    '<div class="field"><label>Frente del DNI</label><div class="actions"><button type="button" class="secondary" data-identity-dni-camera>📷 Tomar foto del DNI</button><button type="button" class="secondary" data-identity-dni-file>🖼️ Elegir archivo</button></div><input data-identity-dni-file-input type="file" accept="image/*" class="hidden"><small class="muted">Podés usar la cámara o seleccionar una imagen existente.</small></div>' +
    '<div class="field"><label>Selfie con cámara frontal</label><button type="button" class="secondary" data-identity-selfie-camera>📷 Abrir cámara frontal</button><small class="muted">La selfie se toma en el momento. No se permite elegir una imagen de la galería.</small></div>' +
    '<div data-identity-camera-panel class="hidden" style="display:grid;gap:9px;margin:10px 0"><video data-identity-camera-video autoplay muted playsinline style="width:100%;max-height:320px;object-fit:cover;border-radius:12px;background:#101820"></video><div class="actions"><button type="button" class="primary" data-identity-camera-capture>Capturar foto</button><button type="button" class="secondary" data-identity-camera-cancel>Cancelar</button></div></div>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:10px"><figure style="margin:0"><img data-identity-dni-preview alt="Vista previa del DNI" class="hidden" style="width:100%;max-height:180px;object-fit:contain;border-radius:10px"><figcaption class="hint">DNI</figcaption></figure><figure style="margin:0"><img data-identity-selfie-preview alt="Vista previa de la selfie" class="hidden" style="width:100%;max-height:180px;object-fit:contain;border-radius:10px"><figcaption class="hint">Selfie</figcaption></figure></div>' +
    '<div class="actions"><button type="button" class="primary" data-identity-submit disabled>Enviar para revisión</button></div><p class="hint">La solicitud no es obligatoria y no afecta tu posibilidad de pedir viajes. Los documentos se guardan en almacenamiento privado y sólo los revisan operadores y administradores autorizados.</p></div></section>';
  const status = root.querySelector("[data-passenger-identity-status]");
  const refreshButton = root.querySelector("[data-identity-refresh]");
  const form = root.querySelector("[data-passenger-identity-form]");
  const dniInput = root.querySelector("[data-identity-dni-file-input]");
  const submitButton = root.querySelector("[data-identity-submit]"), badge = root.querySelector("[data-identity-badge]");
  const dniPreview = root.querySelector("[data-identity-dni-preview]"), selfiePreview = root.querySelector("[data-identity-selfie-preview]");
  const cameraPanel = root.querySelector("[data-identity-camera-panel]"), cameraVideo = root.querySelector("[data-identity-camera-video]");
  let dniBlob = null, selfieBlob = null, dniUrl = "", selfieUrl = "", busy = false, disposed = false, cameraStream = null, cameraKind = "";
  function say(message) { if (!disposed) status.textContent = message; }
  function setPreview(image, blob, previousUrl) {
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    if (!blob) { image.removeAttribute("src"); image.classList.add("hidden"); return ""; }
    const url = URL.createObjectURL(blob); image.src = url; image.classList.remove("hidden"); return url;
  }
  function updateSubmit() { submitButton.disabled = busy || !dniBlob || !selfieBlob; }
  function stopCamera() {
    if (cameraStream) for (const track of cameraStream.getTracks()) track.stop();
    cameraStream = null; cameraVideo.srcObject = null; cameraPanel.classList.add("hidden"); cameraKind = "";
  }
  function acceptImage(blob, kind) {
    if (!blob) return;
    if (kind === "dni") { dniBlob = blob; dniUrl = setPreview(dniPreview, blob, dniUrl); }
    else { selfieBlob = blob; selfieUrl = setPreview(selfiePreview, blob, selfieUrl); }
    say("Las dos imágenes están listas. Podés enviar la solicitud cuando quieras.");
    updateSubmit();
  }
  async function prepareFile(file, kind) {
    if (!file || disposed) return;
    say(kind === "dni" ? "Preparando la imagen del DNI…" : "Preparando la selfie…");
    try { acceptImage(await compressIdentityImage(file), kind); }
    catch (error) { say(error.message || "No se pudo preparar la imagen."); }
  }
  async function openCamera(kind) {
    stopCamera(); cameraKind = kind;
    say(kind === "selfie" ? "Abriendo la cámara frontal…" : "Abriendo la cámara para fotografiar el DNI…");
    if (native && typeof nativeCapture === "function") {
      try {
        const result = await nativeCapture({ facing: kind === "selfie" ? "front" : "rear" });
        const blob = nativeImageBlob(result);
        if (blob) await prepareFile(new File([blob], kind + ".jpg", { type: blob.type || "image/jpeg" }), kind);
      } catch (error) { say(error.message || "No se pudo abrir la cámara."); }
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no permite abrir la cámara. Probá desde la aplicación Android o un navegador compatible.");
      const facingMode = kind === "selfie" ? "user" : "environment";
      cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { exact: facingMode }, width: { ideal: 1600 }, height: { ideal: 1200 } } });
      cameraVideo.srcObject = cameraStream; cameraPanel.classList.remove("hidden");
      await cameraVideo.play();
    } catch (error) {
      stopCamera();
      const message = error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError" ? "No se concedió permiso para usar la cámara." :
        error?.name === "OverconstrainedError" || error?.name === "NotFoundError" ? (kind === "selfie" ? "No se encontró una cámara frontal disponible." : "No se encontró una cámara trasera disponible.") :
        error?.message || "No se pudo iniciar la cámara.";
      say(message);
    }
  }
  async function captureCameraImage() {
    if (!cameraStream || !cameraVideo.videoWidth || !cameraVideo.videoHeight) { say("Esperá a que la cámara esté lista."); return; }
    const canvas = doc.createElement("canvas");
    canvas.width = cameraVideo.videoWidth; canvas.height = cameraVideo.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) { say("No se pudo capturar la imagen."); return; }
    context.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
    const kind = cameraKind, blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
    stopCamera();
    if (blob) await prepareFile(new File([blob], kind + ".jpg", { type: "image/jpeg" }), kind);
    else say("No se pudo generar la fotografía.");
  }
  async function selectDniFile(event) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
    if (file) await prepareFile(file, "dni");
  }
  async function refreshStatus() {
    try {
      const result = await api.getStatus(); if (disposed) return;
      const state = result?.status || "unverified";
      if (state === "pending") { form.classList.add("hidden"); badge.classList.add("hidden"); say("Tu solicitud fue recibida y está pendiente de revisión por el personal de Dante Remises."); }
      else if (state === "verified") { form.classList.add("hidden"); badge.classList.remove("hidden"); say("Tu identidad fue revisada y aprobada. Tu cuenta está verificada."); }
      else if (state === "rejected") { form.classList.remove("hidden"); badge.classList.add("hidden"); say("La solicitud anterior fue rechazada. " + (result.reviewReason ? "Motivo: " + result.reviewReason : "Podés enviar nuevas imágenes.")); }
      else { form.classList.remove("hidden"); badge.classList.add("hidden"); say(result.reviewReason ? "La verificación anterior fue revocada: " + result.reviewReason : "Todavía no verificaste tu identidad. Es un proceso voluntario."); }
    } catch (error) {
      if (!disposed) { form.classList.remove("hidden"); badge.classList.add("hidden"); say(error.message || "No se pudo consultar el estado de verificación."); }
    }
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
  const onDniFile = event => { void selectDniFile(event); };
  const onRefresh = () => { void refreshStatus(); };
  const onDniCamera = () => { void openCamera("dni"); };
  const onSelfieCamera = () => { void openCamera("selfie"); };
  const onCapture = () => { void captureCameraImage(); };
  const onCancel = () => stopCamera();
  const onDniFileButton = () => dniInput.click();
  dniInput.addEventListener("change", onDniFile);
  root.querySelector("[data-identity-dni-camera]").addEventListener("click", onDniCamera);
  root.querySelector("[data-identity-dni-file]").addEventListener("click", onDniFileButton);
  root.querySelector("[data-identity-selfie-camera]").addEventListener("click", onSelfieCamera);
  root.querySelector("[data-identity-camera-capture]").addEventListener("click", onCapture);
  root.querySelector("[data-identity-camera-cancel]").addEventListener("click", onCancel);
  submitButton.addEventListener("click", submit); refreshButton.addEventListener("click", onRefresh);
  void refreshStatus();
  return () => {
    if (disposed) return; disposed = true; stopCamera();
    dniInput.removeEventListener("change", onDniFile); submitButton.removeEventListener("click", submit); refreshButton.removeEventListener("click", onRefresh);
    if (dniUrl) URL.revokeObjectURL(dniUrl); if (selfieUrl) URL.revokeObjectURL(selfieUrl);
    root.replaceChildren(); if (reminderRoot) reminderRoot.replaceChildren();
  };
}
