import {performanceMonitor} from "./perf-monitor.mjs";

const MAX_MESSAGE_LENGTH = 2000;

export class ChatApiError extends Error {
  constructor(message, { status = 0, retryAfter = null, payload = null } = {}) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
    this.retryAfter = retryAfter;
    this.payload = payload;
  }
}

export class ChatApiClient {
  constructor({ baseUrl, getIdToken, fetchImpl = globalThis.fetch?.bind(globalThis) }) {
    if (typeof baseUrl !== "string" || !baseUrl.trim()) {
      throw new TypeError("Chat API baseUrl is required");
    }
    if (typeof getIdToken !== "function") {
      throw new TypeError("Chat API getIdToken callback is required");
    }
    if (typeof fetchImpl !== "function") {
      throw new TypeError("Chat API fetch implementation is required");
    }
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new TypeError("Chat API must use HTTPS outside localhost");
    }
    this.baseUrl = parsed.href.replace(/\/$/, "");
    this.getIdToken = getIdToken;
    this.fetchImpl = fetchImpl;
    this.pendingMessageIds = new Map();
  }

  async request(path, { method = "GET", body } = {}) {
    const token = await this.getIdToken();
    if (typeof token !== "string" || !token.trim()) {
      throw new ChatApiError("La sesión expiró. Volvé a iniciar sesión.", { status: 401 });
    }
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const options = { method, headers, cache: "no-store" };
    if (body !== undefined) {
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        options.body = body;
      } else {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(body);
      }
    }

    let response;
    try {
      response = await performanceMonitor.measureAsync(`chat.fetch.${method}.${path.split("?")[0]}`,()=>this.fetchImpl(`${this.baseUrl}${path}`,options));
    } catch (error) {
      const causeName = error instanceof Error ? error.name : "UnknownError";
      const causeMessage = error instanceof Error ? error.message : String(error);
      const origin = globalThis.location?.origin || "origen desconocido";
      console.error("Dante chat network request failed", {
        causeName,
        causeMessage,
        origin,
        endpoint: `${this.baseUrl}${path}`
      });
      throw new ChatApiError(
        `No se pudo conectar con el servicio de chat. Revisá tu conexión. [${causeName}: ${causeMessage}; origen: ${origin}]`,
        { status: 0, payload: { causeName, causeMessage, origin } }
      );
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const retryAfter = response.headers?.get?.("Retry-After") || null;
      const message = typeof payload?.error === "string"
        ? payload.error
        : `El servicio de chat respondió HTTP ${response.status}.`;
      throw new ChatApiError(message, { status: response.status, retryAfter, payload });
    }
    if (!payload || typeof payload !== "object") {
      throw new ChatApiError("El servicio de chat devolvió una respuesta inválida.", { status: response.status });
    }
    return payload;
  }

  openConversation({ target, targetUid, tripId, workspaceRole } = {}) {
    const body = { target };
    if (workspaceRole) body.workspaceRole = workspaceRole;
    if (targetUid) body.targetUid = targetUid;
    if (tripId) body.tripId = tripId;
    return this.request("/v1/chat/conversations", { method: "POST", body });
  }

  listOperators(workspaceRole = "") {
    const query = workspaceRole ? `?workspaceRole=${encodeURIComponent(workspaceRole)}` : "";
    return this.request(`/v1/chat/operators${query}`);
  }

  setOperatorPresence(workspaceRole = "") {
    return this.request("/v1/chat/presence", { method: "POST", body: workspaceRole ? { workspaceRole } : {} });
  }

  clearOperatorPresence(workspaceRole = "") {
    return this.request("/v1/chat/presence", { method: "DELETE", body: workspaceRole ? { workspaceRole } : {} });
  }

  getParticipantPhoto(conversationId, uid) {
    if (typeof conversationId !== "string" || !conversationId || typeof uid !== "string" || !uid) {
      throw new TypeError("conversationId and participant uid are required");
    }
    const params = new URLSearchParams({ conversationId, uid });
    return this.request(`/v1/chat/participant-photo?${params.toString()}`);
  }

  getProfilePhoto(uid) {
    if (typeof uid !== "string" || !uid) {
      throw new TypeError("profile uid is required");
    }
    const params = new URLSearchParams({ uid });
    return this.request(`/v1/chat/profile-photo?${params.toString()}`);
  }

  async getProfilePhotoContent(uid) {
    if (typeof uid !== "string" || !uid) throw new TypeError("profile uid is required");
    const token = await this.getIdToken();
    if (typeof token !== "string" || !token.trim()) {
      throw new ChatApiError("La sesión expiró. Volvé a iniciar sesión.", { status: 401 });
    }
    const params = new URLSearchParams({ uid });
    const path = `/v1/chat/profile-photo/content?${params.toString()}`;
    let response;
    try {
      response = await performanceMonitor.measureAsync(
        "chat.fetch.GET./v1/chat/profile-photo/content",
        () => this.fetchImpl(`${this.baseUrl}${path}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}`, Accept: "image/jpeg" },
          cache: "no-store"
        })
      );
    } catch (error) {
      throw new ChatApiError("No se pudo descargar la foto del participante.", {
        status: 0,
        payload: { causeName: error instanceof Error ? error.name : "UnknownError" }
      });
    }
    if (!response.ok) {
      let payload = null;
      try { payload = await response.json(); } catch {}
      throw new ChatApiError(
        typeof payload?.error === "string" ? payload.error : `El servicio de chat respondió HTTP ${response.status}.`,
        { status: response.status, payload }
      );
    }
    const blob = await response.blob();
    if (!blob.size || blob.size > 1_000_000 || (blob.type && blob.type !== "image/jpeg")) {
      throw new ChatApiError("El servicio devolvió una foto inválida.", { status: response.status });
    }
    return blob.type ? blob : new Blob([blob], { type: "image/jpeg" });
  }

  getAttachmentReadUrl(conversationId, key) {
    if (typeof conversationId !== "string" || !conversationId || typeof key !== "string" || !key) {
      throw new TypeError("conversationId and attachment key are required");
    }
    const params = new URLSearchParams({ conversationId, key });
    return this.request(`/v1/chat/attachments/read-url?${params.toString()}`);
  }

  async sendAttachment({ conversationId, file, type, clientMessageId, caption = "", fileName = "" } = {}) {
    if (typeof conversationId !== "string" || !conversationId) throw new TypeError("conversationId is required");
    if (!["image", "audio"].includes(type)) throw new TypeError("Attachment type must be image or audio");
    if (!file || typeof file.arrayBuffer !== "function" || !Number.isFinite(file.size)) throw new TypeError("A file or Blob is required");
    const maximumBytes = type === "image" ? 8_000_000 : 5_000_000;
    if (file.size < 1 || file.size > maximumBytes) throw new TypeError("Attachment exceeds the allowed size");
    if (typeof clientMessageId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(clientMessageId)) {
      throw new TypeError("A stable clientMessageId is required");
    }
    if (typeof caption !== "string" || caption.length > MAX_MESSAGE_LENGTH) throw new TypeError("Caption is too long");
    const form = new FormData();
    form.set("conversationId", conversationId);
    form.set("type", type);
    form.set("clientMessageId", clientMessageId);
    form.set("caption", caption);
    form.set("file", file, fileName || (type === "image" ? "image.jpg" : "voice-message"));
    const send = () => this.request("/v1/chat/attachments", { method: "POST", body: form });
    try {
      return await send();
    } catch (error) {
      if (error instanceof ChatApiError && (error.status === 0 || error.status === 502)) return send();
      throw error;
    }
  }

  listConversations(cursor = null, workspaceRole = "") {
    const params = [];
    if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
    if (workspaceRole) params.push(`workspaceRole=${encodeURIComponent(workspaceRole)}`);
    const query = params.length ? `?${params.join("&")}` : "";
    return this.request(`/v1/chat/conversations${query}`);
  }

  listMessages(conversationId, cursor = null) {
    if (typeof conversationId !== "string" || !conversationId) {
      throw new TypeError("conversationId is required");
    }
    const params = new URLSearchParams({ conversationId });
    if (cursor) params.set("cursor", cursor);
    return this.request(`/v1/chat/messages?${params.toString()}`);
  }

  async openMessageStream(conversationId, { signal } = {}) {
    if (typeof conversationId !== "string" || !conversationId) {
      throw new TypeError("conversationId is required");
    }
    const token = await this.getIdToken();
    if (typeof token !== "string" || !token.trim()) {
      throw new ChatApiError("La sesión expiró. Volvé a iniciar sesión.", { status: 401 });
    }
    const params = new URLSearchParams({ conversationId });
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/chat/events?${params.toString()}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        cache: "no-store",
        signal
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ChatApiError("No se pudo abrir la conexión en tiempo real.", { status: 0 });
    }
    if (!response.ok) {
      let payload = null;
      try { payload = await response.json(); } catch {}
      throw new ChatApiError(
        typeof payload?.error === "string" ? payload.error : `El servicio de chat respondió HTTP ${response.status}.`,
        { status: response.status, payload }
      );
    }
    if (!response.body || typeof response.body.getReader !== "function") {
      throw new ChatApiError("El dispositivo no admite la conexión de chat en tiempo real.", { status: 0 });
    }
    return response;
  }

  async sendMessage({ conversationId, text, clientMessageId } = {}) {
    const cleanText = typeof text === "string" ? text.trim() : "";
    if (!cleanText || cleanText.length > MAX_MESSAGE_LENGTH) {
      throw new TypeError(`Message must contain 1-${MAX_MESSAGE_LENGTH} characters`);
    }
    if (typeof conversationId !== "string" || !conversationId) {
      throw new TypeError("conversationId is required");
    }
    if (typeof clientMessageId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(clientMessageId)) {
      throw new TypeError("A stable clientMessageId is required");
    }
    const pendingKey = JSON.stringify([conversationId, cleanText]);
    const stableMessageId = this.pendingMessageIds.get(pendingKey) || clientMessageId;
    const body = { conversationId, text: cleanText, clientMessageId: stableMessageId };
    const send = () => this.request("/v1/chat/messages", { method: "POST", body });
    try {
      const result = await send();
      this.pendingMessageIds.delete(pendingKey);
      return result;
    } catch (error) {
      // A 502 or lost response can happen after RTDB has persisted the message.
      // Keep its idempotency key across UI retries and retry once immediately,
      // allowing the backend to repair indexes without creating duplicates.
      if (error instanceof ChatApiError && (error.status === 0 || error.status === 502)) {
        this.pendingMessageIds.set(pendingKey, stableMessageId);
        const result = await send();
        this.pendingMessageIds.delete(pendingKey);
        return result;
      }
      throw error;
    }
  }
}

export function mergeChatMessagePages(existing, incoming) {
  const messages = new Map();
  for (const page of [existing, incoming]) {
    if (!Array.isArray(page)) continue;
    for (const message of page) {
      if (!message || typeof message !== "object") continue;
      const id = typeof message.messageId === "string" && message.messageId
        ? message.messageId
        : typeof message.clientMessageId === "string" && message.clientMessageId
          ? message.clientMessageId
          : "";
      if (!id || messages.has(id)) continue;
      messages.set(id, message);
    }
  }
  return [...messages.values()].sort((a, b) => {
    const timeDifference = Number(a.createdAt || 0) - Number(b.createdAt || 0);
    if (timeDifference) return timeDifference;
    const aId = String(a.messageId || a.clientMessageId || "");
    const bId = String(b.messageId || b.clientMessageId || "");
    // Match the backend's deterministic code-point ordering (Firebase RTDB key order).
    return aId < bId ? -1 : aId > bId ? 1 : 0;
  });
}

export function createClientMessageId(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl || typeof cryptoImpl.randomUUID !== "function") {
    throw new Error("A secure random UUID generator is required");
  }
  return cryptoImpl.randomUUID().replace(/-/g, "");
}
