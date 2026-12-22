import { Capacitor, registerPlugin } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { SecureStorage } from "@capnative/capacitor-secure-storage";

const native = Capacitor.isNativePlatform();
const DantePhotoChooser = registerPlugin("DantePhotoChooser");
const DanteTripAlerts = registerPlugin("DanteTripAlerts");
// Android driver tracking uses high-accuracy Capacitor location; the 25 m gate decides what may be published.
const DantePreciseLocation = registerPlugin("DantePreciseLocation");
const watches = new Map();
let nextWatchId = 1;
let watchCallbackCount = 0;
let watchStartCount = 0;
let watchStartErrorCount = 0;
let lastWatchCallbackAt = 0;
let lastWatchAccuracyMeters = -1;
let lastWatchProvider = "unknown";
let lastWatchError = "";

export async function chooseChatImage() {
  if (!native) return null;
  return DantePhotoChooser.pickImage();
}

export async function captureIdentityPhoto({ facing = "front" } = {}) {
  if (!native) return null;
  return DantePhotoChooser.captureIdentityPhoto({ facing });
}

export function isGeolocationAvailable() {
  return native || !!navigator.geolocation;
}

export function getCurrentPosition(success, error, options = {}) {
  if (!native) {
    navigator.geolocation.getCurrentPosition(success, error, options);
    return;
  }
  Geolocation.getCurrentPosition({
    enableHighAccuracy: options.enableHighAccuracy ?? true,
    timeout: options.timeout ?? 60000,
    maximumAge: options.maximumAge ?? 0,
    enableLocationFallback: options.enableLocationFallback ?? true
  }).then(position => {
    if (position) success?.(position.provider ? position : { ...position, provider: "capacitor-geolocation" });
  }).catch(error);
}

export function watchPosition(success, error, options = {}) {
  if (!native) return navigator.geolocation.watchPosition(success, error, options);
  const localId = String(nextWatchId++);
  const entry = { nativeId: null, cancelled: false };
  watches.set(localId, entry);
  void (async () => {
    try {
      try {
        await DantePreciseLocation.startTrackingService({ intervalMs: options.interval ?? 2000 });
      } catch (serviceError) {
        console.warn("No se pudo iniciar el servicio de ubicación en primer plano:", serviceError);
      }
      if (entry.cancelled) return;
      const nativeId = await Geolocation.watchPosition({
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        timeout: options.timeout ?? 20000,
        maximumAge: options.maximumAge ?? 0,
        interval: options.interval ?? 2000,
        minimumUpdateInterval: options.minimumUpdateInterval ?? 1500,
        enableLocationFallback: options.enableLocationFallback ?? true
      }, (position, watchError) => {
        if (entry.cancelled) return;
        if (watchError) {
          lastWatchError = String(watchError.message || watchError.code || "LOCATION_WATCH_ERROR");
          entry.cancelled = true;
          watches.delete(localId);
          if (entry.nativeId) Geolocation.clearWatch({ id: entry.nativeId }).catch(() => {});
          if (watches.size === 0) DantePreciseLocation.stopTrackingService().catch(() => {});
          error?.({ code: watchError.code || 2, message: watchError.message || "No se pudo obtener ubicación precisa." });
          return;
        }
        if (!position) return;
        watchCallbackCount++;
        lastWatchCallbackAt = Date.now();
        lastWatchAccuracyMeters = Number(position.coords?.accuracy) || -1;
        lastWatchProvider = position.provider || "fused";
        lastWatchError = "";
        success?.(position.provider ? position : { ...position, provider: "fused" });
      });
      entry.nativeId = nativeId;
      if (entry.cancelled) Geolocation.clearWatch({ id: nativeId }).catch(() => {});
      else watchStartCount++;
    } catch (nativeError) {
      if (entry.cancelled) return;
      watchStartErrorCount++;
      lastWatchError = String(nativeError?.message || nativeError?.code || "LOCATION_WATCH_START_FAILED");
      entry.cancelled = true;
      watches.delete(localId);
      if (watches.size === 0) DantePreciseLocation.stopTrackingService().catch(() => {});
      error?.({
        code: nativeError?.code || String(nativeError?.message || "").split(":")[0] || "LOCATION_WATCH_START_FAILED",
        message: nativeError?.message || "No se pudo iniciar el proveedor de ubicación."
      });
    }
  })();
  return localId;
}
export function clearWatch(id) {
  if (!native) {
    navigator.geolocation.clearWatch(id);
    return;
  }
  const key = String(id);
  const entry = watches.get(key);
  if (!entry) return;
  entry.cancelled = true;
  watches.delete(key);
  if (entry.nativeId) Geolocation.clearWatch({ id: entry.nativeId }).catch(() => {});
  if (watches.size === 0) DantePreciseLocation.stopTrackingService().catch(() => {});
}

export async function getLocationDiagnostics() {
  if (!native) return { native: false, gpsProviderEnabled: null, hasGpsHardware: null };
  const nativeDiagnostics = await DantePreciseLocation.getDiagnostics();
  return {
    ...nativeDiagnostics,
    activeWatchCount: watches.size,
    watchStartCount,
    watchStartErrorCount,
    watchCallbackCount,
    lastWatchCallbackAgeMs: lastWatchCallbackAt > 0 ? Math.max(0, Date.now() - lastWatchCallbackAt) : -1,
    lastWatchAccuracyMeters,
    lastWatchProvider,
    lastWatchError
  };
}

export async function requestLocationPermission() {
  if (!native) return !!navigator.geolocation;
  try {
    const current = await Geolocation.checkPermissions();
    if (current.location === "granted" || current.coarseLocation === "granted") return true;
    const requested = await Geolocation.requestPermissions({
      permissions: ["location", "coarseLocation"]
    });
    return requested.location === "granted" || requested.coarseLocation === "granted";
  } catch (error) {
    console.warn("Permiso de ubicación no concedido o servicio GPS desactivado:", error);
    return false;
  }
}

export async function requestPreciseLocationPermission() {
  if (!native) return !!navigator.geolocation;
  try {
    const current = await Geolocation.checkPermissions();
    if (current.location === "granted") return true;
    const requested = await Geolocation.requestPermissions({ permissions: ["location"] });
    return requested.location === "granted";
  } catch (error) {
    console.warn("Se requiere ubicación precisa para la navegación del chofer:", error);
    return false;
  }
}

export async function requestTripNotificationPermission() {
  if (!native) return { granted: false };
  try {
    const current = await LocalNotifications.checkPermissions();
    if (current.display === "granted") return { granted: true };
    const requested = await LocalNotifications.requestPermissions();
    return { granted: requested.display === "granted" };
  } catch (error) {
    console.warn("Permiso de notificaciones de viajes no concedido:", error);
    return { granted: false };
  }
}

export function isNativePlatform() {
  return native;
}

export async function getTripAlertToken() {
  if (!native) return null;
  const result = await DanteTripAlerts.getToken();
  return typeof result?.token === "string" ? result.token : null;
}

export async function canPostTripNotifications() {
  if (!native) return { granted: false };
  return DanteTripAlerts.canPostNotifications();
}

export async function openTripNotificationSettings() {
  if (!native) return { opened: false, granted: false };
  return DanteTripAlerts.openNotificationSettings();
}

export async function canDrawTripOverlay() {
  if (!native) return false;
  const result = await DanteTripAlerts.canDrawOverlays();
  return result?.granted === true;
}

export async function requestTripOverlayPermission() {
  if (!native) return { opened: false, granted: false };
  return DanteTripAlerts.requestOverlayPermission();
}

export async function getPendingTripAction() {
  if (!native) return null;
  const result = await DanteTripAlerts.getPendingTripAction();
  return result?.tripId ? result : null;
}

export async function clearPendingTripAction() {
  if (!native) return;
  await DanteTripAlerts.clearPendingTripAction();
}

export async function stopTripAlert() {
  if (!native) return;
  await DanteTripAlerts.stopAlert();
}

export async function openExternalBrowser(url) {
  if (!native) {
    window.location.assign(url);
    return { opened: true, external: false };
  }
  return Browser.open({ url });
}

export async function closeExternalBrowser() {
  if (!native) return;
  return Browser.close();
}

export async function addAppUrlOpenListener(callback) {
  if (!native) return null;
  return App.addListener("appUrlOpen", callback);
}

export async function getDropboxRefreshToken(key) {
  if (!native) return { value: null };
  return SecureStorage.get({ key });
}

export async function setDropboxRefreshToken(key, value) {
  if (!native) throw new Error("El almacenamiento seguro de Dropbox sólo está disponible en la app Android.");
  return SecureStorage.set({ key, value });
}

export async function removeDropboxRefreshToken(key) {
  if (!native) return;
  return SecureStorage.remove({ key });
}
