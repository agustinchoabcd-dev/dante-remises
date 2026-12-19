export function createIdentityVerificationClient({ baseUrl, getToken, fetchImpl = globalThis.fetch } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  if (!base || typeof getToken !== "function" || typeof fetchImpl !== "function") {
    throw new TypeError("Identity verification client requires baseUrl, getToken and fetch");
  }

  async function request(path, { method = "GET", body, blob = false, contentType = "" } = {}) {
    const token = await getToken();
    if (!token) throw new Error("Iniciá sesión para continuar.");
    const headers = { Authorization: "Bearer " + token };
    let payload;
    if (body !== undefined) {
      if (contentType) {
        headers["Content-Type"] = contentType;
        payload = body;
      } else {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body);
      }
    }
    const response = await fetchImpl(base + path, { method, headers, ...(payload !== undefined ? { body: payload } : {}), cache: "no-store" });
    if (!response.ok) {
      let message = "No se pudo completar la operación de verificación.";
      try {
        const result = await response.json();
        if (typeof result?.error === "string") message = result.error;
      } catch {}
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return blob ? response.blob() : response.json();
  }

  return Object.freeze({
    getStatus() { return request("/status"); },
    getBadge(uid) { return request("/badge?uid=" + encodeURIComponent(uid)); },
    requestUpload({ requestId, kind }) {
      return request("/upload-url", { method: "POST", body: { requestId, kind } });
    },
    upload(uploadUrl, imageBlob) {
      let target, expected;
      try { target = new URL(uploadUrl); expected = new URL(base); }
      catch { throw new TypeError("El servidor devolvió un destino de carga inválido."); }
      if (target.origin !== expected.origin || !target.pathname.startsWith(expected.pathname + "/upload")) {
        throw new TypeError("El servidor devolvió un destino de carga inválido.");
      }
      return request(target.pathname.slice(expected.pathname.length) + target.search, {
        method: "POST", body: imageBlob, contentType: "image/jpeg"
      });
    },
    submit({ requestId, dniKey, selfieKey }) {
      return request("/submit", { method: "POST", body: { requestId, dniKey, selfieKey } });
    },
    listRequests(status = "pending") {
      return request("/queue?status=" + encodeURIComponent(status));
    },
    getDocument(uid, kind) {
      return request("/document?uid=" + encodeURIComponent(uid) + "&kind=" + encodeURIComponent(kind), { blob: true });
    },
    review({ uid, decision, reason = "" }) {
      return request("/review", { method: "POST", body: { uid, decision, reason } });
    }
  });
}
