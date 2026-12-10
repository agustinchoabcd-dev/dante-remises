package __PACKAGE__;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.core.content.ContextCompat;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "DantePreciseLocation")
public class DantePreciseLocationPlugin extends Plugin {
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Map<String, Boolean> activeWatches = new ConcurrentHashMap<>();
    private static volatile DantePreciseLocationPlugin activePlugin;
    private static volatile int lastSatellitesInView = -1;
    private static volatile int lastSatellitesUsed = -1;
    private static volatile double lastMeanCn0DbHz = 0d;
    private static volatile long lastGnssStatusAt = 0L;

    private LocationManager locationManager() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    private boolean hasFinePermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static JSObject position(Location location) {
        JSObject coords = new JSObject();
        coords.put("latitude", location.getLatitude());
        coords.put("longitude", location.getLongitude());
        if (location.hasAccuracy()) coords.put("accuracy", (double) location.getAccuracy());
        if (location.hasAltitude()) coords.put("altitude", location.getAltitude());
        if (location.hasVerticalAccuracy()) coords.put("altitudeAccuracy", (double) location.getVerticalAccuracyMeters());
        if (location.hasSpeed()) coords.put("speed", (double) location.getSpeed());
        if (location.hasBearing()) coords.put("heading", (double) location.getBearing());
        JSObject result = new JSObject();
        result.put("coords", coords);
        result.put("timestamp", location.getTime());
        result.put("elapsedRealtimeNanos", location.getElapsedRealtimeNanos());
        result.put("provider", location.getProvider() == null ? "unknown" : location.getProvider());
        result.put("mock", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? location.isMock() : location.isFromMockProvider());
        result.put("satellitesInView", lastSatellitesInView);
        result.put("satellitesUsedInFix", lastSatellitesUsed);
        if (lastMeanCn0DbHz > 0d) result.put("meanCn0DbHz", lastMeanCn0DbHz);
        return result;
    }

    static void updateGnssStatus(GnssStatus status) {
        if (status == null) return;
        int inView = status.getSatelliteCount();
        int used = 0;
        double cn0Total = 0d;
        int cn0Count = 0;
        for (int i = 0; i < inView; i++) {
            if (status.usedInFix(i)) used++;
            float cn0 = status.getCn0DbHz(i);
            if (cn0 > 0f) { cn0Total += cn0; cn0Count++; }
        }
        lastSatellitesInView = inView;
        lastSatellitesUsed = used;
        lastMeanCn0DbHz = cn0Count > 0 ? cn0Total / cn0Count : 0d;
        lastGnssStatusAt = System.currentTimeMillis();
    }

    static void onServiceLocation(Location location) {
        DantePreciseLocationPlugin plugin = activePlugin;
        if (plugin == null || location == null) return;
        for (String watchId : plugin.activeWatches.keySet()) {
            JSObject event = new JSObject();
            event.put("watchId", watchId);
            event.put("position", position(location));
            plugin.notifyListeners("location", event);
        }
    }

    static void onServiceError(String code, String message) {
        DantePreciseLocationPlugin plugin = activePlugin;
        if (plugin == null) return;
        for (String watchId : plugin.activeWatches.keySet()) {
            JSObject event = new JSObject();
            event.put("watchId", watchId);
            event.put("code", code);
            event.put("message", message == null ? code : message);
            plugin.notifyListeners("error", event);
        }
        plugin.activeWatches.clear();
        activePlugin = null;
    }

    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        LocationManager manager = locationManager();
        JSObject result = new JSObject();
        result.put("native", true);
        result.put("hasGpsHardware", getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS));
        result.put("finePermission", hasFinePermission());
        result.put("coarsePermission", ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED);
        boolean gpsEnabled = false;
        boolean networkEnabled = false;
        try {
            gpsEnabled = manager != null && manager.isProviderEnabled(LocationManager.GPS_PROVIDER);
            networkEnabled = manager != null && manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {}
        result.put("gpsProviderEnabled", gpsEnabled);
        result.put("networkProviderEnabled", networkEnabled);
        result.put("trackingServiceActive", DanteLocationForegroundService.isRunning());
        result.put("satellitesInView", lastSatellitesInView);
        result.put("satellitesUsedInFix", lastSatellitesUsed);
        result.put("meanCn0DbHz", lastMeanCn0DbHz);
        result.put("gnssStatusAgeMs", lastGnssStatusAt > 0 ? Math.max(0L, System.currentTimeMillis() - lastGnssStatusAt) : -1L);
        Location last = DanteLocationForegroundService.getLastLocation();
        if (last != null) {
            result.put("lastFixProvider", last.getProvider() == null ? "unknown" : last.getProvider());
            result.put("lastFixAccuracyMeters", last.hasAccuracy() ? (double) last.getAccuracy() : -1d);
            result.put("lastFixAgeMs", Math.max(0L, System.currentTimeMillis() - last.getTime()));
        } else if (manager != null && hasFinePermission()) {
            try {
                Location lastGps = manager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (lastGps != null) {
                    result.put("lastFixProvider", lastGps.getProvider() == null ? "unknown" : lastGps.getProvider());
                    result.put("lastFixAccuracyMeters", lastGps.hasAccuracy() ? (double) lastGps.getAccuracy() : -1d);
                    result.put("lastFixAgeMs", Math.max(0L, System.currentTimeMillis() - lastGps.getTime()));
                }
            } catch (Exception ignored) {}
        }
        call.resolve(result);
    }

    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        LocationManager manager = locationManager();
        String problem = providerError(manager);
        if (problem != null) {
            call.reject(problem + ": se requiere una fijación GNSS del proveedor GPS del dispositivo.");
            return;
        }
        Integer requestedTimeout = call.getInt("timeout");
        int timeoutMs = Math.max(5000, Math.min(90000, requestedTimeout == null ? 60000 : requestedTimeout));
        new SingleFixRequest(call, manager, timeoutMs).start();
    }

    private String providerError(LocationManager manager) {
        if (!hasFinePermission()) return "PRECISE_LOCATION_PERMISSION_REQUIRED";
        if (manager == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS)) return "GPS_HARDWARE_UNAVAILABLE";
        try {
            if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) return "GPS_PROVIDER_DISABLED";
        } catch (Exception ignored) {
            return "GPS_PROVIDER_UNAVAILABLE";
        }
        return null;
    }

    private final class SingleFixRequest {
        private final PluginCall call;
        private final LocationManager manager;
        private final int timeoutMs;
        private final AtomicBoolean finished = new AtomicBoolean(false);
        private Location best;
        private final GnssStatus.Callback gnssCallback = new GnssStatus.Callback() {
            @Override public void onSatelliteStatusChanged(GnssStatus status) { updateGnssStatus(status); }
        };
        private final LocationListener listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location == null || finished.get() || !LocationManager.GPS_PROVIDER.equals(location.getProvider())) return;
                if (best == null || !best.hasAccuracy() || (location.hasAccuracy() && location.getAccuracy() < best.getAccuracy())) best = location;
                if (location.hasAccuracy() && location.getAccuracy() <= 25f) finish();
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) { finishWithError("GPS_PROVIDER_DISABLED"); }
        };
        private final Runnable timeout = this::finish;

        SingleFixRequest(PluginCall call, LocationManager manager, int timeoutMs) {
            this.call = call;
            this.manager = manager;
            this.timeoutMs = timeoutMs;
        }

        void start() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) manager.registerGnssStatusCallback(gnssCallback, mainHandler);
                manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, listener, Looper.getMainLooper());
                mainHandler.postDelayed(timeout, timeoutMs);
            } catch (SecurityException error) {
                finishWithError("PRECISE_LOCATION_PERMISSION_REQUIRED");
            } catch (Exception error) {
                finishWithError("GPS_PROVIDER_UNAVAILABLE: " + String.valueOf(error.getMessage()));
            }
        }

        private void cleanup() {
            mainHandler.removeCallbacks(timeout);
            try { manager.removeUpdates(listener); } catch (Exception ignored) {}
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try { manager.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
            }
        }

        private void finish() {
            if (!finished.compareAndSet(false, true)) return;
            cleanup();
            if (best != null) call.resolve(position(best));
            else call.reject("GPS_FIX_TIMEOUT: el proveedor GNSS no obtuvo una posición. Revisá la señal satelital y probá al aire libre con vista despejada del cielo.");
        }

        private void finishWithError(String message) {
            if (!finished.compareAndSet(false, true)) return;
            cleanup();
            call.reject(message);
        }
    }

    @PluginMethod
    public void startWatch(PluginCall call) {
        final String watchId = call.getString("watchId");
        if (watchId == null || watchId.isEmpty()) {
            call.reject("GPS_WATCH_ID_REQUIRED");
            return;
        }
        LocationManager manager = locationManager();
        String problem = providerError(manager);
        if (problem != null) {
            call.reject(problem + ": no se puede iniciar el seguimiento GNSS.");
            return;
        }
        Integer requestedInterval = call.getInt("intervalMs");
        long intervalMs = Math.max(1000L, Math.min(10000L, requestedInterval == null ? 2000L : requestedInterval.longValue()));
        activePlugin = this;
        activeWatches.put(watchId, Boolean.TRUE);
        try {
            DanteLocationForegroundService.start(getContext(), intervalMs);
            call.resolve();
        } catch (Exception error) {
            activeWatches.remove(watchId);
            if (activeWatches.isEmpty()) activePlugin = null;
            call.reject("GPS_FOREGROUND_SERVICE_START_FAILED: " + String.valueOf(error.getMessage()));
        }
    }

    @PluginMethod
    public void stopWatch(PluginCall call) {
        String watchId = call.getString("watchId");
        if (watchId != null) stopWatchInternal(watchId);
        call.resolve();
    }

    private void stopWatchInternal(String watchId) {
        activeWatches.remove(watchId);
        if (activeWatches.isEmpty()) {
            activePlugin = null;
            DanteLocationForegroundService.stop(getContext());
        }
    }
}
