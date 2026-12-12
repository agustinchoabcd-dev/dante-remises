const SAFE_TARGET_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function targetMetadata(target) {
  const element = target?.closest?.("button,input,select,textarea,a,[role='button'],[data-action]");
  if (!element) return null;
  const id = typeof element.id === "string" && SAFE_TARGET_ID.test(element.id) ? element.id : "";
  const tag = String(element.tagName || "").toLowerCase();
  const action = typeof element.dataset?.action === "string" && SAFE_TARGET_ID.test(element.dataset.action)
    ? element.dataset.action : "";
  return { target: id || tag || "unknown", tag, action };
}

function serviceForUrl(value, base) {
  try {
    const url = new URL(typeof value === "string" ? value : value?.url || "", base);
    const host = url.hostname.toLowerCase();
    if (host.endsWith("firebaseio.com") || host.endsWith("firebasedatabase.app")) return "firebase.rtdb";
    if (host.endsWith("workers.dev")) return "cloudflare.worker";
    if (host === "api.mapbox.com" || host.endsWith(".mapbox.com")) return "mapbox";
    if (host === "api.geoapify.com" || host.endsWith(".geoapify.com")) return "geoapify";
    if (host.endsWith(".backblazeb2.com")) return "backblaze.b2";
    if (host.includes("locationiq.com")) return "locationiq";
    if (host.includes("openstreetmap.org")) return "openstreetmap";
    if (host.endsWith("googleapis.com") || host.endsWith("gstatic.com")) return "google";
    if (host === new URL(base).hostname) return "app.same-origin";
    return "external";
  } catch {
    return "unknown";
  }
}

function safeErrorMetadata(error, extraMessages = [], { includeMessage = false } = {}) {
  const baseMessage=error instanceof Error?error.message:(typeof error==="string"?error:(typeof error?.message==="string"?error.message:""));
  const message=[baseMessage,...extraMessages.filter(value=>typeof value==="string")].filter(Boolean).join(" ").slice(0,500)
    .replace(/https?:\/\/[^\s"'<>]+/gi,"URL")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,"EMAIL")
    .replace(/\b(?:\+?\d[\d(). -]{7,}\d)\b/g,"NUMBER")
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,"TOKEN")
    .replace(/([?&](?:auth|token|key|api_key)=)[^&\s]+/gi,"$1REDACTED")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g,"REDACTED")
    .replace(/[^\p{L}\p{N}_ .,:|+()/=-]/gu," ")
    .replace(/\s+/g," ").trim().slice(0,120);
  const technicalMessage=/(permission|denied|unauthori[sz]ed|network|fetch|timeout|timed out|unavailable|not found|failed|failure|invalid|quota|connection|disconnected|cancelled|canceled|blocked|refused|unreachable|error|token|auth|mapbox|webgl|worker|style|tile|sprite|glyph|cors|resource|request|firebase|gps|gnss|ubicaci|chofer)/i.test(message)?message:"";
  const retainedMessage=technicalMessage||(includeMessage?message:"");
  const code=String(error?.code||"").slice(0,80);
  const stack=String(error?.stack||new Error().stack||"");
  const callerStack=stack.split("\n").filter(line=>!line.includes("app-telemetry.mjs")).join("\n");
  const match=callerStack.match(/([^/\s?#]+\.(?:m?js|html)):(\d+):(\d+)/m);
  const source=(match?.[1]||"").slice(0,64);
  return {
    errorType:String(error?.name||(typeof error==="string"?"LoggedError":"")).slice(0,64),
    ...(code&&/^[A-Za-z0-9_./-]+$/.test(code)?{errorCode:code}:{}),
    ...(retainedMessage?{errorMessage:retainedMessage}:{}),
    ...(source&&/^[A-Za-z0-9_.-]+$/.test(source)?{source}:{}),
    ...(match?{line:Number(match[2]),column:Number(match[3])}:{})
  };
}
export function installAppTelemetry({ runtime = globalThis, monitor } = {}) {
  if (!monitor || typeof monitor.mark !== "function") throw new TypeError("A diagnostics monitor is required");
  const doc = runtime.document;
  const removers = [];
  const listen = (target, type, handler, options) => {
    target?.addEventListener?.(type, handler, options);
    removers.push(() => target?.removeEventListener?.(type, handler, options));
  };

  listen(doc, "click", event => {
    const meta = targetMetadata(event.target);
    if (meta) monitor.mark("ui.click", meta);
  }, true);
  listen(doc, "change", event => {
    const meta = targetMetadata(event.target);
    if (meta) monitor.mark("ui.change", meta);
  }, true);
  listen(doc, "submit", event => {
    const meta = targetMetadata(event.target);
    if (meta) monitor.mark("ui.submit", meta);
  }, true);
  listen(runtime, "online", () => monitor.mark("network.online", { networkOnline: true }));
  listen(runtime, "offline", () => monitor.mark("network.offline", { networkOnline: false }));
  const mapErrorSeen = new Map();
  listen(runtime, "dante-map-error", event => {
    const detail=event?.detail||{};
    const rawMessage=String(detail.errorMessage||"").trim();
    const error=new Error(rawMessage||"Mapbox emitted an error without a message");
    error.name=String(detail.errorName||"Error");
    if(detail.errorCode)error.code=String(detail.errorCode);
    const metadata=safeErrorMetadata(error,[rawMessage],{includeMessage:true});
    const signature=JSON.stringify([metadata.errorType,metadata.errorCode,metadata.errorMessage,detail.statusCode,detail.sourceId,detail.source,detail.line,detail.column]);
    const now=Date.now();
    const previous=mapErrorSeen.get(signature);
    if(previous&&now-previous<3000)return;
    mapErrorSeen.set(signature,now);
    monitor.mark("map.error",{
      component:"mapbox",
      ...(metadata.errorType?{errorType:metadata.errorType}:{}),
      ...(metadata.errorCode?{errorCode:metadata.errorCode}:{}),
      errorMessage:metadata.errorMessage||"Mapbox error details unavailable",
      ...(Number(detail.statusCode)>0?{statusCode:Number(detail.statusCode)}:{}),
      ...(detail.sourceId?{sourceId:String(detail.sourceId).slice(0,64)}:{}),
      ...(detail.eventType?{eventType:String(detail.eventType).slice(0,40)}:{}),
      ...(detail.source?{source:String(detail.source).slice(0,64)}:{}),
      ...(Number(detail.line)>0?{line:Number(detail.line)}:{}),
      ...(Number(detail.column)>0?{column:Number(detail.column)}:{})
    });
  });

  listen(runtime, "pageshow", () => monitor.mark("app.lifecycle", { phase: "pageshow" }));
  listen(runtime, "pagehide", () => monitor.mark("app.lifecycle", { phase: "pagehide" }));

  if (typeof runtime.fetch === "function") {
    const originalFetch = runtime.fetch;
    runtime.fetch = async function(...args) {
      const requestUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
      if (requestUrl.includes("/v1/chat/diagnostics")) return originalFetch.apply(this, args);
      const startedAt = Date.now();
      const service = serviceForUrl(args[0], runtime.location?.href || "https://localhost/");
      const request = args[1] || {};
      const method = String(request.method || args[0]?.method || "GET").toUpperCase();
      const safeMethod = /^[A-Z]{3,8}$/.test(method) ? method : "OTHER";
      monitor.mark("network.fetch.start", { service, method: safeMethod });
      try {
        const response = await originalFetch.apply(this, args);
        monitor.mark("network.fetch.end", {
          service, method: safeMethod, statusCode: response.status,
          ok: response.ok, durationMs: Math.max(0, Date.now() - startedAt)
        });
        return response;
      } catch (error) {
        const metadata=safeErrorMetadata(error);
        monitor.mark("network.fetch.error", {
          service, method: safeMethod, errorType: error?.name || "NetworkError",
          ...(metadata.errorCode?{errorCode:metadata.errorCode}:{}),
          ...(metadata.errorMessage?{errorMessage:metadata.errorMessage}:{}),
          durationMs: Math.max(0, Date.now() - startedAt)
        });
        throw error;
      }
    };
    removers.push(() => { runtime.fetch = originalFetch; });
  }

  const consoleMethods = ["log", "info", "debug", "error", "warn"];
  for (const level of consoleMethods) {
    const original = runtime.console?.[level]?.bind(runtime.console);
    if (!original) continue;
    runtime.console[level] = (...args) => {
      original(...args);
      const error = args.find(value => value instanceof Error) || args.find(value => value && typeof value === "object" && (typeof value.message === "string" || typeof value.code === "string" || typeof value.stack === "string" || typeof value.name === "string"));
      const metadata=safeErrorMetadata(error,args);
      monitor.mark(`console.${level}`, {
        errorType: metadata.errorType || (level === "error" ? "LoggedError" : level === "warn" ? "LoggedWarning" : ""),
        ...(metadata.errorCode?{errorCode:metadata.errorCode}:{}),
        ...(metadata.errorMessage?{errorMessage:metadata.errorMessage}:{}),
        ...(metadata.source?{source:metadata.source}:{}),
        ...(metadata.line?{line:metadata.line}:{}),
        ...(metadata.column?{column:metadata.column}:{})
      });
    };
    removers.push(() => { runtime.console[level] = original; });
  }

  let observer = null;
  try {
    if (typeof runtime.PerformanceObserver === "function") {
      observer = new runtime.PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          monitor.mark("performance.longtask", {
            durationMs: Math.max(0, Math.round(entry.duration)),
            elapsedMs: Math.max(0, Math.round(entry.startTime))
          });
        }
      });
      observer.observe({ type: "longtask", buffered: true });
      removers.push(() => observer.disconnect());
    }
  } catch {
    monitor.mark("performance.longtask", { errorType: "ObserverUnavailable" });
  }

  return () => {
    for (const remove of removers.splice(0)) {
      try { remove(); } catch {}
    }
  };
}
