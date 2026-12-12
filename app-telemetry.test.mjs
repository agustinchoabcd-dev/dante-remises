import test from "node:test";
import assert from "node:assert/strict";
import { installAppTelemetry } from "./app-telemetry.mjs";

function fakeRuntime() {
  const listeners = {};
  const documentListeners = {};
  const consoleCalls = [];
  const runtime = {
    listeners, documentListeners, consoleCalls,
    location: { href: "https://localhost/" },
    navigator: { onLine: true },
    addEventListener(type, callback) { listeners[type] = callback; },
    removeEventListener(type) { delete listeners[type]; },
    document: {
      addEventListener(type, callback) { documentListeners[type] = callback; },
      removeEventListener(type) { delete documentListeners[type]; }
    },
    fetch: async () => ({ ok: true, status: 200 }),
    console: {
      error(...args) { consoleCalls.push(["error", ...args]); },
      warn(...args) { consoleCalls.push(["warn", ...args]); }
    }
  };
  return runtime;
}

test("captures UI events without recording input values or visible text", () => {
  const runtime = fakeRuntime();
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  runtime.documentListeners.click({ target: { closest: () => ({ id: "loginButton", tagName: "BUTTON", dataset: {} }) } });
  runtime.documentListeners.change({ target: { closest: () => ({ id: "passengerPhone", tagName: "INPUT", value: "private-phone", dataset: {} }) } });
  assert.deepEqual(events.map(x => x.type), ["ui.click", "ui.change"]);
  assert.equal(JSON.stringify(events).includes("private-phone"), false);
  stop();
});

test("captures fetch service, method, status and duration without URL or body", async () => {
  const runtime = fakeRuntime();
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  await runtime.fetch("https://example.firebaseio.com/profiles/private-uid.json?auth=secret-token", { method: "GET" });
  assert.deepEqual(events.map(x => x.type), ["network.fetch.start", "network.fetch.end"]);
  assert.equal(events[0].details.service, "firebase.rtdb");
  assert.equal(events[1].details.statusCode, 200);
  assert.equal(JSON.stringify(events).includes("private-uid"), false);
  assert.equal(JSON.stringify(events).includes("secret-token"), false);
  stop();
});

test("captures provider and redacted message for failed B2 media requests", async () => {
  const runtime = fakeRuntime();
  runtime.fetch = async () => { throw new TypeError("Failed to fetch https://s3.us-east-005.backblazeb2.com/private/photo?X-Amz-Signature=secret-signature"); };
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  await assert.rejects(runtime.fetch("https://s3.us-east-005.backblazeb2.com/private/photo?X-Amz-Signature=secret-signature"), /Failed to fetch/);
  const event = events.at(-1);
  assert.equal(event.type, "network.fetch.error");
  assert.equal(event.details.service, "backblaze.b2");
  assert.equal(event.details.errorType, "TypeError");
  assert.match(event.details.errorMessage, /Failed to fetch URL/);
  assert.doesNotMatch(JSON.stringify(events), /secret-signature|private\/photo/);
  stop();
});

test("classifies Mapbox and Geoapify requests without recording their URLs", async () => {
  const runtime = fakeRuntime();
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  await runtime.fetch("https://api.mapbox.com/styles/v1/mapbox/streets-v12?access_token=secret");
  await runtime.fetch("https://api.geoapify.com/v1/geocode/reverse?apiKey=secret");
  assert.deepEqual(events.filter(event => event.type === "network.fetch.start").map(event => event.details.service), ["mapbox", "geoapify"]);
  assert.doesNotMatch(JSON.stringify(events), /access_token|apiKey|secret/);
  stop();
});

test("captures console errors without serializing their messages", () => {
  const runtime = fakeRuntime();
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  runtime.console.error(new Error("private passenger details"));
  assert.equal(events[0].type, "console.error");
  assert.equal(events[0].details.errorType, "Error");
  assert.equal(JSON.stringify(events).includes("private passenger"), false);
  stop();
});


test("does not instrument its own diagnostics upload endpoint", async () => {
  const runtime = fakeRuntime();
  let fetches = 0;
  runtime.fetch = async () => { fetches++; return { ok: true, status: 202 }; };
  const events = [];
  const stop = installAppTelemetry({ runtime, monitor: { mark: (type, details) => events.push({ type, details }) } });
  await runtime.fetch("https://worker.example.test/v1/chat/diagnostics", { method: "POST" });
  assert.equal(fetches, 1);
  assert.equal(events.length, 0);
  stop();
});

test("captures useful redacted console error context without leaking private values",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 const error=new Error("Permission denied for https://firebase.example.test/private?auth=secret-token user@example.com 555-123-4567");
 error.code="PERMISSION_DENIED";
 error.stack="Error: Permission denied\\n    at updateStatus (/assets/driver.mjs:55:8)";
 runtime.console.error(error);
 const event=events[0];
 assert.equal(event.type,"console.error");
 assert.equal(event.details.errorType,"Error");
 assert.equal(event.details.errorCode,"PERMISSION_DENIED");
 assert.equal(event.details.source,"driver.mjs");
 assert.equal(event.details.line,55);
 assert.equal(event.details.column,8);
 assert.match(event.details.errorMessage,/URL/);
 assert.match(event.details.errorMessage,/EMAIL/);
 assert.match(event.details.errorMessage,/NUMBER/);
 assert.doesNotMatch(JSON.stringify(event),/secret-token|example\.com|555-123/);
 stop();
});

test("captures safe Mapbox diagnostic text from console arguments",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.console.error("Mapbox tile request failed",new Error("Request failed for https://api.mapbox.com/tiles?access_token=secret-token"));
 const event=events[0];
 assert.equal(event.type,"console.error");
 assert.match(event.details.errorMessage,/Mapbox tile request failed/);
 assert.match(event.details.errorMessage,/URL/);
 assert.doesNotMatch(JSON.stringify(event),/secret-token/);
 stop();
});
test("captures structured Mapbox runtime errors with redacted details",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.listeners["dante-map-error"]?.({detail:{errorName:"Error",errorMessage:"Failed to load map style",statusCode:403,sourceId:"composite",eventType:"error"}});
 assert.equal(events[0].type,"map.error");
 assert.equal(events[0].details.component,"mapbox");
 assert.equal(events[0].details.statusCode,403);
 assert.equal(events[0].details.sourceId,"composite");
 assert.match(events[0].details.errorMessage,/Failed to load map style/);
 stop();
});

test("retains a safe fallback and original source location for message-less Mapbox errors",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.listeners["dante-map-error"]?.({detail:{
   errorName:"Error",errorMessage:"",eventType:"error",
   source:"mapbox-gl.js",line:213,column:7
 }});
 const event=events[0];
 assert.equal(event.type,"map.error");
 assert.match(event.details.errorMessage,/Mapbox emitted an error without a message/);
 assert.equal(event.details.source,"mapbox-gl.js");
 assert.equal(event.details.line,213);
 assert.equal(event.details.column,7);
 stop();
});

test("captures useful redacted context from string-only console errors",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.console.error("GPS_PROVIDER_DISABLED: location failed for user@example.com https://example.test/private?token=secret");
 const event=events[0];
 assert.equal(event.type,"console.error");
 assert.equal(event.details.errorType,"LoggedError");
 assert.match(event.details.errorMessage,/GPS_PROVIDER_DISABLED/);
 assert.match(event.details.errorMessage,/EMAIL/);
 assert.match(event.details.errorMessage,/URL/);
 assert.doesNotMatch(JSON.stringify(event),/user@example.com|secret|example\.test/);
 stop();
});

test("captures redacted code and message from plain-object console errors",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.console.error("No se pudo compartir la ubicación del chófer",{code:"GPS_PROVIDER_DISABLED",message:"GPS_PROVIDER_DISABLED for user@example.com https://example.test/private?token=secret",carId:"144"});
 const event=events[0];
 assert.equal(event.type,"console.error");
 assert.equal(event.details.errorType,"LoggedError");
 assert.equal(event.details.errorCode,"GPS_PROVIDER_DISABLED");
 assert.match(event.details.errorMessage,/GPS_PROVIDER_DISABLED/);
 assert.doesNotMatch(JSON.stringify(event),/user@example.com|secret|example\.test|144/);
 stop();
});

test("preserves Spanish diagnostic text while redacting private data",()=>{
 const runtime=fakeRuntime();const events=[];
 const stop=installAppTelemetry({runtime,monitor:{mark:(type,details)=>events.push({type,details})}});
 runtime.console.error("GPS_FIX_TIMEOUT: el proveedor GNSS no obtuvo una posición. Probá al aire libre con vista despejada del cielo. user@example.com https://example.test/private?token=secret");
 const event=events[0];
 assert.equal(event.type,"console.error");
 assert.match(event.details.errorMessage,/posición/);
 assert.match(event.details.errorMessage,/Probá/);
 assert.match(event.details.errorMessage,/EMAIL/);
 assert.match(event.details.errorMessage,/URL/);
 assert.doesNotMatch(JSON.stringify(event),/user@example.com|secret|example\.test/);
 stop();
});
