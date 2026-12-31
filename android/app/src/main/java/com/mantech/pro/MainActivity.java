package com.mantech.pro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.FirebaseApp;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String[] NOTIF_KEYS = new String[] {
        "assetId", "asset_id",
        "requestId", "request_id",
        "agendaId", "agenda_id",
        "reminderId", "reminder_id",
        "callRoom", "call_room",
        "isVoiceOnly", "is_voice_only",
        "type", "title", "body"
    };

    private static final String[] NAV_TRIGGER_KEYS = new String[] {
        "assetId", "asset_id",
        "requestId", "request_id",
        "agendaId", "agenda_id",
        "reminderId", "reminder_id",
        "callRoom", "call_room",
        "type"
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);

        try {
            FirebaseApp.initializeApp(this);
        } catch (Exception e) {
            e.printStackTrace();
        }

        // Crear canal prioritario de alertas FCM/Locales desde el arranque nativo (Android 8+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                "mantech_alerts",
                "Alertas Operativas MantechPro",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Notificaciones de mantenimientos programados, citas, órdenes y emergencias");
            channel.enableVibration(true);
            channel.enableLights(true);
            channel.setLightColor(Color.parseColor("#5d3cfe"));
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }

        // Reenviar extras de notificación si la app se abrió en frío desde la barra de Android
        final boolean openedFromNotification = forwardNotificationIntent(getIntent());

        // Portada de bienvenida a pantalla completa (rápida en apertura normal e inmediata al abrir notificación)
        final ViewGroup rootView = findViewById(android.R.id.content);
        if (rootView != null) {
            final ImageView welcomeCover = new ImageView(this);
            welcomeCover.setImageResource(R.drawable.splash);
            welcomeCover.setScaleType(ImageView.ScaleType.CENTER_CROP);
            welcomeCover.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            ));
            welcomeCover.setClickable(true);
            rootView.addView(welcomeCover);

            final long holdMs = openedFromNotification ? 450L : 1500L;
            final long fadeMs = openedFromNotification ? 250L : 350L;

            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                welcomeCover.animate()
                    .alpha(0f)
                    .setDuration(fadeMs)
                    .withEndAction(() -> rootView.removeView(welcomeCover))
                    .start();
            }, holdMs);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardNotificationIntent(intent);
    }

    /**
     * Extrae los datos de una notificación FCM/Local desde el Intent nativo de Android
     * y los entrega al WebView remoto (con reintentos seguros deduplicados por ID)
     * para garantizar navegación directa al equipo incluso en arranque en frío.
     */
    private boolean forwardNotificationIntent(Intent intent) {
        if (intent == null) return false;
        Bundle extras = intent.getExtras();
        if (extras == null || extras.isEmpty()) return false;

        boolean hasNavKey = false;
        for (String key : NAV_TRIGGER_KEYS) {
            Object val = extras.get(key);
            if (val != null && !String.valueOf(val).trim().isEmpty()) {
                hasNavKey = true;
                break;
            }
        }
        if (!hasNavKey) return false;

        try {
            JSONObject payload = new JSONObject();
            for (String key : NOTIF_KEYS) {
                Object val = extras.get(key);
                if (val != null) {
                    String strVal = String.valueOf(val).trim();
                    if (!strVal.isEmpty()) {
                        payload.put(key, strVal);
                    }
                }
            }

            Object msgId = extras.get("google.message_id");
            String eventId = (msgId != null && !String.valueOf(msgId).trim().isEmpty())
                ? String.valueOf(msgId).trim()
                : ("intent_" + System.currentTimeMillis() + "_" + Math.abs(payload.toString().hashCode()));
            payload.put("nativeEventId", eventId);

            final String jsonLiteral = payload.toString();
            final String js =
                "(function(){" +
                "try{" +
                "var p=" + jsonLiteral + ";" +
                "if(window.__MANTECH_CONSUMED_NOTIF_ID__===p.nativeEventId){return;}" +
                "window.__MANTECH_INITIAL_NOTIF__=p;" +
                "if(typeof window.__MANTECH_HANDLE_NATIVE_NOTIF__==='function'){" +
                "window.__MANTECH_HANDLE_NATIVE_NOTIF__(p);" +
                "}else{" +
                "window.dispatchEvent(new CustomEvent('mantech-notification-navigate',{detail:p}));" +
                "}" +
                "}catch(e){}" +
                "})();";

            final Handler mainHandler = new Handler(Looper.getMainLooper());
            final long[] retryDelaysMs = new long[] { 400L, 1400L, 2800L, 4800L, 7500L, 11000L, 15000L };
            for (final long delay : retryDelaysMs) {
                mainHandler.postDelayed(() -> {
                    try {
                        if (getBridge() != null) {
                            WebView webView = getBridge().getWebView();
                            if (webView != null) {
                                webView.evaluateJavascript(js, null);
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }, delay);
            }
            return true;
        } catch (Exception e) {
            e.printStackTrace();
            return false;
        }
    }
}
