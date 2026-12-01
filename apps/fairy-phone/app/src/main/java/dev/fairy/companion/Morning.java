package dev.fairy.companion;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.net.Uri;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * The morning message: at the first unlock of the day after 5:00, the app asks the PC for a good-morning message from
 * her, with the weather, and shows it as a notification. The wake word listener (WakeService) notices the unlock, so
 * this works while "Hey Lumi" is on.
 *
 * The location is the phone's last known rough location, read while the app shows, and rounded to about 10 km before
 * it is saved. Only the PC gets it, and the PC asks Open-Meteo for the weather there.
 */
public final class Morning {
    public static final String PREF_ON = "morningOn";
    private static final String TAG = "FairyMorning";
    private static final String CHANNEL = "morning";
    private static final int NOTIFICATION = 3;
    private static final int EARLIEST_HOUR = 5;
    /** A failed try waits this long before the next unlock tries again. */
    private static final long RETRY_MS = 10 * 60_000;

    private static volatile boolean asking;
    private static volatile long lastTry;

    private Morning() {
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("fairy", Context.MODE_PRIVATE);
    }

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
    }

    /** Saves the phone's rough location for the weather. The app calls it while it shows. */
    public static void cacheLocation(Context context) {
        if (!prefs(context).getBoolean(PREF_ON, false) || context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            return;
        LocationManager manager = context.getSystemService(LocationManager.class);
        if (manager == null)
            return;
        Location best = null;
        for (String provider : manager.getProviders(true)) {
            try {
                Location location = manager.getLastKnownLocation(provider);
                if (location != null && (best == null || location.getTime() > best.getTime()))
                    best = location;
            }
            catch (SecurityException ignored) {
            }
        }
        if (best == null)
            return;
        prefs(context).edit()
            .putFloat("morningLat", Math.round(best.getLatitude() * 10) / 10f)
            .putFloat("morningLon", Math.round(best.getLongitude() * 10) / 10f)
            .apply();
    }

    /** The phone was unlocked. The first unlock of the day after 5:00 asks the PC for her morning message. */
    public static void onUnlock(Context context) {
        SharedPreferences prefs = prefs(context);
        if (!prefs.getBoolean(PREF_ON, false) || asking)
            return;
        if (Calendar.getInstance().get(Calendar.HOUR_OF_DAY) < EARLIEST_HOUR || today().equals(prefs.getString("morningDay", "")))
            return;
        if (System.currentTimeMillis() - lastTry < RETRY_MS)
            return;
        asking = true;
        lastTry = System.currentTimeMillis();
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                String message = ask(app);
                if (message != null && !message.trim().isEmpty()) {
                    prefs.edit().putString("morningDay", today()).apply();
                    show(app, message.trim());
                }
            }
            catch (Exception error) {
                Log.w(TAG, "no morning message", error);
            }
            finally {
                asking = false;
            }
        }, "fairy-morning").start();
    }

    /** Asks the PC for the message. Returns null when the PC does not answer. */
    private static String ask(Context context) throws Exception {
        SharedPreferences prefs = prefs(context);
        String page = prefs.getString("pageUrl", null);
        if (page == null)
            return null;
        Uri uri = Uri.parse(page);
        JSONObject body = new JSONObject();
        if (prefs.contains("morningLat")) {
            body.put("lat", prefs.getFloat("morningLat", 0));
            body.put("lon", prefs.getFloat("morningLon", 0));
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(uri.getScheme() + "://" + uri.getAuthority() + "/api/morning").openConnection();
        connection.setConnectTimeout(10_000);
        // She writes the message first, which takes a few seconds.
        connection.setReadTimeout(90_000);
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setRequestProperty("X-Fairy-Key", uri.getQueryParameter("key"));
        try {
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (connection.getResponseCode() != 200)
                return null;
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) > 0; )
                    data.write(buffer, 0, n);
                JSONObject reply = new JSONObject(data.toString("UTF-8"));
                String name = reply.optString("character", "");
                if (!name.isEmpty())
                    prefs.edit().putString(LumiWidget.PREF_NAME, name).apply();
                return reply.optBoolean("ok") ? reply.optString("reply", null) : null;
            }
        }
        finally {
            connection.disconnect();
        }
    }

    private static void show(Context context, String message) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Morning message", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        String name = prefs(context).getString(LumiWidget.PREF_NAME, context.getString(R.string.app_name));
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(name)
            .setContentText(message)
            .setStyle(new Notification.BigTextStyle().bigText(message))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 3, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
            .build();
        manager.notify(NOTIFICATION, notification);
    }
}
