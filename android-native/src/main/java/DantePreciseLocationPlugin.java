package __PACKAGE__;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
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
    private final Map<String, LocationListener> activeWatches = new ConcurrentHashMap<>();

    private LocationManager locationManager() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    private boolean hasFinePermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject position(Location location) {
        JSObject coords = new JSObject();
        coords.put("latitude", location.getLatitude());
        coords.put("longitude", location.getLongitude());
        coords.put("accuracy", (double) location.getAccuracy());
        if (location.hasAltitude()) coords.put("altitude", location.getAltitude());
        if (location.hasVerticalAccuracy()) coords.put("altitudeAccuracy", (double) location.getVerticalAccuracyMeters());
        if (location.hasSpeed()) coords.put("speed", (double) location.getSpeed());
        if (location.hasBearing()) coords.put("heading", (double) location.getBearing());
        JSObject result = new JSObject();
        result.put("coords", coords);
        result.put("timestamp", location.getTime());
        result.put("provider", LocationManager.GPS_PROVIDER);
        return result;
    }

    private String providerError(LocationManager manager) {
        if (!hasFinePermission()) return "PRECISE_LOCATION_PERMISSION_REQUIRED";
        if (manager == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS)) {
            return "GPS_HARDWARE_UNAVAILABLE";
        }
        try {
            if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) return "GPS_PROVIDER_DISABLED";
        } catch (Exception ignored) {
            return "GPS_PROVIDER_UNAVAILABLE";
        }
        return null;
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
        if (manager != null && hasFinePermission()) {
            try {
                Location lastGps = manager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (lastGps != null) {
                    result.put("lastKnownGpsAccuracyMeters", (double) lastGps.getAccuracy());
                    result.put("lastKnownGpsAgeMs", Math.max(0L, System.currentTimeMillis() - lastGps.getTime()));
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
        SingleFixRequest request = new SingleFixRequest(call, manager, timeoutMs);
        request.start();
    }

    private final class SingleFixRequest {
        private final PluginCall call;
        private final LocationManager manager;
        private final int timeoutMs;
        private final AtomicBoolean finished = new AtomicBoolean(false);
        private Location best;
        private final LocationListener listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location == null || finished.get()) return;
                if (best == null || !best.hasAccuracy() || (location.hasAccuracy() && location.getAccuracy() < best.getAccuracy())) best = location;
                if (location.hasAccuracy() && location.getAccuracy() <= 25f) finish();
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {}
        };
        private final Runnable timeout = this::finish;

        SingleFixRequest(PluginCall call, LocationManager manager, int timeoutMs) {
            this.call = call;
            this.manager = manager;
            this.timeoutMs = timeoutMs;
        }

        void start() {
            try {
                manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, listener, Looper.getMainLooper());
                mainHandler.postDelayed(timeout, timeoutMs);
            } catch (SecurityException error) {
                finishWithError("PRECISE_LOCATION_PERMISSION_REQUIRED");
            } catch (Exception error) {
                finishWithError("GPS_PROVIDER_UNAVAILABLE: " + String.valueOf(error.getMessage()));
            }
        }

        private void finish() {
            if (!finished.compareAndSet(false, true)) return;
            mainHandler.removeCallbacks(timeout);
            try { manager.removeUpdates(listener); } catch (Exception ignored) {}
            if (best != null) call.resolve(position(best));
            else call.reject("GPS_FIX_TIMEOUT: el proveedor GNSS no obtuvo una posición. Probá al aire libre con vista despejada del cielo.");
        }

        private void finishWithError(String message) {
            if (!finished.compareAndSet(false, true)) return;
            mainHandler.removeCallbacks(timeout);
            try { manager.removeUpdates(listener); } catch (Exception ignored) {}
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
        stopWatchInternal(watchId);
        Integer requestedInterval = call.getInt("intervalMs");
        long intervalMs = Math.max(1000L, Math.min(10000L, requestedInterval == null ? 2000L : requestedInterval.longValue()));
        LocationListener listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location == null || !activeWatches.containsKey(watchId)) return;
                JSObject event = new JSObject();
                event.put("watchId", watchId);
                event.put("position", position(location));
                notifyListeners("location", event);
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {
                JSObject event = new JSObject();
                event.put("watchId", watchId);
                event.put("code", "GPS_PROVIDER_DISABLED");
                event.put("message", "El proveedor GPS del dispositivo fue desactivado.");
                notifyListeners("error", event);
                stopWatchInternal(watchId);
            }
        };
        try {
            activeWatches.put(watchId, listener);
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 0f, listener, Looper.getMainLooper());
            call.resolve();
        } catch (SecurityException error) {
            activeWatches.remove(watchId);
            call.reject("PRECISE_LOCATION_PERMISSION_REQUIRED");
        } catch (Exception error) {
            activeWatches.remove(watchId);
            call.reject("GPS_PROVIDER_UNAVAILABLE: " + String.valueOf(error.getMessage()));
        }
    }

    @PluginMethod
    public void stopWatch(PluginCall call) {
        String watchId = call.getString("watchId");
        if (watchId != null) stopWatchInternal(watchId);
        call.resolve();
    }

    private void stopWatchInternal(String watchId) {
        LocationListener listener = activeWatches.remove(watchId);
        if (listener == null) return;
        try { locationManager().removeUpdates(listener); } catch (Exception ignored) {}
    }

    @Override
    protected void handleOnDestroy() {
        for (String id : activeWatches.keySet()) stopWatchInternal(id);
        super.handleOnDestroy();
    }
}
