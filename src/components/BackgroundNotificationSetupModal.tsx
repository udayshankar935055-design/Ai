import React, { useCallback, useEffect, useState } from 'react';
import {
  AlarmClock,
  BatteryCharging,
  Bell,
  CheckCircle2,
  ExternalLink,
  Mic,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { DEFAULT_REMINDER_SETTINGS, useAuth } from '../context/AuthContext';
import { useDiscipline } from '../context/DisciplineContext';
import {
  NOTIF_PERMISSION_ASKED_KEY,
  NotificationPermissionReport,
  getNotificationPermissionReport,
  openAndroidAppInfoSettings,
  openAndroidBatterySettings,
  openAndroidExactAlarmSettings,
  requestAppNotificationPermissions,
} from '../services/notificationService';

export const NOTIF_SETUP_DISMISSED_KEY = 'disciplinex_notif_setup_dismissed_v1';
const MIC_PROMPTED_ONCE_KEY = 'disciplinex_mic_prompted_once_v1';

type MicSetupStatus = 'checking' | 'prompt' | 'granted' | 'denied' | 'unavailable';

interface BackgroundNotificationSetupModalProps {
  open: boolean;
  onClose: () => void;
}

export const BackgroundNotificationSetupModal: React.FC<
  BackgroundNotificationSetupModalProps
> = ({ open, onClose }) => {
  const { resyncNativeNotifications } = useDiscipline();
  const { profile, updateUserProfile } = useAuth();
  const [report, setReport] = useState<NotificationPermissionReport | null>(null);
  const [micStatus, setMicStatus] = useState<MicSetupStatus>('checking');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [selectedMode, setSelectedMode] = useState<'notification' | 'alarm'>('notification');
  const [readAll, setReadAll] = useState(false);

  const isAndroidNative =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  const checkMicrophoneAvailability = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicStatus('unavailable');
      return;
    }

    try {
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const hasAudioInput = devices.some((d) => d.kind === 'audioinput');
        if (devices.length > 0 && !hasAudioInput) {
          setMicStatus('unavailable');
          return;
        }
      }

      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (perm.state === 'granted') {
          setMicStatus('granted');
          return;
        }
        if (perm.state === 'denied') {
          setMicStatus('denied');
          return;
        }
      }
      setMicStatus('prompt');
    } catch {
      setMicStatus('prompt');
    }
  }, []);

  const refreshReport = useCallback(async () => {
    const [next] = await Promise.all([
      getNotificationPermissionReport(),
      checkMicrophoneAvailability(),
    ]);
    setReport(next);
    if (next.exactAlarmStatus === 'granted' && selectedMode === 'alarm' && next.granted) {
      await updateUserProfile({
        reminderSettings: {
          ...DEFAULT_REMINDER_SETTINGS,
          ...(profile?.reminderSettings || {}),
          alarmModeEnabled: true,
        },
      });
      await resyncNativeNotifications();
      onClose();
    } else if (next.exactAlarmStatus === 'granted' && !next.granted) {
      setSelectedMode('alarm');
      setStatusNotice('Exact Alarm access is enabled. Please also allow DISCIPLINEX AI notifications so Android can display the alarm alerts.');
    } else if (next.granted) {
      setSelectedMode('notification');
    }
  }, [
    checkMicrophoneAvailability,
    onClose,
    profile?.reminderSettings,
    resyncNativeNotifications,
    selectedMode,
    updateUserProfile,
  ]);

  useEffect(() => {
    if (!open) return;
    setStatusNotice('');
    void refreshReport();

    const handleResume = () => {
      if (document.visibilityState === 'hidden') return;
      void refreshReport();
      if (isAndroidNative) {
        void resyncNativeNotifications();
      }
    };

    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [isAndroidNative, open, refreshReport, resyncNativeNotifications]);

  if (!open) return null;

  const notifGranted = Boolean(report?.granted);
  const exactGranted = report?.exactAlarmStatus === 'granted';
  const batteryUnrestricted = report?.batteryOptimization === 'unrestricted';
  const allAndroidReady =
    isAndroidNative && notifGranted && exactGranted && batteryUnrestricted;

  const handleEnableMicrophone = async () => {
    try {
      localStorage.setItem(MIC_PROMPTED_ONCE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicStatus('unavailable');
      setStatusNotice('No microphone detected on this device. You can still type questions anytime.');
      return;
    }
    setBusyAction('mic');
    setStatusNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      try {
        localStorage.setItem('disciplinex_mic_granted_once_v1', '1');
        localStorage.removeItem('disciplinex_mic_denied_once_v1');
      } catch {
        // Ignore storage errors
      }
      setMicStatus('granted');
      setStatusNotice('Microphone enabled for Voice AI.');
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setMicStatus('unavailable');
        setStatusNotice('No microphone hardware found. You can still type everything cleanly.');
      } else {
        try {
          localStorage.setItem('disciplinex_mic_denied_once_v1', '1');
          localStorage.removeItem('disciplinex_mic_granted_once_v1');
        } catch {
          // Ignore storage errors
        }
        setMicStatus('denied');
        setStatusNotice(
          'Microphone permission was not granted. You can type anytime or turn on Microphone later in App Info.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnableNotifications = async () => {
    setBusyAction('notif');
    setStatusNotice('');
    try {
      try {
        localStorage.setItem(NOTIF_PERMISSION_ASKED_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      const next = await requestAppNotificationPermissions();
      setReport(next);
      if (next.granted) {
        await updateUserProfile({
          reminderSettings: {
            ...DEFAULT_REMINDER_SETTINGS,
            ...(profile?.reminderSettings || {}),
            alarmModeEnabled: false,
          },
        });
        await resyncNativeNotifications();
        await refreshReport();
        setStatusNotice('Notification mode selected. To switch to Alarm mode later, open Profile & Settings in DISCIPLINEX AI.');
        onClose();
      } else {
        setStatusNotice(
          'Permission blocked. Tap "Open App Info" below and turn ON Notifications.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const activateAlarmMode = async () => {
    const current = await getNotificationPermissionReport();
    setReport(current);
    if (current.exactAlarmStatus !== 'granted') {
      setStatusNotice('Allow Android “Alarms & reminders” first to use Alarm Mode.');
      return;
    }
    if (!current.granted) {
      setStatusNotice('Exact Alarm is allowed. Android also needs App Notifications permission to display the alarm alert. Tap the button below to allow it; ordinary timetable reminders will remain off in Alarm Mode.');
      return;
    }
    await updateUserProfile({
      reminderSettings: {
        ...DEFAULT_REMINDER_SETTINGS,
        ...(profile?.reminderSettings || {}),
        alarmModeEnabled: true,
      },
    });
    await resyncNativeNotifications();
    setStatusNotice('Alarm mode selected for all timetable tasks. Ordinary timetable reminders are off.');
    onClose();
  };

  const handleEnableAlarmNotifications = async () => {
    setBusyAction('alarm-notif');
    setStatusNotice('');
    try {
      const next = await requestAppNotificationPermissions();
      setReport(next);
      if (next.granted && next.exactAlarmStatus === 'granted') {
        await activateAlarmMode();
      } else if (!next.granted) {
        setStatusNotice('Notification permission was not granted. Android may hide alarm alerts until it is enabled in Phone Settings → Apps → DISCIPLINEX AI → Notifications.');
      } else {
        setStatusNotice('Exact Alarm permission is still required. Enable it above, then return here.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenExactAlarm = async () => {
    setBusyAction('exact');
    setStatusNotice('');
    try {
      await openAndroidExactAlarmSettings();
      const next = await getNotificationPermissionReport();
      setReport(next);
      if (next.exactAlarmStatus === 'granted') {
        if (next.granted) {
          await activateAlarmMode();
        } else {
          setStatusNotice('Exact Alarm is allowed. Android also needs App Notifications permission to display the alarm alert. Tap “Allow Alarm Alert Display” below. Ordinary timetable reminders will stay off.');
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenBattery = async () => {
    setBusyAction('battery');
    setStatusNotice('');
    try {
      await openAndroidBatterySettings();
      await refreshReport();
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenAppInfo = async () => {
    setBusyAction('appinfo');
    setStatusNotice('');
    try {
      await openAndroidAppInfoSettings();
      await refreshReport();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bg-notif-setup-title"
    >
      <div className="w-full max-w-xl md:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="bg-notif-setup-title"
                className="text-base sm:text-lg font-bold font-display text-slate-900 dark:text-white"
              >
                First-Launch Permissions Setup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enable notifications to receive timetable reminders and important app alerts.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup guide"
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!isAndroidNative && (
          <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 px-4 py-3 text-xs text-indigo-700 dark:text-indigo-200 leading-relaxed flex items-start gap-2.5">
            <Smartphone className="w-4 h-4 shrink-0 mt-0.5 text-indigo-500" />
            <span>
              Allow the permissions you want below. Closed-app and lock-screen alarms activate automatically in the{' '}
              <strong>Android app</strong>.
            </span>
          </div>
        )}

        {allAndroidReady && micStatus !== 'prompt' && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            All permissions and Android background reminder settings are ready!
          </div>
        )}

        {statusNotice && (
          <div className="rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
            {statusNotice}
          </div>
        )}

        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Choose one timetable alert mode</p>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-700 p-3 cursor-pointer">
            <input type="radio" name="first-launch-alert-mode" checked={selectedMode === 'notification'} onChange={() => setSelectedMode('notification')} className="mt-1 accent-indigo-600" />
            <span className="text-xs leading-relaxed text-slate-700 dark:text-slate-300"><strong>Notification Mode</strong> — use ordinary timetable notifications. Alarm permission will not be requested as part of this setup.</span>
          </label>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-700 p-3 cursor-pointer">
            <input type="radio" name="first-launch-alert-mode" checked={selectedMode === 'alarm'} onChange={() => setSelectedMode('alarm')} className="mt-1 accent-amber-500" />
            <span className="text-xs leading-relaxed text-slate-700 dark:text-slate-300"><strong>Alarm Mode</strong> — use scheduled timetable alarms instead of ordinary timetable reminders. Exact Alarm access is required; Android Notifications permission may also be needed to display the alert.</span>
          </label>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">To change your choice later, go to DISCIPLINEX AI → Profile &amp; Settings. The app will not keep asking for the other mode's permission after you complete this setup.</p>
        </div>

        {/* Checklist Items */}
        <div className="space-y-3">
          {/* 1. Microphone Permission (Optional / Hardware-checked) */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mic className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    1. Microphone Access (For Voice AI)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {micStatus === 'unavailable'
                      ? 'No microphone detected on this device — skipped automatically. You can type questions anytime.'
                      : 'Optional: allow microphone so you can speak naturally to ask questions or schedule tasks hands-free.'}
                  </p>
                </div>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                  micStatus === 'granted'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    : micStatus === 'unavailable'
                      ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                }`}
              >
                {micStatus === 'granted'
                  ? 'Enabled'
                  : micStatus === 'unavailable'
                    ? 'No Mic'
                    : micStatus === 'denied'
                      ? 'Blocked'
                      : 'Optional'}
              </span>
            </div>
            {(micStatus === 'prompt' || micStatus === 'denied') && (
              <button
                type="button"
                disabled={busyAction === 'mic'}
                onClick={() => void handleEnableMicrophone()}
                className="min-h-[38px] px-3.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" />
                {micStatus === 'denied'
                  ? 'Retry Microphone Access'
                  : typeof localStorage !== 'undefined' &&
                      localStorage.getItem(MIC_PROMPTED_ONCE_KEY) === '1'
                    ? 'Enable Microphone'
                    : 'Allow Microphone Access'}
              </button>
            )}
          </div>

          {/* 2. Notification Permission */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    2. Allow App Notifications (Android &amp; Reminders)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Notification mode uses normal timetable reminders and Focus completion alerts in your phone's notification bar. If you choose this mode, the app will not ask for Exact Alarm permission later. To switch to Alarm mode, change it yourself in Profile &amp; Settings.
                  </p>
                </div>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                  notifGranted
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                }`}
              >
                {notifGranted ? 'Enabled' : 'Not enabled'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {notifGranted
                ? 'Notifications are enabled. To change this later: Phone Settings → Apps → DISCIPLINEX AI → Notifications.'
                : 'Tap Allow Notification Permission. If Android blocks the prompt, open App Info → Notifications and switch notifications ON.'}
            </p>
            {selectedMode === 'notification' && !notifGranted && (
              <button
                type="button"
                disabled={busyAction === 'notif'}
                onClick={() => void handleEnableNotifications()}
                className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                Allow Notification Permission
              </button>
            )}
            {selectedMode === 'alarm' && exactGranted && !notifGranted && (
              <button
                type="button"
                disabled={busyAction === 'alarm-notif'}
                onClick={() => void handleEnableAlarmNotifications()}
                className="min-h-[38px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <AlarmClock className="w-3.5 h-3.5" />
                Allow Alarm Alert Display
              </button>
            )}
          </div>

          {/* 3. Exact Alarm Setting */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlarmClock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    3. Allow Alarms &amp; Reminders (Exact Alarm)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Alarm mode uses Android Exact Alarm access to schedule timetable alarms. Choose this mode if you want alarms instead of ordinary timetable reminders. Android may also require Notifications permission to display the alarm alert. If you choose Alarm mode, the app will not ask you to switch to Notification mode later; change modes yourself in Profile &amp; Settings.
                  </p>
                </div>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                  isAndroidNative
                    ? exactGranted
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {isAndroidNative ? (exactGranted ? 'Allowed' : 'Turn On') : 'Android 12+'}
              </span>
            </div>
            {isAndroidNative && selectedMode === 'alarm' && !exactGranted && (
              <button
                type="button"
                disabled={busyAction === 'exact'}
                onClick={() => void handleOpenExactAlarm()}
                className="min-h-[38px] px-3.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Exact Alarm Setting
              </button>
            )}
          </div>

          {/* 4. Battery Unrestricted */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <BatteryCharging className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    4. Battery Optimization → Unrestricted
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Open <strong>Phone Settings → Apps → DISCIPLINEX AI → Battery → Unrestricted</strong> (or <em>No restrictions</em>) so battery saver does not stop alarms when the screen is off.
                  </p>
                </div>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                  isAndroidNative
                    ? batteryUnrestricted
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {isAndroidNative
                  ? batteryUnrestricted
                    ? 'Unrestricted'
                    : 'Optimize Off'
                  : 'Required'}
              </span>
            </div>
            {isAndroidNative && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busyAction === 'battery'}
                  onClick={() => void handleOpenBattery()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Battery Optimization
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'appinfo'}
                  onClick={() => void handleOpenAppInfo()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open App Info
                </button>
              </div>
            )}
          </div>

          {/* 5. Autostart + Force Stop Warning */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  5. Autostart (Xiaomi / Vivo / Oppo / Realme) &amp; Usage Tip
                </p>
                <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1 list-disc pl-4 leading-relaxed">
                  <li>
                    On <strong>Xiaomi, Redmi, Poco, Vivo, Oppo, Realme, OnePlus</strong>, turn ON <strong>Autostart / Background Launch</strong> in App Info so alarms trigger after closing or rebooting.
                  </li>
                  <li>
                    Normal swipe-close from Recents keeps alarms active, but tapping <strong>Force Stop</strong> in Android Settings pauses all alarms until you reopen the app.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Read-before-next confirmation */}
        <label className="flex items-start gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3.5 cursor-pointer">
          <input type="checkbox" checked={readAll} onChange={(e) => setReadAll(e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
          <span className="text-xs font-semibold leading-relaxed text-slate-800 dark:text-slate-200">I have read all the instructions above and understand that I can change the alert mode later in Profile &amp; Settings.</span>
        </label>

        {/* Footer Buttons */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => void refreshReport()}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-500" />
              Refresh Status
            </button>

            <button
              type="button"
              disabled={!readAll || (selectedMode === 'notification' && notifGranted) || (selectedMode === 'alarm' && exactGranted)}
              onClick={() => {
                if (selectedMode === 'notification') void handleEnableNotifications();
                else void handleOpenExactAlarm();
              }}
              className="min-h-[42px] px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center sm:text-left">
            After you complete one alert-mode setup, this guide will not ask for the other mode's permission. To change modes later, use Profile &amp; Settings. You can reopen this guide from Profile &amp; Settings → Phone Setup Guide.
          </p>
        </div>
      </div>
    </div>
  );
};
