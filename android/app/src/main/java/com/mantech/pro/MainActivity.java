package com.mantech.pro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.FirebaseApp;

public class MainActivity extends BridgeActivity {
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

        // Portada de bienvenida a pantalla completa (Full-Screen Welcome Cover)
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

            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                welcomeCover.animate()
                    .alpha(0f)
                    .setDuration(450)
                    .withEndAction(() -> rootView.removeView(welcomeCover))
                    .start();
            }, 2500);
        }
    }
}
