package dev.fairy.companion;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * The home screen widget: her letter, her name, and a microphone. A tap on the widget opens the assistant pop-up,
 * which listens at once. A tap on her letter opens the full app.
 */
public class LumiWidget extends AppWidgetProvider {
    /** The name of the active character, which the phone page and the PC report. */
    public static final String PREF_NAME = "characterName";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids)
            manager.updateAppWidget(id, views(context));
    }

    /** Draws every widget again, for example after her name changed. */
    public static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, LumiWidget.class));
        for (int id : ids)
            manager.updateAppWidget(id, views(context));
    }

    private static RemoteViews views(Context context) {
        String name = context.getSharedPreferences("fairy", Context.MODE_PRIVATE).getString(PREF_NAME, context.getString(R.string.app_name));
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget);
        views.setTextViewText(R.id.widget_name, name);
        views.setTextViewText(R.id.widget_letter, name.isEmpty() ? "?" : name.substring(0, 1).toUpperCase());
        views.setTextViewText(R.id.widget_hint, "Tap to talk");

        Intent talk = new Intent(context, SheetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 10, talk, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(R.id.widget_letter, PendingIntent.getActivity(context, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return views;
    }
}
