import test from "node:test";
import assert from "node:assert/strict";
import { createDiagnosticsMonitor } from "./diagnostics-monitor.mjs";

function fakeRuntime() {
  const listeners = {};
  const documentListeners = {};
  return {
    listeners,
    documentListeners,
    addEventListener: (name, callback) => { listeners[name] = callback; },
    document: {
      visibilityState: "visible",
      addEventListener: (name, callback) => { documentListeners[name] = callback; }
    },
    navigator: { userAgent: "Mozilla/5.0 (Linux; Android 13) Chrome/120.0.0.0 Mobile", onLine: true },
    crypto: { randomUUID: () => "123e4567-e89b-12d3-a456-426614174000" },
    setTimeout: () => 1,
    clearTimeout: () => {}
  };
}

test("diagnostics monitor captures only allowlisted events and scalar details", () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({ runtime, now: () => 1_800_000_000_000 });
  monitor.mark("firebase.cars.error", {
    code: "PERMISSION_DENIED",
    message: "private content",
    uid: "private-uid",
    token: "private-token",
    summary: "144:libre|137:desconectado"
  });
  monitor.mark("chat.message", { message: "must not be captured" });

  const events = monitor.snapshot();
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].details, {
    code: "PERMISSION_DENIED",
    summary: "144:libre|137:desconectado"
  });
  assert.equal(JSON.stringify(events).includes("private-uid"), false);
  assert.equal(JSON.stringify(events).includes("private-token"), false);
  assert.equal(JSON.stringify(events).includes("private content"), false);
});

test("diagnostics monitor bounds its in-memory event buffer", () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({ runtime, now: () => 1_800_000_000_000 });
  for (let i = 0; i < 600; i++) monitor.mark("app.start", { count: i });
  assert.equal(monitor.snapshot().length, 500);
  assert.equal(monitor.snapshot()[0].details.count, 100);
});

test("diagnostics upload uses Firebase bearer token and excludes identity fields", async () => {
  const runtime = fakeRuntime();
  let sent = null;
  const monitor = createDiagnosticsMonitor({
    runtime,
    now: () => 1_800_000_000_000,
    fetchImpl: async (url, options) => {
      sent = { url, options, body: JSON.parse(options.body) };
      return { ok: true, status: 202 };
    }
  });
  monitor.mark("auth.state", { authenticated: true, role: "passenger", uid: "private-uid" });
  monitor.configure({
    endpoint: "https://worker.example.test/v1/chat/diagnostics",
    getToken: async () => "firebase-id-token",
    getContext: () => ({ role: "passenger", uid: "private-uid" })
  });
  assert.equal(await monitor.flush(), true);
  assert.equal(sent.url, "https://worker.example.test/v1/chat/diagnostics");
  assert.equal(sent.options.headers.Authorization, "Bearer firebase-id-token");
  assert.equal(sent.body.client.platform, "android");
  assert.equal(sent.body.events[0].seq, 1);
  assert.equal("uid" in sent.body.context, false);
  assert.equal(JSON.stringify(sent.body).includes("private-uid"), false);
  assert.equal(monitor.pendingCount, 0);
});

test("diagnostics upload remains pending when no authenticated user is available", async () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({ runtime, fetchImpl: async () => { throw new Error("must not fetch"); } });
  monitor.mark("app.start");
  monitor.configure({ endpoint: "https://worker.example.test/v1/chat/diagnostics", getToken: async () => null });
  assert.equal(await monitor.flush(), false);
  assert.equal(monitor.pendingCount, 1);
});

test("diagnostics sends ordered event batches and preserves the next sequence", async () => {
  const runtime = fakeRuntime();
  const sent = [];
  const monitor = createDiagnosticsMonitor({
    runtime,
    now: (() => { let n = 1_800_000_000_000; return () => n++; })(),
    fetchImpl: async (_url, options) => {
      sent.push(JSON.parse(options.body));
      return { ok: true, status: 202 };
    }
  });
  monitor.configure({
    endpoint: "https://worker.example.test/v1/chat/diagnostics",
    getToken: async () => "firebase-id-token"
  });
  for (let i = 0; i < 125; i++) monitor.mark("ui.click", { target: "button" });
  assert.equal(await monitor.flush(), true);
  assert.equal(sent[0].events.length, 120);
  assert.equal(sent[0].events[0].seq, 1);
  assert.equal(sent[0].events.at(-1).seq, 120);
  assert.equal(monitor.pendingCount, 5);
  assert.equal(await monitor.flush(), true);
  assert.equal(sent[1].events.length, 5);
  assert.equal(sent[1].events[0].seq, 121);
  assert.equal(sent[1].events.at(-1).seq, 125);
  assert.equal(monitor.pendingCount, 0);
});

test("Android WebView metadata prefers the Chrome engine version over Version/4.0", async () => {
  const runtime = fakeRuntime();
  runtime.navigator.userAgent = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36";
  let sent;
  const monitor = createDiagnosticsMonitor({
    runtime,
    now: () => 1_800_000_000_000,
    fetchImpl: async (_url, options) => { sent = JSON.parse(options.body); return { ok: true, status: 202 }; }
  });
  monitor.configure({ endpoint: "https://worker.example.test/v1/chat/diagnostics", getToken: async () => "token" });
  monitor.mark("app.start");
  assert.equal(await monitor.flush(), true);
  assert.equal(sent.client.browserMajor, 120);
});

test("diagnostics monitor accepts availability reconnect events", () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({ runtime, now: () => 1_800_000_000_000 });
  assert.equal(monitor.mark("firebase.availability.connect", { connected: true }), true);
});

test("diagnostics upload backs off after server rejection",async()=>{
 const delays=[];const runtime=fakeRuntime();runtime.navigator.onLine=false;runtime.setTimeout=(_callback,delay)=>{delays.push(delay);return delays.length};
 const monitor=createDiagnosticsMonitor({runtime,fetchImpl:async()=>({ok:false,status:503})});
 monitor.configure({endpoint:"https://worker.example.test/v1/chat/diagnostics",getToken:async()=>"token"});
 monitor.mark("app.start");
 runtime.navigator.onLine=true;
 await monitor.flush();
 assert.equal(monitor.pendingCount,1);
 assert.equal(monitor.syncStatus,"http_503");
 assert.equal(monitor.syncError,"HTTP 503");
 assert.ok(delays.includes(3000));
});

test("unhandled rejection diagnostics capture the actual source file and line",()=>{
 const runtime=fakeRuntime();
 const monitor=createDiagnosticsMonitor({runtime});
 const error=new TypeError("cannot read property");
 error.stack="TypeError: cannot read property\\n    at renderInbox (https://app.example.test/assets/index.html:123:45)";
 runtime.listeners.unhandledrejection({reason:error});
 const event=monitor.snapshot().find(item=>item.type==="js.unhandled_rejection");
 assert.ok(event);
 assert.equal(event.details.source,"index.html");
 assert.equal(event.details.line,123);
 assert.equal(event.details.column,45);
});

test("local diagnostics cleanup discards pending events without resetting sequence", () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({ runtime, now: () => 1_800_000_000_000 });
  monitor.mark("app.start");
  monitor.mark("console.error", { name: "TypeError" });
  assert.equal(monitor.pendingCount, 2);
  assert.equal(monitor.clearLocal(), 2);
  assert.equal(monitor.pendingCount, 0);
  assert.equal(monitor.snapshot().length, 0);
  assert.equal(monitor.syncStatus, "cleared_local");
  monitor.mark("app.visibility", { phase: "visible" });
  assert.equal(monitor.pendingCount, 1);
  assert.equal(monitor.snapshot()[0].seq, 3);
});

test("diagnostics network failures expose safe attempt metadata without credentials", async () => {
  const runtime = fakeRuntime();
  runtime.location = { origin: "https://localhost" };
  const monitor = createDiagnosticsMonitor({
    runtime,
    now: (() => { let value = 1_800_000_000_000; return () => value += 7; })(),
    fetchImpl: async () => { throw new TypeError("Failed to fetch"); }
  });
  monitor.configure({
    endpoint: "https://worker.example.test/v1/chat/diagnostics",
    getToken: async () => "secret-firebase-token"
  });
  monitor.mark("app.start");
  assert.equal(await monitor.flush(), false);
  assert.equal(monitor.syncStatus, "network_error");
  assert.deepEqual({
    pageOrigin: monitor.lastAttempt.pageOrigin,
    endpointOrigin: monitor.lastAttempt.endpointOrigin,
    endpointPath: monitor.lastAttempt.endpointPath,
    method: monitor.lastAttempt.method,
    stage: monitor.lastAttempt.stage,
    tokenAvailable: monitor.lastAttempt.tokenAvailable,
    httpStatus: monitor.lastAttempt.httpStatus,
    errorName: monitor.lastAttempt.errorName,
    errorMessage: monitor.lastAttempt.errorMessage
  }, {
    pageOrigin: "https://localhost",
    endpointOrigin: "https://worker.example.test",
    endpointPath: "/v1/chat/diagnostics",
    method: "POST",
    stage: "fetch",
    tokenAvailable: true,
    httpStatus: null,
    errorName: "TypeError",
    errorMessage: "Failed to fetch"
  });
  assert.doesNotMatch(JSON.stringify(monitor.lastAttempt), /secret-firebase-token/);
  assert.equal(monitor.pendingCount, 1);
});

test("diagnostics HTTP rejections capture the response status", async () => {
  const runtime = fakeRuntime();
  const monitor = createDiagnosticsMonitor({
    runtime,
    fetchImpl: async () => ({ ok: false, status: 403 })
  });
  monitor.configure({ endpoint: "https://worker.example.test/v1/chat/diagnostics", getToken: async () => "token" });
  monitor.mark("app.start");
  assert.equal(await monitor.flush(), false);
  assert.equal(monitor.lastAttempt.stage, "response");
  assert.equal(monitor.lastAttempt.httpStatus, 403);
  assert.equal(monitor.lastAttempt.errorName, "HttpError");
  assert.equal(monitor.syncStatus, "http_403");
});

test("diagnostics upload caps request batches by byte size and does not use keepalive", async () => {
  const runtime = fakeRuntime();
  const sent = [];
  const monitor = createDiagnosticsMonitor({
    runtime,
    now: (() => { let value = 1_800_000_000_000; return () => value++; })(),
    fetchImpl: async (_url, options) => {
      const bytes = new TextEncoder().encode(options.body).byteLength;
      sent.push({ bytes, keepalive: options.keepalive, body: JSON.parse(options.body) });
      return { ok: true, status: 202 };
    }
  });
  monitor.configure({
    endpoint: "https://worker.example.test/v1/chat/diagnostics",
    getToken: async () => "firebase-id-token"
  });
  const details = Object.fromEntries([
    "phase", "code", "name", "children", "carId", "status", "role", "summary",
    "source", "kind", "target", "tag", "view", "action", "service", "method",
    "errorType", "component", "event", "state", "result"
  ].map(key => [key, key === "summary" ? "s".repeat(120) : "x".repeat(64)]));
  for (let i = 0; i < 120; i++) monitor.mark("ui.click", details);

  while (monitor.pendingCount > 0) {
    assert.equal(await monitor.flush(), true);
  }

  assert.ok(sent.length > 1);
  assert.ok(sent.every(batch => batch.bytes <= 32 * 1024));
  assert.ok(sent.every(batch => batch.keepalive !== true));
  assert.ok(sent.every(batch => batch.body.events.length <= 120));
  assert.deepEqual(
    sent.flatMap(batch => batch.body.events.map(event => event.seq)),
    Array.from({ length: 120 }, (_, index) => index + 1)
  );
  assert.equal(monitor.pendingCount, 0);
  assert.equal(monitor.lastAttempt.requestBytes, sent.at(-1).bytes);
  assert.equal(monitor.lastAttempt.batchEventCount, sent.at(-1).body.events.length);
});

test("diagnostics preserve sanitized error code and message fields",()=>{
 const runtime=fakeRuntime();
 const monitor=createDiagnosticsMonitor({runtime,now:()=>1_800_000_000_000});
 monitor.mark("console.error",{errorType:"Error",errorCode:"firebase/database/permission-denied",errorMessage:"Permission denied URL EMAIL NUMBER"});
 const event=monitor.snapshot()[0];
 assert.equal(event.details.errorCode,"firebase/database/permission-denied");
 assert.equal(event.details.errorMessage,"Permission denied URL EMAIL NUMBER");
 assert.doesNotMatch(JSON.stringify(event),/secret|token|@/i);
});

test("diagnostics HTTP rejection retains the safe Worker validation reason",async()=>{
 const runtime=fakeRuntime();
 const monitor=createDiagnosticsMonitor({runtime,fetchImpl:async()=>({ok:false,status:400,json:async()=>({error:"Invalid diagnostic event"})})});
 monitor.configure({endpoint:"https://worker.example.test/v1/chat/diagnostics",getToken:async()=>"token"});
 monitor.mark("trip.push.registration",{result:"success",carId:"144"});
 assert.equal(await monitor.flush(),false);
 assert.equal(monitor.syncStatus,"http_400");
 assert.equal(monitor.lastAttempt.errorName,"HttpError");
 assert.equal(monitor.lastAttempt.errorMessage,"Invalid diagnostic event");
 assert.equal(monitor.syncError,"HTTP 400: Invalid diagnostic event");
 assert.equal(monitor.pendingCount,1);
});
test("diagnostics preserve Spanish accents in safe technical messages",()=>{
 const runtime=fakeRuntime();
 const monitor=createDiagnosticsMonitor({runtime,now:()=>1_800_000_000_000});
 monitor.mark("console.error",{errorType:"Error",errorCode:"GPS_FIX_TIMEOUT",errorMessage:"No se pudo obtener ubicación GPS"});
 assert.equal(monitor.snapshot()[0].details.errorMessage,"No se pudo obtener ubicación GPS");
});
test("diagnostics monitor records the location and map lifecycle event vocabulary",()=>{
 const runtime=fakeRuntime();
 const monitor=createDiagnosticsMonitor({runtime,now:()=>1_800_000_000_000});
 for(const type of ["gps.watch.lifecycle","gps.fix.received","firebase.driverLocation.write.error","firebase.driverLocations.snapshot","map.driver.marker.skipped","firebase.tripInbox.update.error"]) {
  assert.equal(monitor.mark(type,{carId:"144",code:"PERMISSION_DENIED",reason:"map_not_ready"}),true,type);
 }
 assert.equal(monitor.snapshot().length,6);
});
