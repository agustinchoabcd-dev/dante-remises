(() => {
  'use strict';
  const API_KEY = window.DANTE_GEOAPIFY_KEY || '';
  const BASE_URL = 'https://api.geoapify.com/v1/geocode/';
  const LOCAL_CONTEXT = 'Santa Rosa de Calamuchita, Córdoba, Argentina';
  const CACHE_LIMIT = 100;
  const autocompleteCache = new Map();
  const reverseCache = new Map();
  const inFlight = new Map();
  let cacheHits = 0;
  function cacheGet(cache, key) {
    const item = cache.get(key);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) { cache.delete(key); return null; }
    cache.delete(key); cache.set(key, item); cacheHits++;
    window.__DANTE_PERF__?.mark?.('geocoding.cache.hit');
    return item.value;
  }
  function cacheSet(cache, key, value, ttlMs) {
    cache.set(key, {value, expiresAt: Date.now() + ttlMs});
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return value;
  }
  async function cachedRequest(cache, key, ttlMs, requestFn) {
    const cached = cacheGet(cache, key);
    if (cached !== null) return cached;
    if (inFlight.has(key)) return inFlight.get(key);
    const promise = requestFn().then(value => cacheSet(cache, key, value, ttlMs)).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  }
  function requireKey() { if (!API_KEY) throw new Error('GEOAPIFY_API_KEY_NOT_CONFIGURED'); }
  async function request(url) {
    const started = performance.now();
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Geoapify ' + response.status);
      const data = await response.json();
      window.__DANTE_PERF__?.record?.('geocoding.request', started, performance.now(), {ok:1});
      return data;
    } catch (error) {
      window.__DANTE_PERF__?.record?.('geocoding.request', started, performance.now(), {ok:0});
      throw error;
    }
  }
  function normalizeFeature(feature) {
    const properties = feature?.properties || {};
    const lat = Number(properties.lat ?? feature?.geometry?.coordinates?.[1]);
    const lon = Number(properties.lon ?? feature?.geometry?.coordinates?.[0]);
    const label = String(properties.formatted || properties.address_line1 || properties.name || '').trim();
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !label) return null;
    return {lat, lon, label, placeName:String(properties.name || "").trim(), street:String(properties.street || "").trim(), houseNumber:String(properties.housenumber || "").trim(), street2:String(properties.street2 || "").trim(), addressLine1:String(properties.address_line1 || "").trim()};
  }
  async function autocomplete(query) {
    requireKey();
    const normalized = String(query || '').trim().replace(/\\s+/g, ' ').toLocaleLowerCase('es-AR');
    if (!normalized) return [];
    const cacheKey = 'autocomplete:' + normalized;
    return cachedRequest(autocompleteCache, cacheKey, 60_000, async () => {
    const url = new URL('autocomplete', BASE_URL);
    url.searchParams.set('text', query.trim() + ', ' + LOCAL_CONTEXT);
    url.searchParams.set('filter', 'countrycode:ar');
    url.searchParams.set('bias', 'proximity:-64.536,-32.071');
    url.searchParams.set('lang', 'es'); url.searchParams.set('limit', '6'); url.searchParams.set('apiKey', API_KEY);
    const data = await request(url);
    return (data.features || []).map(normalizeFeature).filter(Boolean);
    });
  }
  async function reverseDetails(point) {
    requireKey();
    const lat = Number(point?.lat), lon = Number(point?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('INVALID_COORDINATES');
    const cacheKey = 'reverse:' + lat.toFixed(5) + ':' + lon.toFixed(5);
    return cachedRequest(reverseCache, cacheKey, 15 * 60_000, async () => {
    const url = new URL('reverse', BASE_URL);
    url.searchParams.set('lat', String(lat)); url.searchParams.set('lon', String(lon));
    url.searchParams.set('lang', 'es'); url.searchParams.set('apiKey', API_KEY);
    const data = await request(url);
    return normalizeFeature((data.features || [])[0]);
    });
  }
  async function reverse(point) {
    return (await reverseDetails(point))?.label || null;
  }
  window.DanteGeocoding = Object.freeze({
    autocomplete, reverse, reverseDetails,
    get configured(){return !!API_KEY;},
    get cacheStats(){return {autocompleteEntries:autocompleteCache.size,reverseEntries:reverseCache.size,inFlight:inFlight.size,hits:cacheHits};}
  });
})();
