# DISCIPLINEX AI — Android APK Build & Testing Guide

This project includes a pre-configured **Capacitor 7 Android project (`android/`)** with:
- **Native Background & Lock-Screen Notifications** (`@capacitor/local-notifications` + Android `AlarmManager` + `BOOT_COMPLETED` restore + **YES / NO** completion actions).
- **Runtime Microphone & WebView Audio Capture Support** (`RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and `MainActivity.java` `WebChromeClient.onPermissionRequest` handler for the Voice & AI Schedule Builder).
- **Automated Android Patch Script** (`scripts/configure-android.mjs`) wired into `npm run cap:sync`.

> **Develop on Tablet, Publish on Mobile (Zero-PC GitHub Actions):** You do **not** need Android Studio on a computer! Push this repository to GitHub (`.github/workflows/build-android-apk.yml` runs automatically), open **GitHub → Actions → Build Android APK & Mobile Release**, and download:
> - `disciplinex-ai-debug-apk` (`app-debug.apk`) to install and test on your Tablet or Android Phone.
> - `disciplinex-ai-mobile-release` (`.aab` Play Store bundle + release `.apk`) for publishing on mobile phones. *(Optional: add `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` in GitHub Secrets for signed release builds, and set `VITE_API_BASE_URL` in Repository Variables so Voice AI connects inside the installed APK.)*
>
> *(If using local build instead, follow the steps below.)*

---

## 1. Prerequisites for Local Computer Build (Optional if using GitHub Actions)
1. **Node.js (LTS 20+)** from [nodejs.org](https://nodejs.org/).
2. **Android Studio** (includes Android SDK and Java/Gradle) from [developer.android.com/studio](https://developer.android.com/studio).

---

## 2. Optional: Backend API URL for Voice & AI Features Inside APK
The AI Discipline Teacher, Smart Plan, and Voice Schedule Builder call your Express backend (`server.ts`) so `GEMINI_API_KEY` stays secret on the server:
1. Deploy your backend (`server.ts`) to Cloud Run / Render / Railway with `GEMINI_API_KEY` configured.
2. Create a `.env.local` file in the project root before building the APK:
   ```env
   VITE_API_BASE_URL=https://your-hosted-disciplinex-backend.example.com
   ```

---

## 3. Generate the Updated Android APK
From the project root folder, run:

```bash
npm install
npm run cap:sync
```

(`npm run cap:sync` builds `dist/`, syncs web assets & Capacitor plugins into `android/`, and runs `scripts/configure-android.mjs` to verify `AndroidManifest.xml` permissions, `MainActivity.java`, and `ic_stat_disciplinex.xml`.)

Then open Android Studio and build the APK:

```bash
npx cap open android
```

In Android Studio:
1. Wait for Gradle sync to finish.
2. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or **Generate Signed Bundle / APK** for release).
3. Click **locate** in Android Studio's popup to grab `android/app/build/outputs/apk/debug/app-debug.apk`.

*(Or from a terminal with Android SDK installed: `cd android && ./gradlew assembleDebug`.)*

---

## 4. Verify Permissions & Background Notifications on Your Phone
1. Uninstall any older APK if signature/package conflicts appear, then install the new `app-debug.apk`.
2. Open **DISCIPLINEX AI → Profile & Settings → Start & End Reminders**:
   - Tap **Enable Notification Permission** (`POST_NOTIFICATIONS` on Android 13+).
   - Tap **Exact Alarm Setting** and enable **Alarms & reminders** (Android 12+).
   - In Android **Settings → Apps → DISCIPLINEX AI → Battery**, select **Unrestricted** so OEM battery savers do not delay background alarms.
3. Verify Voice Input:
   - Open **Timetable → Voice & AI Builder → Start Voice Input**.
   - Grant **Allow while using the app** on the Android Microphone prompt, speak a schedule, and tap **Stop & Transcribe**.
4. Verify Background / Closed / Lock-Screen Notifications:
   - In **Settings → Start & End Reminders**, tap **Test End YES / NO Check-In** and immediately press the Power button (lock screen) or close the app; the Android notification arrives in the notification panel with **YES — Completed** and **NO — Missed** actions.
