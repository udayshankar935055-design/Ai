import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidRoot = path.join(rootDir, 'android');

if (!fs.existsSync(androidRoot)) {
  console.log('[configure-android] android/ folder not found. Run `npx cap add android` first.');
  process.exit(0);
}

// 1. Ensure AndroidManifest.xml declares Microphone + Background Notification + Exact Alarm permissions
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredEntries = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
    '<uses-permission android:name="android.permission.USE_EXACT_ALARM" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ];

  const missing = requiredEntries.filter((entry) => {
    const nameMatch = entry.match(/android:name="([^"]+)"/);
    return nameMatch ? !manifest.includes(nameMatch[1]) : !manifest.includes(entry);
  });

  if (missing.length > 0) {
    manifest = manifest.replace(
      '</manifest>',
      `    ${missing.join('\n    ')}\n</manifest>`
    );
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log(`[configure-android] Added ${missing.length} AndroidManifest permission/feature entries.`);
  } else {
    console.log('[configure-android] AndroidManifest.xml permissions already configured.');
  }
}

// 2. Ensure notification smallIcon drawable referenced by capacitor.config.ts exists
const drawableDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const smallIconPath = path.join(drawableDir, 'ic_stat_disciplinex.xml');
const smallIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24"
    android:tint="#FFFFFF">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M12,2A10,10 0 1,0 22,12A10,10 0 0,0 12,2ZM16.2,9.2L11.2,15.2A1,1 0 0,1 9.7,15.3L7.3,13A1,1 0 1,1 8.7,11.5L10.3,13.1L14.7,7.9A1,1 0 1,1 16.2,9.2Z" />
</vector>
`;
fs.writeFileSync(smallIconPath, smallIconXml, 'utf8');
console.log('[configure-android] Wrote res/drawable/ic_stat_disciplinex.xml.');

// 3. Generate DeviceSettingsPlugin.java so the app can check Battery Optimization status and open App Info / Battery settings directly
const deviceSettingsPluginPath = path.join(
  androidRoot,
  'app',
  'src',
  'main',
  'java',
  'com',
  'disciplinex',
  'ai',
  'DeviceSettingsPlugin.java'
);
fs.mkdirSync(path.dirname(deviceSettingsPluginPath), { recursive: true });

const deviceSettingsPluginJava = `package com.disciplinex.ai;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DeviceSettings")
public class DeviceSettingsPlugin extends Plugin {

    @PluginMethod
    public void getBatteryOptimizationStatus(PluginCall call) {
        boolean ignoring = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoring = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            }
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to open app settings", e);
        }
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(intent);
                call.resolve();
                return;
            }
            openAppSettings(call);
        } catch (Exception e) {
            openAppSettings(call);
        }
    }
}
`;
fs.writeFileSync(deviceSettingsPluginPath, deviceSettingsPluginJava, 'utf8');
console.log('[configure-android] Wrote DeviceSettingsPlugin.java for battery & app info shortcuts.');

// 4. Configure MainActivity.java so WebView getUserMedia audio requests trigger RECORD_AUDIO runtime prompt reliably
const mainActivityPath = path.join(
  androidRoot,
  'app',
  'src',
  'main',
  'java',
  'com',
  'disciplinex',
  'ai',
  'MainActivity.java'
);
fs.mkdirSync(path.dirname(mainActivityPath), { recursive: true });

const mainActivityJava = `package com.disciplinex.ai;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.SharedPreferences;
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

    private static final String PREFS_NAME = "disciplinex_permissions_prefs";
    private static final String KEY_STARTUP_PROMPTED = "startup_permissions_prompted_v2";

    private PermissionRequest pendingAudioPermissionRequest;
    private ActivityResultLauncher<String> micPermissionLauncher;
    private ActivityResultLauncher<String[]> startupPermissionsLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceSettingsPlugin.class);

        startupPermissionsLauncher = registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            results -> {
                runOnUiThread(() -> {
                    Bridge b = getBridge();
                    if (b != null) {
                        b.triggerWindowJSEvent("disciplinexPermissionsUpdated");
                    }
                });
            }
        );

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
            // Use the real device-width viewport rather than a desktop-style wide WebView layout.
            currentBridge.getWebView().getSettings().setUseWideViewPort(false);
            currentBridge.getWebView().getSettings().setLoadWithOverviewMode(false);
            currentBridge.getWebView().getSettings().setTextZoom(100);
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

        requestStartupPermissionsIfNeeded();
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

        manager.createNotificationChannels(channels);
    }

    private void requestStartupPermissionsIfNeeded() {
        List<String> needed = new ArrayList<>();

        if (
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }

        if (needed.isEmpty()) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.getBoolean(KEY_STARTUP_PROMPTED, false)) {
            return;
        }
        prefs.edit().putBoolean(KEY_STARTUP_PROMPTED, true).apply();
        startupPermissionsLauncher.launch(needed.toArray(new String[0]));
    }
}
`;
fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');
console.log('[configure-android] Wrote MainActivity.java with WebView microphone permission handler.');

// 4. Upgrade Capacitor LocalNotificationManager heads-up priority & lock-screen visibility for YouTube-style banners
const localNotifManagerPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'local-notifications',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capacitorjs',
  'plugins',
  'localnotifications',
  'LocalNotificationManager.java'
);
if (fs.existsSync(localNotifManagerPath)) {
  let lnm = fs.readFileSync(localNotifManagerPath, 'utf8');
  let changed = false;
  if (lnm.includes('.setPriority(NotificationCompat.PRIORITY_DEFAULT)')) {
    lnm = lnm.replace(
      '.setPriority(NotificationCompat.PRIORITY_DEFAULT)',
      '.setPriority(NotificationCompat.PRIORITY_HIGH)'
    );
    changed = true;
  }
  if (lnm.includes('mBuilder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);')) {
    lnm = lnm.replace(
      'mBuilder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);',
      'mBuilder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);'
    );
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(localNotifManagerPath, lnm, 'utf8');
    console.log('[configure-android] Upgraded LocalNotificationManager to PRIORITY_HIGH & VISIBILITY_PUBLIC.');
  }
}

// 5. Upgrade TimedNotificationPublisher repeating rescheduler to wake Doze mode reliably (RTC_WAKEUP + AllowWhileIdle)
const timedPublisherPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'local-notifications',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capacitorjs',
  'plugins',
  'localnotifications',
  'TimedNotificationPublisher.java'
);
if (fs.existsSync(timedPublisherPath)) {
  let tnp = fs.readFileSync(timedPublisherPath, 'utf8');
  let changed = false;
  if (tnp.includes('alarmManager.set(AlarmManager.RTC, trigger, pendingIntent);')) {
    tnp = tnp.replace(
      'alarmManager.set(AlarmManager.RTC, trigger, pendingIntent);',
      'alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent);'
    );
    changed = true;
  }
  if (tnp.includes('alarmManager.setExact(AlarmManager.RTC, trigger, pendingIntent);')) {
    tnp = tnp.replace(
      'alarmManager.setExact(AlarmManager.RTC, trigger, pendingIntent);',
      'alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent);'
    );
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(timedPublisherPath, tnp, 'utf8');
    console.log('[configure-android] Upgraded TimedNotificationPublisher to RTC_WAKEUP + AllowWhileIdle.');
  }
}
