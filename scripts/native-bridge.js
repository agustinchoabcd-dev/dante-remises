import { Capacitor, registerPlugin } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { SecureStorage } from "@capnative/capacitor-secure-storage";

const native = Capacitor.isNativePlatform();
const DantePhotoChooser = registerPlugin("DantePhotoChooser");
const DanteTripAlerts = registerPlugin("DanteTripAlerts");
// Android driver tracking is GNSS-only: never substitute network/cell approximate locations.
const DantePreciseLocation = registerPlugin("DantePreciseLocation");
const watches = new Map();
let nextWatchId = 1;

export async function chooseChatImage() {
  if (!native) return null;
  return DantePhotoChooser.pickImage();
}

export function isGeolocationAvailable() {
  return native || !!navigator.geolocation;
}

export function getCurrentPosition(success, error, options = {}) {
  if (!native) {
    navigator.geolocation.getCurrentPosition(success, error, options);
    return;
  }
  DantePreciseLocation.getCurrentPosition({ timeout: options.timeout ?? 60000 })
    .then(success)
    .catch(error);
}

export function watchPosition(success, error, options = {}) {
  if (!native) return navigator.geolocation.watchPosition(success, error, options);
  const localId = String(nextWatchId++);
  const entry = { locationListener: null, errorListener: null, cancelled: false };
  watches.set(localId, entry);
  void (async () => {
    try {
      entry.locationListener = await DantePreciseLocation.addListener("location", event => {
        if (!entry.cancelled && event?.watchId === localId && event.position) success(event.position);
      });
      entry.errorListener = await DantePreciseLocation.addListener("error", event => {
        if (entry.cancelled || event?.watchId !== localId) return;
        entry.cancelled = true;
        watches.delete(localId);
        entry.locationListener?.remove?.();
        entry.errorListener?.remove?.();
        error?.({ code: event.code || "GPS_PROVIDER_ERROR", message: event.message || "El proveedor GPS dejó de funcionar." });
      });
      if (entry.cancelled) return;
      await DantePreciseLocation.startWatch({ watchId: localId, intervalMs: options.interval ?? 2000 });
    } catch (nativeError) {
      if (entry.cancelled) return;
      entry.cancelled = true;
      watches.delete(localId);
      entry.locationListener?.remove?.();
      entry.errorListener?.remove?.();
      error?.({
        code: nativeError?.code || String(nativeError?.message || "").split(":")[0] || "GPS_PROVIDER_ERROR",
        message: nativeError?.message || "No se pudo iniciar el proveedor GPS del dispositivo."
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
  entry.locationListener?.remove?.();
  entry.errorListener?.remove?.();
  DantePreciseLocation.stopWatch({ watchId: key }).catch(() => {});
}

export async function getLocationDiagnostics() {
  if (!native) return { native: false, gpsProviderEnabled: null, hasGpsHardware: null };
  return DantePreciseLocation.getDiagnostics();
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
