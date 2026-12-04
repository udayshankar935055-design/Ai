import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  LocalNotifications,
  ScheduleOptions,
  LocalNotificationSchema,
  ActionPerformed,
} from '@capacitor/local-notifications';
import { App as CapApp } from '@capacitor/app';
import { DisciplineTask, ReminderSettings, SoundTone } from '../types/discipline';
import { timeToMinutes } from '../utils/disciplineEngine';

interface DeviceSettingsPlugin {
  getBatteryOptimizationStatus: () => Promise<{ ignoring: boolean }>;
  openAppSettings: () => Promise<void>;
  openBatterySettings: () => Promise<void>;
}

const DeviceSettings = registerPlugin<DeviceSettingsPlugin>('DeviceSettings');

export const TASK_COMPLETION_ACTION_TYPE_ID = 'TASK_COMPLETION_ACTIONS';

// Android 8+ caches importance, sound & vibration permanently per channel ID; v3 channels use IMPORTANCE_HIGH (4) with explicit notification ringtone
export const ANDROID_CHANNEL_IDS = {
  important: 'disciplinex_important_v3',
  alarm: 'disciplinex_alarm_mode_v1',
  alert: 'disciplinex_reminders_alert_v3',
  soundOnly: 'disciplinex_reminders_sound_v3',
  vibrateOnly: 'disciplinex_reminders_vibrate_v3',
  silent: 'disciplinex_reminders_silent_v3',
} as const;

export const NOTIF_PERMISSION_ASKED_KEY = 'disciplinex_notif_prompted_once_v1';

export const ANDROID_REMINDER_CHANNEL_ID = ANDROID_CHANNEL_IDS.alert;

export interface NotificationPermissionReport {
  platform: 'android' | 'ios' | 'web';
  granted: boolean;
  status: string;
  exactAlarmStatus?: 'granted' | 'denied' | 'prompt' | 'unknown';
  batteryOptimization?: 'unrestricted' | 'restricted' | 'unknown';
  pendingCount?: number;
}

export interface AdjustedStartSlot {
  hour: number;
  minute: number;
  dayShift: 0 | -1;
}

export interface NotificationActionPayload {
  taskId: string;
  type: 'start' | 'end';
  actionId: 'YES' | 'NO' | 'tap';
  dateKey?: string;
}

export interface ReceivedNotificationPayload {
  taskId: string;
  type: 'start' | 'end';
  dateKey?: string;
}

export function resolveAndroidChannelId(
  settings: Pick<ReminderSettings, 'soundEnabled' | 'vibrationEnabled' | 'alarmModeEnabled'>,
  priority?: 'high' | 'medium' | 'low'
): string {
  if (settings.alarmModeEnabled) return ANDROID_CHANNEL_IDS.alarm;
  if (settings.soundEnabled && settings.vibrationEnabled) {
    return priority === 'high' ? ANDROID_CHANNEL_IDS.important : ANDROID_CHANNEL_IDS.alert;
  }
  if (settings.soundEnabled && !settings.vibrationEnabled) return ANDROID_CHANNEL_IDS.soundOnly;
  if (!settings.soundEnabled && settings.vibrationEnabled) return ANDROID_CHANNEL_IDS.vibrateOnly;
  return ANDROID_CHANNEL_IDS.silent;
}

export function computeAdjustedStartSlot(startTime: string, leadMinutes: number): AdjustedStartSlot {
  const safeLead = Math.max(0, Math.min(180, Math.round(leadMinutes || 0)));
  const raw = timeToMinutes(startTime) - safeLead;
  if (raw < 0) {
    const wrapped = ((raw % 1440) + 1440) % 1440;
    return {
      hour: Math.floor(wrapped / 60),
      minute: wrapped % 60,
      dayShift: -1,
    };
  }
  return {
    hour: Math.floor(raw / 60) % 24,
    minute: raw % 60,
    dayShift: 0,
  };
}

function buildEndHourMinute(endTime: string): { hour: number; minute: number } {
  const total = timeToMinutes(endTime);
  return {
    hour: Math.floor(total / 60) % 24,
    minute: total % 60,
  };
}

function hashToNotificationId(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Keep within positive 31-bit signed int range for Android NotificationManager
  return (Math.abs(hash) % 2000000000) + 1;
}

export function getTaskNotificationIds(task: DisciplineTask): number[] {
  const ids: number[] = [
    hashToNotificationId(`${task.id}_once_start`),
    hashToNotificationId(`${task.id}_once_end`),
    hashToNotificationId(`${task.id}_daily_start`),
    hashToNotificationId(`${task.id}_daily_end`),
  ];
  for (let d = 0; d <= 6; d++) {
    ids.push(hashToNotificationId(`${task.id}_day${d}_start`));
    ids.push(hashToNotificationId(`${task.id}_day${d}_end`));
  }
  return ids;
}

export function playReminderChime(enabled: boolean, tone: SoundTone = 'chime'): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    if (tone === 'bell') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046.5, now); // C6 crisp bell
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.85);
      return;
    }

    if (tone === 'pulse') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(659.25, now); // E5
      osc.frequency.setValueAtTime(783.99, now + 0.16); // G5
      osc.frequency.setValueAtTime(987.77, now + 0.32); // B5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.15, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.62);
      return;
    }

    if (tone === 'gentle') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now); // A4
      osc.frequency.exponentialRampToValueAtTime(523.25, now + 0.35); // C5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.1, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.7);
      return;
    }

    // Default 'chime'
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(587.33, now); // D5
    osc2.frequency.setValueAtTime(880, now + 0.12); // A5
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    osc1.connect(gain);
    osc2.connect(gain);
    osc1.start(now);
    osc1.stop(now + 0.25);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.55);
  } catch {
    // Audio playback may be blocked prior to user gesture
  }
}

export function previewSoundTone(tone: SoundTone): void {
  playReminderChime(true, tone);
}

let channelsInitPromise: Promise<void> | null = null;

export async function ensureAndroidReminderChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  if (channelsInitPromise) return channelsInitPromise;

  channelsInitPromise = (async () => {
    try {
      await Promise.all([
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.alarm,
          name: 'Alarm Mode',
          description: 'Exact-time timetable alarm alerts with alarm sound and vibration',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
        }),
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.important,
          name: 'Important',
          description: 'High-priority discipline task alerts with heads-up banner, sound, and vibration',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
        }),
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.alert,
          name: 'Tasks',
          description: 'Scheduled task start and completion alerts with sound and vibration',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
        }),
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.soundOnly,
          name: 'Tasks (Sound Only)',
          description: 'Heads-up task alerts with sound enabled',
          importance: 4,
          visibility: 1,
          vibration: false,
          lights: true,
        }),
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.vibrateOnly,
          name: 'Tasks (Vibrate Only)',
          description: 'Vibrate-only heads-up task alerts',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
        }),
        LocalNotifications.createChannel({
          id: ANDROID_CHANNEL_IDS.silent,
          name: 'Tasks (Silent)',
          description: 'Low-priority silent notification shade reminders',
          importance: 2,
          visibility: 1,
          vibration: false,
          lights: true,
        }),
      ]);
    } catch (err) {
      channelsInitPromise = null;
      console.error('Failed to create Android notification channels:', err);
    }
  })();

  return channelsInitPromise;
}

export async function initializeNotificationChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await ensureAndroidReminderChannels();
  await registerNotificationActionTypes();
}

export async function registerNotificationActionTypes(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: TASK_COMPLETION_ACTION_TYPE_ID,
          actions: [
            {
              id: 'YES',
              title: 'YES — Completed',
              foreground: true,
            },
            {
              id: 'NO',
              title: 'NO — Missed',
              foreground: true,
              destructive: true,
            },
          ],
        },
      ],
    });
  } catch (err) {
    console.error('Failed to register Capacitor action types:', err);
  }
}

export async function getPendingNativeNotificationsCount(): Promise<number> {
  if (!Capacitor.isNativePlatform()) return 0;
  try {
    const pending = await LocalNotifications.getPending();
    return pending.notifications.length;
  } catch {
    return 0;
  }
}

export async function getAndroidBatteryOptimizationStatus(): Promise<
  'unrestricted' | 'restricted' | 'unknown'
> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return 'unknown';
  }
  try {
    const res = await DeviceSettings.getBatteryOptimizationStatus();
    return res.ignoring ? 'unrestricted' : 'restricted';
  } catch {
    return 'unknown';
  }
}

export async function openAndroidAppInfoSettings(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      await DeviceSettings.openAppSettings();
    } catch (err) {
      console.error('Could not open app settings:', err);
    }
  }
}

export async function openAndroidBatterySettings(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      await DeviceSettings.openBatterySettings();
    } catch (err) {
      console.error('Could not open battery settings:', err);
    }
  }
}

export async function getNotificationPermissionReport(): Promise<NotificationPermissionReport> {
  const platform = Capacitor.getPlatform() as 'android' | 'ios' | 'web';
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      let exactAlarmStatus: NotificationPermissionReport['exactAlarmStatus'] = 'unknown';
      let batteryOptimization: NotificationPermissionReport['batteryOptimization'] = 'unknown';
      if (platform === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          exactAlarmStatus =
            (exact.exact_alarm as NotificationPermissionReport['exactAlarmStatus']) || 'unknown';
        } catch {
          exactAlarmStatus = 'unknown';
        }
        batteryOptimization = await getAndroidBatteryOptimizationStatus();
      }
      const pendingCount = await getPendingNativeNotificationsCount();
      return {
        platform,
        granted: perm.display === 'granted',
        status: perm.display,
        exactAlarmStatus,
        batteryOptimization,
        pendingCount,
      };
    } catch {
      return { platform, granted: false, status: 'unavailable' };
    }
  }

  if (typeof Notification === 'undefined') {
    return { platform: 'web', granted: false, status: 'unsupported' };
  }
  return {
    platform: 'web',
    granted: Notification.permission === 'granted',
    status: Notification.permission,
  };
}

export async function requestAppNotificationPermissions(): Promise<NotificationPermissionReport> {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(NOTIF_PERMISSION_ASKED_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  }
  const platform = Capacitor.getPlatform() as 'android' | 'ios' | 'web';
  if (Capacitor.isNativePlatform()) {
    await ensureAndroidReminderChannels();
    await registerNotificationActionTypes();
    const perm = await LocalNotifications.requestPermissions();
    let exactAlarmStatus: NotificationPermissionReport['exactAlarmStatus'] = 'unknown';
    let batteryOptimization: NotificationPermissionReport['batteryOptimization'] = 'unknown';
    if (platform === 'android') {
      try {
        const exact = await LocalNotifications.checkExactNotificationSetting();
        exactAlarmStatus =
          (exact.exact_alarm as NotificationPermissionReport['exactAlarmStatus']) || 'unknown';
      } catch {
        exactAlarmStatus = 'unknown';
      }
      batteryOptimization = await getAndroidBatteryOptimizationStatus();
    }
    const pendingCount = await getPendingNativeNotificationsCount();
    return {
      platform,
      granted: perm.display === 'granted',
      status: perm.display,
      exactAlarmStatus,
      batteryOptimization,
      pendingCount,
    };
  }

  if (typeof Notification === 'undefined') {
    return { platform: 'web', granted: false, status: 'unsupported' };
  }
  const result = await Notification.requestPermission();
  return {
    platform: 'web',
    granted: result === 'granted',
    status: result,
  };
}

export async function openAndroidExactAlarmSettings(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      await LocalNotifications.changeExactNotificationSetting();
    } catch (err) {
      console.error('Could not open exact alarm setting:', err);
    }
  }
}

export async function cancelTaskNotifications(task: DisciplineTask): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const ids = getTaskNotificationIds(task).map((id) => ({ id }));
  if (ids.length === 0) return;
  try {
    await LocalNotifications.cancel({ notifications: ids });
  } catch (err) {
    console.error('Failed to cancel task notifications:', err);
  }
}

export interface NativeTestNotificationResult {
  ok: boolean;
  mode: 'immediate' | 'scheduled' | 'denied' | 'error';
  error?: string;
}

const FOCUS_COMPLETE_NOTIFICATION_ID = 900_000_101;

export async function scheduleFocusCompleteNotification(
  taskTitle: string,
  endAt: Date,
  settings: ReminderSettings
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;
    await ensureAndroidReminderChannels();

    const channelId = resolveAndroidChannelId(settings);
    const bodyText = `Your ${taskTitle} focus session is complete!`;

    await LocalNotifications.cancel({
      notifications: [{ id: FOCUS_COMPLETE_NOTIFICATION_ID }],
    }).catch(() => undefined);

    await LocalNotifications.schedule({
      notifications: [
        {
          id: FOCUS_COMPLETE_NOTIFICATION_ID,
          title: `${taskTitle} — Focus Complete`,
          body: bodyText,
          largeBody: bodyText,
          summaryText: 'Focus Timer',
          smallIcon: 'ic_stat_disciplinex',
          iconColor: '#6366F1',
          autoCancel: true,
          channelId,
          schedule: { at: endAt, allowWhileIdle: true },
          extra: { type: 'focus_complete', taskTitle },
        },
      ],
    });
  } catch (err) {
    console.error('Failed to schedule native focus completion notification:', err);
  }
}

export async function cancelFocusCompleteNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: FOCUS_COMPLETE_NOTIFICATION_ID }],
    });
  } catch {
    // Ignore cancel errors if notification already fired
  }
}

export async function scheduleNativeTestNotification(
  type: 'start' | 'end',
  task: DisciplineTask,
  dateKey: string,
  settings: ReminderSettings,
  delaySeconds = 0
): Promise<NativeTestNotificationResult> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, mode: 'error', error: 'Not running on native Android/iOS.' };
  }
  try {
    let perm = await LocalNotifications.checkPermissions();
    const alreadyAskedOnce =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(NOTIF_PERMISSION_ASKED_KEY) === '1';
    if (perm.display !== 'granted' && !alreadyAskedOnce) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(NOTIF_PERMISSION_ASKED_KEY, '1');
      }
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return {
        ok: false,
        mode: 'denied',
        error: 'Notification permission denied on Android. Enable it in Settings or App Info.',
      };
    }

    await ensureAndroidReminderChannels();
    await registerNotificationActionTypes();

    const channelId = resolveAndroidChannelId(settings, task.priority);
    const id = hashToNotificationId(`test_${type}_${Date.now()}`);
    const bodyText =
      type === 'start'
        ? `Your ${task.title} (${task.startTime}) has started. Stay focused!`
        : `Did you complete your ${task.title}? Tap YES or NO.`;

    let useScheduledDelay = delaySeconds > 0;
    if (useScheduledDelay && Capacitor.getPlatform() === 'android') {
      try {
        const exact = await LocalNotifications.checkExactNotificationSetting();
        if (exact.exact_alarm !== 'granted') {
          // Without exact alarm permission on Android 12+, inexact AlarmManager can defer by minutes;
          // notify immediately into the system tray when immediate feedback is needed unless exact is granted
          useScheduledDelay = false;
        }
      } catch {
        // Keep requested schedule
      }
    }

    const baseNotification: LocalNotificationSchema = {
      id,
      title: type === 'start' ? `${task.title} — Starting` : `${task.title} — Check-In`,
      body: bodyText,
      largeBody: bodyText,
      summaryText: task.category || 'DISCIPLINEX AI',
      smallIcon: 'ic_stat_disciplinex',
      iconColor: '#6366F1',
      autoCancel: true,
      channelId,
      ...(type === 'end' ? { actionTypeId: TASK_COMPLETION_ACTION_TYPE_ID } : {}),
      ...(useScheduledDelay
        ? {
            schedule: {
              at: new Date(Date.now() + Math.max(1, delaySeconds) * 1000),
              allowWhileIdle: true,
            },
          }
        : {}),
      extra: { taskId: task.id, type, dateKey, isTest: true },
    };

    await LocalNotifications.schedule({
      notifications: [baseNotification],
    });
    return { ok: true, mode: useScheduledDelay ? 'scheduled' : 'immediate' };
  } catch (err) {
    console.error('Failed to schedule native test notification:', err);
    return {
      ok: false,
      mode: 'error',
      error: err instanceof Error ? err.message : 'Unable to post Android notification.',
    };
  }
}

// Serialize native schedule sync calls to prevent cancel/schedule races across rapid edits/resumes
let nativeSyncQueue: Promise<void> = Promise.resolve();

export function syncAllNativeTaskNotifications(
  tasks: DisciplineTask[],
  settings: ReminderSettings
): Promise<boolean> {
  let scheduledOk = false;

  const runSync = async () => {
    if (!Capacitor.isNativePlatform()) return;

    try {
      await ensureAndroidReminderChannels();
      await registerNotificationActionTypes();

      const defaultChannelId = resolveAndroidChannelId(settings);

      // Always remove previously scheduled timetable reminders before checking
      // delivery permissions. This prevents old ordinary reminders firing after
      // the user switches the global setting to Alarm Mode.
      const pending = await LocalNotifications.getPending();
      const pendingTaskIds = pending.notifications
        .filter((n) => n.id !== FOCUS_COMPLETE_NOTIFICATION_ID)
        .map((n) => ({ id: n.id }));
      if (pendingTaskIds.length > 0) {
        await LocalNotifications.cancel({
          notifications: pendingTaskIds,
        });
      }

      // Alarm Mode is only active when Android confirms exact-alarm access.
      // Never silently fall back to ordinary/inexact timetable reminders.
      if (settings.alarmModeEnabled && Capacitor.getPlatform() === 'android') {
        const exact = await LocalNotifications.checkExactNotificationSetting();
        if (exact.exact_alarm !== 'granted') {
          scheduledOk = false;
          return;
        }
      }

      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        scheduledOk = false;
        return;
      }

      if (!settings.startReminderEnabled && !settings.endReminderEnabled) {
        scheduledOk = true;
        return;
      }

      const notifications: LocalNotificationSchema[] = [];
      const seenIds = new Set<number>();
      const pushUnique = (item: LocalNotificationSchema) => {
        if (seenIds.has(item.id)) return;
        seenIds.add(item.id);
        notifications.push(item);
      };

      for (const task of tasks) {
        // Reminder delivery is controlled globally; legacy per-task flags no longer opt out.
        if (task.paused) continue;

        const channelId = task.priority
          ? resolveAndroidChannelId(settings, task.priority)
          : defaultChannelId;

        const startSlot = computeAdjustedStartSlot(task.startTime, settings.leadMinutes);
        const endHM = buildEndHourMinute(task.endTime);

        if (task.repeatOption === 'once' && task.specificDate) {
          const [year, month, day] = task.specificDate.split('-').map(Number);
          const rawStartHM = buildEndHourMinute(task.startTime);
          const baseStartDate = new Date(
            year,
            (month || 1) - 1,
            day || 1,
            rawStartHM.hour,
            rawStartHM.minute,
            0
          );
          const startDate = new Date(
            baseStartDate.getTime() - Math.max(0, settings.leadMinutes) * 60_000
          );
          const endDate = new Date(year, (month || 1) - 1, day || 1, endHM.hour, endHM.minute, 0);
          const now = new Date();

          if (settings.startReminderEnabled && startDate > now) {
            const startBody = `Your ${task.title} (${task.startTime}–${task.endTime}) has started. Stay focused!`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_once_start`),
              title: `${task.title} — Starting`,
              body: startBody,
              largeBody: startBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              schedule: { at: startDate, allowWhileIdle: true },
              extra: { taskId: task.id, type: 'start', dateKey: task.specificDate },
            });
          }

          if (settings.endReminderEnabled && endDate > now) {
            const endBody = `Did you complete your ${task.title}? Tap YES or NO.`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_once_end`),
              title: `${task.title} — Check-In`,
              body: endBody,
              largeBody: endBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              actionTypeId: TASK_COMPLETION_ACTION_TYPE_ID,
              schedule: { at: endDate, allowWhileIdle: true },
              extra: { taskId: task.id, type: 'end', dateKey: task.specificDate },
            });
          }
          continue;
        }

        const uniqueDays = Array.from(
          new Set(task.daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
        );

        // Optimize daily 7-day tasks into 2 daily repeating alarms instead of 14 per-weekday alarms
        if (uniqueDays.length === 7 || task.repeatOption === 'daily') {
          if (settings.startReminderEnabled) {
            const startBody = `Your ${task.title} (${task.startTime}–${task.endTime}) has started. Stay focused!`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_daily_start`),
              title: `${task.title} — Starting`,
              body: startBody,
              largeBody: startBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              schedule: {
                on: {
                  hour: startSlot.hour,
                  minute: startSlot.minute,
                  second: 0,
                },
                allowWhileIdle: true,
              },
              extra: { taskId: task.id, type: 'start' },
            });
          }

          if (settings.endReminderEnabled) {
            const endBody = `Did you complete your ${task.title}? Tap YES or NO.`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_daily_end`),
              title: `${task.title} — Check-In`,
              body: endBody,
              largeBody: endBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              actionTypeId: TASK_COMPLETION_ACTION_TYPE_ID,
              schedule: {
                on: {
                  hour: endHM.hour,
                  minute: endHM.minute,
                  second: 0,
                },
                allowWhileIdle: true,
              },
              extra: { taskId: task.id, type: 'end' },
            });
          }
          continue;
        }

        for (const dow of uniqueDays) {
          if (settings.startReminderEnabled) {
            // Shift weekday backwards if lead time wrapped past midnight into the prior evening
            const shiftedDow = startSlot.dayShift === -1 ? (dow + 6) % 7 : dow;
            const capStartWeekday = shiftedDow + 1; // Capacitor weekday: 1 = Sunday ... 7 = Saturday
            const startBody = `Your ${task.title} (${task.startTime}–${task.endTime}) has started. Stay focused!`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_day${dow}_start`),
              title: `${task.title} — Starting`,
              body: startBody,
              largeBody: startBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              schedule: {
                on: {
                  weekday: capStartWeekday,
                  hour: startSlot.hour,
                  minute: startSlot.minute,
                  second: 0,
                },
                allowWhileIdle: true,
              },
              extra: { taskId: task.id, type: 'start' },
            });
          }

          if (settings.endReminderEnabled) {
            const capEndWeekday = dow + 1;
            const endBody = `Did you complete your ${task.title}? Tap YES or NO.`;
            pushUnique({
              id: hashToNotificationId(`${task.id}_day${dow}_end`),
              title: `${task.title} — Check-In`,
              body: endBody,
              largeBody: endBody,
              summaryText: task.category || 'DISCIPLINEX AI',
              smallIcon: 'ic_stat_disciplinex',
              iconColor: '#6366F1',
              autoCancel: true,
              channelId,
              actionTypeId: TASK_COMPLETION_ACTION_TYPE_ID,
              schedule: {
                on: {
                  weekday: capEndWeekday,
                  hour: endHM.hour,
                  minute: endHM.minute,
                  second: 0,
                },
                allowWhileIdle: true,
              },
              extra: { taskId: task.id, type: 'end' },
            });
          }
        }
      }

      if (notifications.length > 0) {
        const options: ScheduleOptions = { notifications };
        await LocalNotifications.schedule(options);
      }
      scheduledOk = true;
    } catch (err) {
      console.error('Error syncing Capacitor local notifications:', err);
      scheduledOk = false;
    }
  };

  nativeSyncQueue = nativeSyncQueue.then(runSync, runSync);
  return nativeSyncQueue.then(() => scheduledOk);
}

export function attachNativeNotificationListeners(
  onAction: (payload: NotificationActionPayload) => void,
  onResumeSync: () => void,
  onReceivedForeground?: (payload: ReceivedNotificationPayload) => void
): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let removed = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];

  LocalNotifications.addListener('localNotificationActionPerformed', (event: ActionPerformed) => {
    const extra = event.notification.extra as
      | { taskId?: string; type?: 'start' | 'end'; dateKey?: string }
      | undefined;
    if (!extra?.taskId) return;
    const actionId =
      event.actionId === 'YES' ? 'YES' : event.actionId === 'NO' ? 'NO' : 'tap';
    onAction({
      taskId: extra.taskId,
      type: extra.type || 'end',
      actionId,
      dateKey: extra.dateKey,
    });
  }).then((h) => {
    if (removed) void h.remove();
    else handles.push(h);
  });

  if (onReceivedForeground) {
    LocalNotifications.addListener('localNotificationReceived', (notification) => {
      const extra = notification.extra as
        | { taskId?: string; type?: 'start' | 'end'; dateKey?: string }
        | undefined;
      if (!extra?.taskId) return;
      onReceivedForeground({
        taskId: extra.taskId,
        type: extra.type || 'end',
        dateKey: extra.dateKey,
      });
    }).then((h) => {
      if (removed) void h.remove();
      else handles.push(h);
    });
  }

  CapApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      onResumeSync();
    }
  }).then((h) => {
    if (removed) void h.remove();
    else handles.push(h);
  });

  return () => {
    removed = true;
    for (const h of handles) {
      void h.remove();
    }
  };
}

export interface WebNotificationResult {
  shown: boolean;
  via: 'service-worker' | 'window' | 'denied' | 'unsupported';
  reason?: string;
}

async function getActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    let existing = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!existing) {
      existing = await navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    if (existing?.active) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
    ]);
    return ready || existing || null;
  } catch {
    return null;
  }
}

export async function showWebNotification(
  title: string,
  body: string,
  tag: string,
  onClick?: () => void,
  options?: {
    taskId?: string;
    type?: 'start' | 'end';
    dateKey?: string;
    withActions?: boolean;
    silent?: boolean;
    vibrate?: boolean;
  }
): Promise<WebNotificationResult> {
  if (Capacitor.isNativePlatform()) {
    return { shown: false, via: 'unsupported', reason: 'Native platform uses Android AlarmManager.' };
  }
  if (typeof Notification === 'undefined') {
    return {
      shown: false,
      via: 'unsupported',
      reason: 'Browser Notification API is not supported in this view.',
    };
  }
  if (Notification.permission !== 'granted') {
    return {
      shown: false,
      via: 'denied',
      reason:
        Notification.permission === 'denied'
          ? 'Browser notification permission is blocked. Enable Notifications in site/browser settings (or open outside the preview iframe).'
          : 'Notification permission has not been granted yet.',
    };
  }

  try {
    const swReg = await getActiveServiceWorkerRegistration();
    if (swReg && typeof swReg.showNotification === 'function') {
      const notifOptions: NotificationOptions & {
        renotify?: boolean;
        vibrate?: number[];
        actions?: Array<{ action: string; title: string }>;
      } = {
        body,
        tag,
        requireInteraction: options?.type === 'end',
        renotify: true,
        silent: Boolean(options?.silent),
        ...(options?.vibrate === false ? {} : { vibrate: [200, 100, 200] }),
        data: {
          taskId: options?.taskId || '',
          type: options?.type || 'end',
          dateKey: options?.dateKey || '',
        },
        ...(options?.withActions
          ? {
              actions: [
                { action: 'YES', title: 'YES — Completed' },
                { action: 'NO', title: 'NO — Missed' },
              ],
            }
          : {}),
      };
      await swReg.showNotification(title, notifOptions);
      return { shown: true, via: 'service-worker' };
    }
  } catch {
    // Fall back to direct Notification constructor below when supported
  }

  try {
    const notif = new Notification(title, {
      body,
      tag,
      requireInteraction: options?.type === 'end',
      silent: Boolean(options?.silent),
    });
    if (onClick) {
      notif.onclick = () => {
        window.focus();
        onClick();
        notif.close();
      };
    }
    return { shown: true, via: 'window' };
  } catch (err) {
    return {
      shown: false,
      via: 'unsupported',
      reason:
        err instanceof Error && err.message
          ? `Browser blocked notification (${err.message}). Open the app in its own browser tab or Android APK to see system tray notifications.`
          : 'This embedded browser view blocks OS notifications. Open in a dedicated browser tab or Android APK.',
    };
  }
}
