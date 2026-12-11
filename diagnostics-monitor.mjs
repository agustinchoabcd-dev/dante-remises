const MAX_EVENTS = 500;
const MAX_BATCH_EVENTS = 120;
const MAX_BATCH_BYTES = 32 * 1024;
const ALLOWED_TYPES = new Set([
  "app.start", "app.visibility", "auth.state", "auth.role.error",
  "firebase.cars.listener.attached", "firebase.cars.callback.enter", "firebase.cars.first_snapshot", "firebase.availability.connect",
  "firebase.cars.snapshot", "firebase.cars.error", "firebase.cars.ready",
  "firebase.staffPhotos.listener.attached", "firebase.staffPhotos.callback.enter",
  "firebase.staffPhotos.first_snapshot", "firebase.staffPhotos.snapshot", "firebase.staffPhotos.snapshot.empty_ignored", "firebase.staffPhotos.error",
  "firebase.staffPhotos.write.start", "firebase.staffPhotos.write.success", "firebase.staffPhotos.write.verified", "firebase.staffPhotos.write.verify_error", "firebase.staffPhotos.write.error",
  "firebase.staffPhotos.auth_get.success", "firebase.staffPhotos.auth_get.error",
  "firebase.presence.listener.attached", "firebase.presence.snapshot",
  "firebase.presence.error", "firebase.presence.registered", "firebase.cars.initial_get.success", "firebase.cars.initial_get.error", "firebase.staffPhotos.initial_get.success", "firebase.staffPhotos.initial_get.error", "firebase.status.write.start",
  "firebase.status.write.success", "firebase.status.write.error",
  "firebase.status.location_cleanup.error", "firebase.status.rollback_read.error", "firebase.presence.registration.stale", "firebase.staffPhotos.updated_error",
  "trip.push.registration", "trip.push.registration.error", "trip.push.road-distances", "trip.push.road-distances.error",
  "trip.push.requested", "trip.push.request.error",
  "js.error", "js.unhandled_rejection",
  "ui.click", "ui.change", "ui.submit", "ui.view", "ui.render", "ui.action",
  "network.fetch.start", "network.fetch.end", "network.fetch.error", "network.online", "network.offline",
  "performance.longtask", "map.error", "console.log", "console.info", "console.debug", "console.error", "console.warn", "app.lifecycle", "firebase.operation",
  "gps.watch.lifecycle", "gps.watch.error", "gps.fix.received",
  "firebase.driverLocation.write.start", "firebase.driverLocation.write.success", "firebase.driverLocation.write.error",
  "firebase.driverLocations.listener.attached", "firebase.driverLocations.snapshot", "firebase.driverLocations.error",
  "map.driver.marker.add", "map.driver.marker.update", "map.driver.marker.remove", "map.driver.marker.skipped",
  "firebase.tripInbox.update.start", "firebase.tripInbox.update.success", "firebase.tripInbox.update.error"
]);
const ALLOWED_DETAILS = new Set([
  "phase", "code", "name", "children", "carId", "status", "online",
  "connected", "role", "elapsedMs", "count", "authenticated",
  "summary", "networkOnline", "ready", "durationMs", "line", "column", "source", "bytes", "kind", "profilePresent", "vehiclePresent",
  "seq", "target", "tag", "view", "action", "service", "method", "statusCode", "ok", "errorType", "component", "sourceId", "eventType", "event", "state", "result",
  "status", "accepted", "registered", "provider", "originAvailable", "destinationAvailable", "errorCode", "errorMessage",
  "kind", "reason", "locationAvailable", "accuracyMeters", "ageMs", "activeWatchCount", "watchCallbackCount",
  "watchStartCount", "watchStartErrorCount", "lastWatchCallbackAgeMs", "trackingServiceActive",
  "trackingServiceStartCount", "trackingServiceCommandCount", "trackingServiceGnssStatusRegistered",
  "trackingServiceLastError", "lastWatchProvider", "lastWatchError", "action"
]);

function cleanDetails(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const clean = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!ALLOWED_DETAILS.has(key)) continue;
    if (typeof raw === "boolean") clean[key] = raw;
    else if (typeof raw === "number" && Number.isFinite(raw)) clean[key] = Math.max(0, Math.min(raw, 10_000_000));
    else if (typeof raw === "string") {
      const text = raw.slice(0, key === "summary" || key === "errorMessage" ? 120 : key === "errorCode" ? 80 : 64);
      if (key === "errorMessage" && /^[\\p{L}\\p{N}_.:,|+ /()-]*$/.test(text)) clean[key] = text;
      else if (key === "errorCode" && /^[A-Za-z0-9_./-]*$/.test(text)) clean[key] = text;
      else if (/^[\\p{L}\\p{N}_.:,|+ -]*$/.test(text)) clean[key] = text;
    }
  }
  return clean;
}

function makeClientInfo(runtime) {
  const ua = String(runtime.navigator?.userAgent || "");
  const platform = /Android/i.test(ua) ? "android"
    : /iPhone|iPad|iPod/i.test(ua) ? "ios"
      : ua ? "web" : "unknown";
  const browser = ua.match(/(?:Chrome|CriOS|Firefox|Edg|OPR)\/(\d+)/i);
  return {
    appVersion: "0.6.1",
    build: String(runtime.__DANTE_BUILD__ || "unreported").slice(0, 24),
    platform,
    browserMajor: browser ? Number(browser[1]) : 0,
    networkOnline: typeof runtime.navigator?.onLine === "boolean" ? runtime.navigator.onLine : null
  };
}

export function createDiagnosticsMonitor({
  runtime = globalThis,
  fetchImpl = (...args) => runtime.fetch(...args),
  now = () => Date.now(),
  randomUUID = () => runtime.crypto?.randomUUID?.() || (() => {
    const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
    return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${((8 + Math.floor(Math.random() * 4)).toString(16))}${hex().slice(1)}-${hex()}${hex()}${hex()}`;
  })()
} = {}) {
  const startedAt = now();
  const sessionId = `s${startedAt.toString(36)}-${randomUUID()}`;
  const events = [];
  let revision = 0;
  let uploadedRevision = 0;
  let nextSequence = 1;
  let endpoint = "";
  let getToken = null;
  let getContext = null;
  let client = makeClientInfo(runtime);
  let timer = null;
  let inFlight = null;
  let retryDelayMs = 1500;
  let lastUploadStatus = "idle";
  let lastUploadError = "";
  let lastUploadAt = 0;
  let lastAttempt = null;

  const setTimer = runtime.setTimeout?.bind(runtime) || setTimeout;
  const clearTimer = runtime.clearTimeout?.bind(runtime) || clearTimeout;

  function schedule(delay = 8000) {
    if (!endpoint || !getToken || timer !== null || runtime.navigator?.onLine === false) return;
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, delay);
  }

  function mark(type, details = {}) {
    if (!ALLOWED_TYPES.has(type)) return false;
    const safeDetails = cleanDetails(details);
    const seq = nextSequence++;
    events.push({ seq, at: now(), type, details: safeDetails });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    revision++;
    const urgent = type === "js.error" || type === "js.unhandled_rejection" || type === "network.fetch.error";
    schedule(urgent ? 0 : revision - uploadedRevision >= 8 ? 500 : 1500);
    return true;
  }

  function configure(options = {}) {
    if (typeof options.endpoint === "string") endpoint = options.endpoint.replace(/\/$/, "");
    if (typeof options.getToken === "function") getToken = options.getToken;
    if (typeof options.getContext === "function") getContext = options.getContext;
    if (options.client && typeof options.client === "object") {
      client = { ...client, ...options.client };
    }
    schedule(0);
  }

  async function flush() {
    if (!endpoint || !getToken || !events.length || revision <= uploadedRevision) return false;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      let authenticated = false;
      const attempt = {
        startedAt: now(),
        pageOrigin: String(runtime.location?.origin || "unknown").slice(0, 120),
        endpointOrigin: "unknown",
        endpointPath: "",
        method: "POST",
        stage: "token",
        tokenAvailable: false,
        httpStatus: null,
        errorName: "",
        errorMessage: "",
        durationMs: null,
        batchEventCount: 0,
        requestBytes: 0
      };
      try {
        try {
          const parsedEndpoint = new URL(endpoint);
          attempt.endpointOrigin = parsedEndpoint.origin;
          attempt.endpointPath = parsedEndpoint.pathname.slice(0, 120);
        } catch {}
        const token = await getToken();
        if (!token) {
          lastUploadStatus = "no_token";
          lastUploadError = "No hay token de autenticación";
          attempt.stage = "token";
          attempt.errorName = "MissingToken";
          attempt.errorMessage = "No se obtuvo un token de autenticación";
          return false;
        }
        authenticated = true;
        attempt.tokenAvailable = true;
        attempt.stage = "fetch";
        const context = typeof getContext === "function" ? getContext() || {} : {};
        const payloadBase = {
          sessionId,
          startedAt,
          client: { ...client, networkOnline: typeof runtime.navigator?.onLine === "boolean" ? runtime.navigator.onLine : client.networkOnline },
          context: {
            role: typeof context.role === "string" ? context.role : "unknown",
            carId: typeof context.carId === "string" ? context.carId : ""
          }
        };
        const encoder = new TextEncoder();
        const pendingEvents = events.filter(event => event.seq > uploadedRevision);
        const batchEvents = [];
        let requestBody = "";
        for (const event of pendingEvents) {
          const candidateEvents = [...batchEvents, event];
          const candidateBody = JSON.stringify({ ...payloadBase, events: candidateEvents });
          const candidateBytes = encoder.encode(candidateBody).byteLength;
          if (batchEvents.length >= MAX_BATCH_EVENTS ||
              (batchEvents.length > 0 && candidateBytes > MAX_BATCH_BYTES)) break;
          batchEvents.push(event);
          requestBody = candidateBody;
          if (batchEvents.length >= MAX_BATCH_EVENTS) break;
        }
        if (!batchEvents.length) return true;
        attempt.batchEventCount = batchEvents.length;
        attempt.requestBytes = encoder.encode(requestBody).byteLength;
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: requestBody,
          cache: "no-store",
          credentials: "omit"
        });
        attempt.httpStatus = Number.isFinite(Number(response?.status)) ? Number(response.status) : null;
        attempt.stage = "response";
        if (!response?.ok) {
          let serverError = "";
          try {
            const errorResponse = typeof response.clone === "function" ? response.clone() : response;
            const payload = await errorResponse.json();
            const raw = String(payload?.error || payload?.message || "");
            serverError = raw.replace(/[^A-Za-z0-9_.: -]/g, " ").replace(/\\s+/g, " ").trim().slice(0, 100);
          } catch {}
          lastUploadStatus = "http_" + String(response?.status ?? "unknown");
          attempt.errorName = "HttpError";
          attempt.errorMessage = serverError;
          lastUploadError = ("HTTP " + String(response?.status ?? "desconocido") + (serverError ? ": " + serverError : "")).slice(0, 140);
          retryDelayMs = Math.min(60_000, Math.max(1500, retryDelayMs * 2));
          return false;
        }
        uploadedRevision = batchEvents[batchEvents.length - 1].seq;
        lastUploadStatus = "ok";
        lastUploadError = "";
        lastUploadAt = Date.now();
        retryDelayMs = 1500;
        return true;
      } catch (error) {
        lastUploadStatus = "network_error";
        attempt.errorName = String(error?.name || "Error").slice(0, 64);
        attempt.errorMessage = String(error?.message || "falló la conexión").slice(0, 140);
        lastUploadError = (attempt.errorName + ": " + attempt.errorMessage).slice(0, 140);
        retryDelayMs = Math.min(60_000, Math.max(1500, retryDelayMs * 2));
        return false;
      } finally {
        attempt.durationMs = Math.max(0, now() - attempt.startedAt);
        attempt.completedAt = now();
        lastAttempt = { ...attempt };
        inFlight = null;
        if (authenticated && revision > uploadedRevision) schedule(retryDelayMs);
      }
    })();
    return inFlight;
  }

  function errorLocation(error, fallbackSource = "") {
    const stack = String(error?.stack || "");
    const match = stack.match(/([^/\s?#]+\.(?:m?js|html)):(\d+):(\d+)/m);
    const source = (match?.[1] || fallbackSource || "unknown").slice(0, 64);
    return {
      source: /^[A-Za-z0-9_.-]+$/.test(source) ? source : "unknown",
      line: Number(match?.[2] || 0),
      column: Number(match?.[3] || 0)
    };
  }

  runtime.addEventListener?.("error", event => {
    const filename = String(event?.filename || "").split(/[/?#]/).pop();
    mark("js.error", {
      name: event?.error?.name || "Error",
      source: /^[A-Za-z0-9_.-]+$/.test(filename) ? filename : "unknown",
      line: Number(event?.lineno || 0),
      column: Number(event?.colno || 0)
    });
  });
  runtime.addEventListener?.("unhandledrejection", event => {
    mark("js.unhandled_rejection", {
      name: event?.reason?.name || "PromiseRejection",
      ...errorLocation(event?.reason)
    });
  });
  runtime.addEventListener?.("pagehide", () => { void flush(); });
  runtime.document?.addEventListener?.("visibilitychange", () => {
    const phase = runtime.document.visibilityState === "hidden" ? "hidden" : "visible";
    mark("app.visibility", { phase });
    if (phase === "hidden") void flush();
  });

  return {
    configure,
    mark,
    flush,
    clearLocal() {
      if (inFlight) return false;
      const removed = events.length;
      events.length = 0;
      uploadedRevision = revision;
      lastUploadStatus = "cleared_local";
      lastUploadError = "";
      lastAttempt = null;
      return removed;
    },
    sessionId,
    startedAt,
    snapshot: () => events.map(event => ({ ...event, details: { ...event.details } })),
    get pendingCount() { return events.reduce((count, event) => count + (event.seq > uploadedRevision ? 1 : 0), 0); },
    get maxEvents() { return MAX_EVENTS; },
    get syncStatus() { return lastUploadStatus; },
    get syncError() { return lastUploadError; },
    get lastUploadAt() { return lastUploadAt; },
    get lastAttempt() { return lastAttempt ? { ...lastAttempt } : null; }
  };
}

export const diagnostics = createDiagnosticsMonitor();
