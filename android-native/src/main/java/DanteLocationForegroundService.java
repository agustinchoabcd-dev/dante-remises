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
import android.location.GnssStatus;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.content.ContextCompat;

public final class DanteLocationForegroundService extends Service {
    private static final String CHANNEL_ID = "dante-driver-location";
    private static final int NOTIFICATION_ID = 1441;
    private static volatile boolean running;
    private static volatile int startCount;
    private static volatile int commandCount;
    private static volatile boolean gnssStatusRegistered;
    private static volatile String lastError = "";
    private LocationManager manager;
    private GnssStatus.Callback gnssCallback;

    public static void start(Context context, long intervalMs) {
        Intent intent = new Intent(context, DanteLocationForegroundService.class);
        intent.putExtra("intervalMs", intervalMs);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stop(Context context) {
        context.stopService(new Intent(context, DanteLocationForegroundService.class));
    }

    public static boolean isRunning() { return running; }
    public static int getStartCount() { return startCount; }
    public static int getCommandCount() { return commandCount; }
    public static boolean isGnssStatusRegistered() { return gnssStatusRegistered; }
    public static String getLastError() { return lastError; }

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
        startCount++;
        lastError = "";
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        commandCount++;
        startGnssStatus();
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

    private void startGnssStatus() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            lastError = "PRECISE_LOCATION_PERMISSION_REQUIRED";
            return;
        }
        manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (manager == null) {
            lastError = "GPS_PROVIDER_UNAVAILABLE";
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                if (gnssCallback != null) manager.unregisterGnssStatusCallback(gnssCallback);
                gnssCallback = new GnssStatus.Callback() {
                    @Override public void onSatelliteStatusChanged(GnssStatus status) {
                        DantePreciseLocationPlugin.updateGnssStatus(status);
                    }
                };
                gnssStatusRegistered = manager.registerGnssStatusCallback(gnssCallback, new Handler(Looper.getMainLooper()));
                lastError = gnssStatusRegistered ? "" : "GNSS_STATUS_CALLBACK_NOT_REGISTERED";
            } catch (SecurityException error) {
                gnssStatusRegistered = false;
                lastError = "PRECISE_LOCATION_PERMISSION_REQUIRED";
            } catch (Exception error) {
                gnssStatusRegistered = false;
                lastError = "GNSS_STATUS_CALLBACK_FAILED";
            }
        }
    }

    @Override
    public void onDestroy() {
        if (manager != null && gnssCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { manager.unregisterGnssStatusCallback(gnssCallback); } catch (Exception ignored) {}
        }
        gnssCallback = null;
        gnssStatusRegistered = false;
        running = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
