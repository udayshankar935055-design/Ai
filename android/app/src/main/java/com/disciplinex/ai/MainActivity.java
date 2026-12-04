package com.disciplinex.ai;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private PermissionRequest pendingAudioPermissionRequest;
    private ActivityResultLauncher<String> micPermissionLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceSettingsPlugin.class);

        micPermissionLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            isGranted -> {
                final PermissionRequest pending = pendingAudioPermissionRequest;
                pendingAudioPermissionRequest = null;
                if (pending == null) {
                    return;
                }
                runOnUiThread(() -> {
                    if (Boolean.TRUE.equals(isGranted)) {
                        pending.grant(pending.getResources());
                    } else {
                        pending.deny();
                    }
                });
            }
        );

        super.onCreate(savedInstanceState);

        registerNotificationChannels();

        Bridge currentBridge = getBridge();
        if (currentBridge != null && currentBridge.getWebView() != null) {
            currentBridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
            currentBridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(currentBridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null || request.getResources() == null) {
                        super.onPermissionRequest(request);
                        return;
                    }

                    boolean wantsAudio = Arrays
                        .asList(request.getResources())
                        .contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);

                    if (!wantsAudio) {
                        super.onPermissionRequest(request);
                        return;
                    }

                    if (
                        ContextCompat.checkSelfPermission(
                            MainActivity.this,
                            Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                    ) {
                        runOnUiThread(() -> request.grant(request.getResources()));
                        return;
                    }

                    if (pendingAudioPermissionRequest != null) {
                        pendingAudioPermissionRequest.deny();
                    }
                    pendingAudioPermissionRequest = request;
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO);
                }
            });
        }

    }

    private void registerNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        List<NotificationChannel> channels = new ArrayList<>();
        Uri defaultSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .build();

        NotificationChannel importantChannel = new NotificationChannel(
            "disciplinex_important_v3",
            "Important",
            NotificationManager.IMPORTANCE_HIGH
        );
        importantChannel.setDescription("High-priority discipline task alerts with heads-up banner, sound, and vibration");
        importantChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        importantChannel.enableVibration(true);
        importantChannel.enableLights(true);
        if (defaultSound != null) importantChannel.setSound(defaultSound, audioAttrs);
        channels.add(importantChannel);

        NotificationChannel tasksChannel = new NotificationChannel(
            "disciplinex_reminders_alert_v3",
            "Tasks",
            NotificationManager.IMPORTANCE_HIGH
        );
        tasksChannel.setDescription("Scheduled task start and completion alerts with sound and vibration");
        tasksChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        tasksChannel.enableVibration(true);
        tasksChannel.enableLights(true);
        if (defaultSound != null) tasksChannel.setSound(defaultSound, audioAttrs);
        channels.add(tasksChannel);

        NotificationChannel soundChannel = new NotificationChannel(
            "disciplinex_reminders_sound_v3",
            "Tasks (Sound Only)",
            NotificationManager.IMPORTANCE_HIGH
        );
        soundChannel.setDescription("Heads-up task alerts with sound enabled");
        soundChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        soundChannel.enableVibration(false);
        soundChannel.enableLights(true);
        if (defaultSound != null) soundChannel.setSound(defaultSound, audioAttrs);
        channels.add(soundChannel);

        NotificationChannel vibrateChannel = new NotificationChannel(
            "disciplinex_reminders_vibrate_v3",
            "Tasks (Vibrate Only)",
            NotificationManager.IMPORTANCE_HIGH
        );
        vibrateChannel.setDescription("Vibrate-only heads-up task alerts");
        vibrateChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        vibrateChannel.enableVibration(true);
        vibrateChannel.enableLights(true);
        vibrateChannel.setSound(null, null);
        channels.add(vibrateChannel);

        NotificationChannel silentChannel = new NotificationChannel(
            "disciplinex_reminders_silent_v3",
            "Tasks (Silent)",
            NotificationManager.IMPORTANCE_LOW
        );
        silentChannel.setDescription("Low-priority silent notification shade reminders");
        silentChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        silentChannel.enableVibration(false);
        silentChannel.enableLights(true);
        silentChannel.setSound(null, null);
        channels.add(silentChannel);

        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        AudioAttributes alarmAttrs = new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_ALARM)
            .build();
        NotificationChannel alarmChannel = new NotificationChannel(
            "disciplinex_alarm_mode_v1",
            "Alarm Mode",
            NotificationManager.IMPORTANCE_HIGH
        );
        alarmChannel.setDescription("Exact-time timetable alarm alerts");
        alarmChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        alarmChannel.enableVibration(true);
        alarmChannel.enableLights(true);
        if (alarmSound != null) alarmChannel.setSound(alarmSound, alarmAttrs);
        channels.add(alarmChannel);

        manager.createNotificationChannels(channels);
    }


}
