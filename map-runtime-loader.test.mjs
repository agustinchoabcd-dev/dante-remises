import test from "node:test";
import assert from "node:assert/strict";
import { createMapRuntimeLoader, mapRuntimeResources } from "./map-runtime-loader.mjs";

function fakeBrowser({ failAt = null, mapboxToken = "", forceLeaflet = false } = {}) {
  const appended = [];
  const window = { DANTE_MAPBOX_TOKEN: mapboxToken, DANTE_FORCE_LEAFLET: forceLeaflet };
  const document = {
    head: {
      appendChild(element) {
        appended.push(element.href || element.src);
        if ((element.src || element.href) === failAt) {
          element.onerror?.();
          return;
        }
        if (element.src === "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js") window.L = {};
        if (element.src === "https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js") window.mapboxgl = {};
        if (element.src === "js/dante-geocoding.js") window.DanteGeocoding = {};
        if (element.src === "js/dante-map.js") window.DanteMap = {};
        element.onload?.();
      }
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), dataset: {} };
    }
  };
  return { document, window, appended };
}

test("map resources are not loaded until the returned loader is called", () => {
  const browser = fakeBrowser();
  createMapRuntimeLoader(browser);
  assert.deepEqual(browser.appended, []);
});

test("map styles and scripts load once, in dependency order", async () => {
  const browser = fakeBrowser();
  const ensureMapRuntime = createMapRuntimeLoader(browser);

  const [first, second] = await Promise.all([ensureMapRuntime(), ensureMapRuntime()]);

  assert.equal(first, browser.window.DanteMap);
  assert.equal(second, browser.window.DanteMap);
  assert.deepEqual(browser.appended.slice(0, 2), ["js/mapbox-config.js","js/geocoding-config.js"]);
  assert.deepEqual(browser.appended.slice(2), [
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
    "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
    "js/dante-geocoding.js","js/dante-map.js"
  ]);
  assert.equal(browser.appended.some(url => url.includes("mapbox-gl")), false);
});

test("failed map loading rejects and permits a later retry", async () => {
  const browser = fakeBrowser({ failAt: "js/dante-map.js" });
  const ensureMapRuntime = createMapRuntimeLoader(browser);

  await assert.rejects(ensureMapRuntime(), /No se pudieron cargar los componentes del mapa/);
  const firstAttemptCount = browser.appended.length;
  browser.document.head.appendChild = element => {
    browser.appended.push(element.href || element.src);
    if (element.src === "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js") browser.window.L = {};
    if (element.src === "https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js") browser.window.mapboxgl = {};
    if (element.src === "js/dante-geocoding.js") browser.window.DanteGeocoding = {};
    if (element.src === "js/dante-map.js") browser.window.DanteMap = {};
    element.onload?.();
  };

  const map = await ensureMapRuntime();
  assert.equal(map, browser.window.DanteMap);
  assert.deepEqual(browser.appended.slice(firstAttemptCount), ["js/dante-map.js"]);
});

test("Mapbox CDN failure falls back to the Leaflet engine", async () => {
  const browser = fakeBrowser({ failAt: "https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js", mapboxToken:"pk.test-token" });
  const ensureMapRuntime = createMapRuntimeLoader(browser);

  const map = await ensureMapRuntime();

  assert.equal(map, browser.window.DanteMap);
  assert.ok(browser.window.L);
  assert.equal(browser.window.mapboxgl, undefined);
});

test("Mapbox success avoids downloading the unused Leaflet fallback", async () => {
  const browser = fakeBrowser({mapboxToken:"pk.test-token"});
  const ensureMapRuntime = createMapRuntimeLoader(browser);
  await ensureMapRuntime();
  assert.ok(browser.window.mapboxgl);
  assert.equal(browser.window.L, undefined);
  assert.equal(browser.appended.some(url => url.includes("leaflet")), false);
});

test("loading fails only when neither rendering engine is available", async () => {
  const browser = fakeBrowser();
  const originalAppend = browser.document.head.appendChild;
  browser.document.head.appendChild = element => {
    if (element.src === "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" ||
        element.src === "https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js") {
      element.onerror?.();
      return;
    }
    originalAppend(element);
  };

  await assert.rejects(createMapRuntimeLoader(browser)(), /No se pudo cargar ningún motor cartográfico/);
});

test("Mapbox failure loads only the Leaflet fallback engine",async()=>{
 const browser=fakeBrowser({failAt:"https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js",mapboxToken:"pk.test-token"});
 const ensureMapRuntime=createMapRuntimeLoader(browser);
 await ensureMapRuntime();
 assert.equal(browser.appended.some(url=>url==="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"),true);
 assert.equal(browser.appended.some(url=>url==="https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js"),true);
 assert.ok(browser.window.L);
 assert.equal(browser.window.mapboxgl,undefined);
});

test("Mapbox is not downloaded when no public token is configured",async()=>{
 const browser=fakeBrowser();
 await createMapRuntimeLoader(browser)();
 assert.equal(browser.appended.some(url=>url.includes("mapbox-gl")),false);
 assert.ok(browser.window.L);
});

test("Android can force the stable Leaflet renderer without disabling Mapbox Directions token",async()=>{
 const browser=fakeBrowser({mapboxToken:"pk.test-token",forceLeaflet:true});
 await createMapRuntimeLoader(browser)();
 assert.equal(browser.appended.some(url=>url.includes("mapbox-gl")),false);
 assert.ok(browser.window.L);
});
