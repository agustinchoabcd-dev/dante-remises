package __PACKAGE__;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.content.ContextCompat;

public final class DanteLocationForegroundService extends Service {
    private static final String CHANNEL_ID = "dante-driver-location";
    private static final int NOTIFICATION_ID = 1441;
    private static volatile Location lastLocation;
    private LocationManager manager;
    private LocationListener locationListener;
    private android.location.GnssStatus.Callback gnssCallback;
    private long intervalMs = 2000L;
    private static volatile boolean running;

    public static void start(Context context, long intervalMs) {
        Intent intent = new Intent(context, DanteLocationForegroundService.class);
        intent.putExtra("intervalMs", intervalMs);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stop(Context context) {
        context.stopService(new Intent(context, DanteLocationForegroundService.class));
    }

    public static boolean isRunning() { return running; }
    public static Location getLastLocation() { return lastLocation; }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        running = true;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) intervalMs = Math.max(1000L, Math.min(10000L, intent.getLongExtra("intervalMs", 2000L)));
        startGnssUpdates();
        return START_NOT_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "Ubicación del conductor", NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Indica cuándo Dante Remises mantiene activa la ubicación del conductor.");
        NotificationManager notifications = getSystemService(NotificationManager.class);
        if (notifications != null) notifications.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        return builder
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Dante Remises")
            .setContentText("Ubicación del conductor activa mientras estás conectado.")
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build();
    }

    private void startGnssUpdates() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            DantePreciseLocationPlugin.onServiceError("PRECISE_LOCATION_PERMISSION_REQUIRED", "Se perdió el permiso de ubicación precisa.");
            stopSelf();
            return;
        }
        manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (manager == null || !manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            DantePreciseLocationPlugin.onServiceError("GPS_PROVIDER_DISABLED", "El proveedor GPS está desactivado.");
            stopSelf();
            return;
        }
        if (locationListener != null) manager.removeUpdates(locationListener);
        locationListener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location == null || !LocationManager.GPS_PROVIDER.equals(location.getProvider())) return;
                lastLocation = new Location(location);
                DantePreciseLocationPlugin.onServiceLocation(location);
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {
                DantePreciseLocationPlugin.onServiceError("GPS_PROVIDER_DISABLED", "El proveedor GPS fue desactivado.");
                stopSelf();
            }
        };
        try {
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 0f, locationListener, Looper.getMainLooper());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                gnssCallback = new android.location.GnssStatus.Callback() {
                    @Override public void onSatelliteStatusChanged(android.location.GnssStatus status) {
                        DantePreciseLocationPlugin.updateGnssStatus(status);
                    }
                };
                manager.registerGnssStatusCallback(gnssCallback, new android.os.Handler(Looper.getMainLooper()));
            }
        } catch (SecurityException error) {
            DantePreciseLocationPlugin.onServiceError("PRECISE_LOCATION_PERMISSION_REQUIRED", "Android rechazó el acceso al receptor GPS.");
            stopSelf();
        } catch (Exception error) {
            DantePreciseLocationPlugin.onServiceError("GPS_PROVIDER_UNAVAILABLE", String.valueOf(error.getMessage()));
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        if (manager != null && locationListener != null) {
            try { manager.removeUpdates(locationListener); } catch (Exception ignored) {}
        }
        if (manager != null && gnssCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { manager.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
        }
        locationListener = null;
        gnssCallback = null;
        running = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);\n        else stopForeground(true);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
