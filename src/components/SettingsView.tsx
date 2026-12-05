import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Bell,
  CheckCircle2,
  Database,
  Download,
  LogOut,
  Mic,
  Moon,
  Shield,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User as UserIcon,
  Vibrate,
  Volume2,
} from 'lucide-react';
import { DEFAULT_REMINDER_SETTINGS, useAuth } from '../context/AuthContext';
import { useDiscipline } from '../context/DisciplineContext';
import { useTheme } from '../context/ThemeContext';
import {
  NotificationPermissionReport,
  getNotificationPermissionReport,
  previewSoundTone,
  requestAppNotificationPermissions,
} from '../services/notificationService';
import { ReminderSettings, SoundTone } from '../types/discipline';
import { apiUrl, getApiAuthHeaders } from '../lib/api';
import { downloadTasksCsvExport } from '../utils/csvScheduleImport';
import {
  isSpeechSynthesisSupported,
  speakAssistantText,
  stopAssistantSpeech,
} from '../utils/speechUtils';
import {
  AutoListenTrigger,
  DEFAULT_VOICE_SETTINGS,
  VoicePersonality,
  useVoiceSettings,
} from '../utils/voiceSettings';

const SOUND_TONES: Array<{ id: SoundTone; label: string }> = [
  { id: 'chime', label: 'Balanced Chime' },
  { id: 'bell', label: 'Crisp Bell' },
  { id: 'pulse', label: 'Triple Pulse' },
  { id: 'gentle', label: 'Gentle Rise' },
];

const VOICE_PERSONALITIES: Array<{
  id: VoicePersonality;
  label: string;
  desc: string;
}> = [
  {
    id: 'concise_buddy',
    label: 'Quick Everyday Buddy',
    desc: 'Direct, friendly & crisp answers for any question',
  },
  {
    id: 'discipline_coach',
    label: 'Discipline Teacher',
    desc: 'Warm routine, streak & motivation mentor',
  },
  {
    id: 'study_strategist',
    label: 'Study Strategist',
    desc: 'Active recall, exam prep & focus blocks',
  },
  {
    id: 'habit_architect',
    label: 'Habit Architect',
    desc: 'Analytical schedule & bottleneck optimization',
  },
];

const AUTO_LISTEN_OPTIONS: Array<{
  id: AutoListenTrigger;
  label: string;
  desc: string;
}> = [
  {
    id: 'manual',
    label: 'Manual Tap Only',
    desc: 'Tap the voice orb each time you want to speak',
  },
  {
    id: 'after_reply',
    label: 'Auto-Listen After Reply',
    desc: 'Starts listening automatically after AI finishes speaking',
  },
  {
    id: 'on_open',
    label: 'Hands-Free on Open & Reply',
    desc: 'Listens right when Live Voice opens and after every answer',
  },
];

const SPEECH_RATE_PRESETS = [
  { value: 0.9, label: '0.9x Calm' },
  { value: 1.0, label: '1.0x Normal' },
  { value: 1.15, label: '1.15x Quick' },
  { value: 1.3, label: '1.3x Fast' },
];

interface SettingsViewProps {
  onOpenNotificationSetup?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onOpenNotificationSetup }) => {
  const { user, profile, isGuest, logout, updateUserProfile } = useAuth();
  const { theme, setTheme } = useTheme();
  const {
    tasks,
    resyncNativeNotifications,
    triggerTestReminder,
    clearGuestData,
    exportBackupJson,
    restoreBackupJson,
  } = useDiscipline();

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState(profile?.dailyGoalMinutes || 180);
  const [weeklyGoalTasks, setWeeklyGoalTasks] = useState(profile?.weeklyGoalTasks ?? 20);
  const [monthlyGoalTasks, setMonthlyGoalTasks] = useState(profile?.monthlyGoalTasks ?? 80);
  const [reminders, setReminders] = useState<ReminderSettings>(
    profile?.reminderSettings || DEFAULT_REMINDER_SETTINGS
  );
  const { settings: voiceSettings, updateSettings: updateVoiceSettings } = useVoiceSettings();
  const [testingVoice, setTestingVoice] = useState<'en' | 'hi' | null>(null);
  const [permReport, setPermReport] = useState<NotificationPermissionReport | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingReminders, setSavingReminders] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [apiKeys, setApiKeys] = useState<Array<{ id: string; name: string; prefix: string; createdAt: string | null; revoked: boolean }>>([]);
  const [isApiAdmin, setIsApiAdmin] = useState(false);
  const [apiKeyName, setApiKeyName] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [apiKeyBusy, setApiKeyBusy] = useState(false);
  const [apiKeyMessage, setApiKeyMessage] = useState('');
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      stopAssistantSpeech();
    };
  }, []);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setDailyGoalMinutes(profile.dailyGoalMinutes);
    setWeeklyGoalTasks(profile.weeklyGoalTasks ?? 20);
    setMonthlyGoalTasks(profile.monthlyGoalTasks ?? 80);
    setReminders({ ...DEFAULT_REMINDER_SETTINGS, ...profile.reminderSettings });
  }, [profile]);

  useEffect(() => {
    const refresh = () => {
      void getNotificationPermissionReport().then(setPermReport);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [tasks.length, reminders.startReminderEnabled, reminders.endReminderEnabled]);

  const loadApiKeys = async () => {
    if (!user || !user.emailVerified || isGuest) {
      setIsApiAdmin(false);
      setApiKeys([]);
      return;
    }
    try {
      const headers = await getApiAuthHeaders();
      const response = await fetch(apiUrl('/api/keys'), { headers });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to load API key settings.');
      setIsApiAdmin(Boolean(data.isAdmin));
      setApiKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch (error) {
      setApiKeyMessage(error instanceof Error ? error.message : 'API key settings unavailable.');
    }
  };

  useEffect(() => {
    void loadApiKeys();
  }, [user?.uid, user?.emailVerified, isGuest]);

  const handleCreateApiKey = async () => {
    if (!apiKeyName.trim()) {
      setApiKeyMessage('Enter a name for this key.');
      return;
    }
    setApiKeyBusy(true);
    setApiKeyMessage('');
    setNewApiKey('');
    try {
      const headers = await getApiAuthHeaders();
      const response = await fetch(apiUrl('/api/keys'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: apiKeyName.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.key) throw new Error(data.error || 'Could not create API key.');
      setNewApiKey(data.key);
      setApiKeyName('');
      await loadApiKeys();
    } catch (error) {
      setApiKeyMessage(error instanceof Error ? error.message : 'Could not create API key.');
    } finally {
      setApiKeyBusy(false);
    }
  };

  const handleRevokeApiKey = async (id: string) => {
    if (!window.confirm('Revoke this API key? Apps using it will stop working.')) return;
    setApiKeyBusy(true);
    setApiKeyMessage('');
    try {
      const headers = await getApiAuthHeaders();
      const response = await fetch(apiUrl(`/api/keys/${id}`), { method: 'DELETE', headers });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not revoke API key.');
      await loadApiKeys();
      setApiKeyMessage('API key revoked.');
    } catch (error) {
      setApiKeyMessage(error instanceof Error ? error.message : 'Could not revoke API key.');
    } finally {
      setApiKeyBusy(false);
    }
  };

  const showSaved = (msg: string) => {
    setErrorMsg('');
    setFeedback(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedback('');
    }, 3500);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setErrorMsg('');
    try {
      await updateUserProfile({
        displayName,
        dailyGoalMinutes,
        weeklyGoalTasks,
        monthlyGoalTasks,
        theme,
      });
      showSaved('Profile, goals & theme settings saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveReminders = async (next: ReminderSettings) => {
    setReminders(next);
    setSavingReminders(true);
    setErrorMsg('');
    try {
      await updateUserProfile({ reminderSettings: next });
      showSaved('Notification preferences updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update notification settings.');
    } finally {
      setSavingReminders(false);
    }
  };



  const handleRequestPermissions = async () => {
    const report = await requestAppNotificationPermissions();
    if (report.granted) {
      await resyncNativeNotifications();
      const refreshed = await getNotificationPermissionReport();
      setPermReport(refreshed);
      showSaved('Notification permissions enabled and system tray reminders synced.');
    } else {
      setPermReport(report);
      setErrorMsg('Notification permission was denied or blocked by your browser/device.');
    }
  };

  const handleTestNotification = async (type: 'start' | 'end', delaySeconds = 0) => {
    setErrorMsg('');
    const result = await triggerTestReminder(type, { delaySeconds });
    const updatedReport = await getNotificationPermissionReport();
    setPermReport(updatedReport);
    if (result.systemNotificationSent) {
      showSaved(result.message);
    } else {
      setFeedback('');
      setErrorMsg(result.message);
    }
  };

  const handleDownloadBackup = () => {
    const json = exportBackupJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `disciplinex_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 100);
    showSaved('Full JSON backup downloaded.');
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setRestoring(true);
    try {
      const text = await file.text();
      const result = await restoreBackupJson(text);
      showSaved(
        `Backup restored: ${result.tasksAdded} tasks, ${result.habitsAdded} habits, and ${result.sessionsAdded} focus sessions added.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not restore backup file.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
          Profile, Goals &amp; Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Manage your account, weekly/monthly goals, custom reminder tones, data backups, and Android APK conversion
        </p>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs font-medium text-emerald-600 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs font-medium text-rose-600 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Account Status Card */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center font-bold font-display text-lg shrink-0">
            {(profile?.displayName || 'S').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <p className="text-base font-bold font-display text-slate-900 dark:text-white">
              {profile?.displayName || 'Student'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isGuest
                ? 'Guest Mode (Local device only · Isolated from registered accounts)'
                : `${user?.email || profile?.email || ''} · Synced to Firebase`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {isGuest && (
            <button
              type="button"
              onClick={() => {
                clearGuestData();
                showSaved('Local guest data cleared.');
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-rose-500 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Guest Data
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[42px] px-4 rounded-xl bg-rose-600/10 hover:bg-rose-600/20 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            {isGuest ? 'Sign In / Switch Account' : 'Logout'}
          </button>
        </div>
      </div>

      {/* Owner-only developer API key controls */}
      {!isGuest && user?.emailVerified && isApiAdmin && (
        <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-500" />
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">Developer API Keys</h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Create keys for other apps to access DISCIPLINEX AI server endpoints. A key is shown only once; store it safely and never place it in a public app or website.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input value={apiKeyName} onChange={(e) => setApiKeyName(e.target.value)} maxLength={60}
              placeholder="Key name (e.g. My test app)"
              className="flex-1 min-h-[42px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white" />
            <button type="button" onClick={() => void handleCreateApiKey()} disabled={apiKeyBusy}
              className="min-h-[42px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-semibold disabled:opacity-50">
              {apiKeyBusy ? 'Please wait…' : 'Create API key'}
            </button>
          </div>
          {newApiKey && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Copy this key now — it will not be displayed again.</p>
              <code className="block break-all text-xs text-slate-800 dark:text-slate-100">{newApiKey}</code>
              <button type="button" onClick={() => void navigator.clipboard?.writeText(newApiKey)}
                className="min-h-[36px] px-3 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-semibold">Copy key</button>
            </div>
          )}
          {apiKeyMessage && <p className="text-xs text-amber-600 dark:text-amber-300">{apiKeyMessage}</p>}
          <div className="space-y-2">
            {apiKeys.map((key) => (
              <div key={key.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{key.name}</p>
                  <p className="text-[11px] text-slate-500 font-mono">{key.prefix}… {key.revoked ? '· Revoked' : '· Active'}</p>
                </div>
                {!key.revoked && <button type="button" disabled={apiKeyBusy} onClick={() => void handleRevokeApiKey(key.id)}
                  className="shrink-0 min-h-[34px] px-3 rounded-lg bg-rose-500/10 text-rose-600 text-xs font-semibold disabled:opacity-50">Revoke</button>}
              </div>
            ))}
            {apiKeys.length === 0 && <p className="text-xs text-slate-500">No developer API keys yet.</p>}
          </div>
        </div>
      )}

      {/* Edit Profile, Goals & Theme */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5"
      >
        <div className="flex items-center gap-2">
          <UserIcon className="w-4 h-4 text-indigo-500" />
          <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
            Profile, Discipline Goals &amp; Theme
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Daily Target Focus Minutes
            </label>
            <input
              type="number"
              min={15}
              max={960}
              value={dailyGoalMinutes}
              onChange={(e) => setDailyGoalMinutes(Number(e.target.value) || 60)}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Weekly Completed Tasks Goal
            </label>
            <input
              type="number"
              min={1}
              max={200}
              value={weeklyGoalTasks}
              onChange={(e) => setWeeklyGoalTasks(Number(e.target.value) || 20)}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Monthly Completed Tasks Goal
            </label>
            <input
              type="number"
              min={1}
              max={1000}
              value={monthlyGoalTasks}
              onChange={(e) => setMonthlyGoalTasks(Number(e.target.value) || 80)}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
            Appearance Theme
          </label>
          <div className="grid grid-cols-2 gap-3 max-w-sm">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`min-h-[44px] rounded-xl border px-4 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                theme === 'dark'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Moon className="w-4 h-4" />
              Dark Navy
            </button>
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`min-h-[44px] rounded-xl border px-4 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                theme === 'light'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Sun className="w-4 h-4" />
              Light Mode
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
        >
          {savingProfile ? 'Saving...' : 'Save Profile, Goals & Theme'}
        </button>
      </form>

      {/* Notification & Reminder Settings */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-indigo-500" />
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
              Start &amp; End Reminders
            </h2>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handleRequestPermissions()}
              className="min-h-[38px] px-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-xs font-semibold cursor-pointer"
            >
              {permReport?.granted
                ? `Notifications Enabled (${permReport.platform})`
                : 'Enable Notification Permission'}
            </button>
            {permReport?.platform === 'android' && (
              <>

                {typeof permReport.pendingCount === 'number' && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 px-2">
                    {permReport.pendingCount} scheduled reminders
                  </span>
                )}
              </>
            )}
            {onOpenNotificationSetup && (
              <button
                type="button"
                onClick={onOpenNotificationSetup}
                className="min-h-[38px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Phone Setup Guide
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Start Reminders</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Alert when a task starts
              </p>
            </div>
            <input
              type="checkbox"
              disabled={savingReminders}
              checked={reminders.startReminderEnabled}
              onChange={(e) =>
                void handleSaveReminders({
                  ...reminders,
                  startReminderEnabled: e.target.checked,
                })
              }
              className="w-5 h-5 accent-indigo-600 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                End Check-In (YES / NO)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ask if you finished at end time
              </p>
            </div>
            <input
              type="checkbox"
              disabled={savingReminders}
              checked={reminders.endReminderEnabled}
              onChange={(e) =>
                void handleSaveReminders({
                  ...reminders,
                  endReminderEnabled: e.target.checked,
                })
              }
              className="w-5 h-5 accent-indigo-600 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <Volume2 className="w-4 h-4 text-slate-400" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">Sound Chime</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Play chime when reminder fires
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              disabled={savingReminders}
              checked={reminders.soundEnabled}
              onChange={(e) =>
                void handleSaveReminders({
                  ...reminders,
                  soundEnabled: e.target.checked,
                })
              }
              className="w-5 h-5 accent-indigo-600 cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <Vibrate className="w-4 h-4 text-slate-400" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">Vibration Alert</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Vibrate device on Android notifications
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              disabled={savingReminders}
              checked={reminders.vibrationEnabled}
              onChange={(e) =>
                void handleSaveReminders({
                  ...reminders,
                  vibrationEnabled: e.target.checked,
                })
              }
              className="w-5 h-5 accent-indigo-600 cursor-pointer"
            />
          </label>

          <div className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                Early Lead Notice
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Minutes before start</p>
            </div>
            <select
              disabled={savingReminders}
              value={reminders.leadMinutes}
              onChange={(e) =>
                void handleSaveReminders({
                  ...reminders,
                  leadMinutes: Number(e.target.value),
                })
              }
              className="min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            >
              <option value={0}>0 min</option>
              <option value={5}>5 min</option>
              <option value={10}>10 min</option>
              <option value={15}>15 min</option>
            </select>
          </div>
        </div>

        {/* Custom Notification Sound Tone */}
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Notification Sound Tone
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose your preferred in-app &amp; focus completion chime tone
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              disabled={savingReminders}
              value={reminders.soundTone || 'chime'}
              onChange={(e) => {
                const tone = e.target.value as SoundTone;
                previewSoundTone(tone);
                void handleSaveReminders({ ...reminders, soundTone: tone });
              }}
              className="min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-900 dark:text-white"
            >
              {SOUND_TONES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => previewSoundTone(reminders.soundTone || 'chime')}
              className="min-h-[38px] px-3 rounded-lg bg-indigo-600/15 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-xs font-semibold cursor-pointer"
            >
              Preview
            </button>
          </div>
        </div>

        <div className="pt-2 flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => void handleTestNotification('start', 0)}
            className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Test Start Notification
          </button>
          <button
            type="button"
            onClick={() => void handleTestNotification('end', 0)}
            className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Test End YES / NO Check-In
          </button>
          {permReport?.platform === 'android' && (
            <button
              type="button"
              onClick={() => void handleTestNotification('end', 5)}
              className="min-h-[40px] px-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-300 cursor-pointer"
            >
              Test 5s Background / Lock Alert
            </button>
          )}
        </div>
      </div>

      {/* Live Voice Mode & AI Assistant Settings */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-indigo-500" />
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Live Voice Mode &amp; AI Assistant
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Customize voice personality, speaking speed, clarity language, and hands-free auto-listen triggers
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isSpeechSynthesisSupported() && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (testingVoice === 'en') {
                      stopAssistantSpeech();
                      setTestingVoice(null);
                      return;
                    }
                    speakAssistantText(
                      'Hello! Your English Live Voice assistant is active and ready for quick answers.',
                      {
                        rate: voiceSettings.speechRate,
                        lang: 'en-US',
                        onStart: () => setTestingVoice('en'),
                        onEnd: () => setTestingVoice((cur) => (cur === 'en' ? null : cur)),
                        onError: () => setTestingVoice((cur) => (cur === 'en' ? null : cur)),
                      }
                    );
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  {testingVoice === 'en' ? 'Stop' : 'Test English'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (testingVoice === 'hi') {
                      stopAssistantSpeech();
                      setTestingVoice(null);
                      return;
                    }
                    speakAssistantText(
                      'नमस्ते! अब आपकी Voice AI हिन्दी और अंग्रेज़ी दोनों में साफ़ जवाब देगी।',
                      {
                        rate: voiceSettings.speechRate,
                        lang: 'hi-IN',
                        onStart: () => setTestingVoice('hi'),
                        onEnd: () => setTestingVoice((cur) => (cur === 'hi' ? null : cur)),
                        onError: () => setTestingVoice((cur) => (cur === 'hi' ? null : cur)),
                      }
                    );
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  {testingVoice === 'hi' ? 'Stop' : 'Test Hindi (हिन्दी)'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                updateVoiceSettings(DEFAULT_VOICE_SETTINGS);
                showSaved('Voice assistant settings reset to quick defaults.');
              }}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Reset Defaults
            </button>
          </div>
        </div>

        {/* Personality */}
        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Voice Assistant Personality
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {VOICE_PERSONALITIES.map((p) => {
              const selected = voiceSettings.personality === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    updateVoiceSettings({ personality: p.id });
                    showSaved(`Voice personality set to ${p.label}.`);
                  }}
                  className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-indigo-600/12 border-indigo-500 text-slate-900 dark:text-white'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-500/40'
                  }`}
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <Sparkles className={`w-3.5 h-3.5 ${selected ? 'text-indigo-500' : 'text-slate-400'}`} />
                    {p.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{p.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Speech Rate */}
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Speech Rate</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Adjust how fast the assistant speaks replies aloud
              </p>
            </div>
            <span className="text-xs font-mono font-bold tabular-nums px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
              {voiceSettings.speechRate.toFixed(2).replace(/0$/, '')}x
            </span>
          </div>

          <input
            type="range"
            min={0.8}
            max={1.45}
            step={0.05}
            value={voiceSettings.speechRate}
            onChange={(e) => updateVoiceSettings({ speechRate: Number(e.target.value) })}
            aria-label="Speech Rate"
            className="w-full accent-indigo-600 cursor-pointer"
          />

          <div className="flex flex-wrap gap-2">
            {SPEECH_RATE_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                onClick={() => {
                  updateVoiceSettings({ speechRate: preset.value });
                  showSaved(`Speech rate set to ${preset.label}.`);
                }}
                className={`min-h-[32px] px-3 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  Math.abs(voiceSettings.speechRate - preset.value) < 0.03
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Automatic Listening Trigger */}
        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Automatic Listening Trigger (Live Voice Mode)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {AUTO_LISTEN_OPTIONS.map((opt) => {
              const selected = voiceSettings.autoListenTrigger === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    updateVoiceSettings({ autoListenTrigger: opt.id });
                    showSaved(`Listening trigger: ${opt.label}.`);
                  }}
                  className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-emerald-500/12 border-emerald-500 text-slate-900 dark:text-white'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-500/40'
                  }`}
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <AudioLines className={`w-3.5 h-3.5 ${selected ? 'text-emerald-500' : 'text-slate-400'}`} />
                    {opt.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Response Style, Language & Auto-Speak */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Answer Length</p>
            <select
              value={voiceSettings.responseStyle}
              onChange={(e) => {
                updateVoiceSettings({
                  responseStyle: e.target.value === 'balanced' ? 'balanced' : 'quick',
                });
                showSaved('Voice answer length updated.');
              }}
              className="w-full min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="quick">Quick (~1s, 1–2 sentences)</option>
              <option value="balanced">Balanced (2–4 sentences)</option>
            </select>
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Voice Language</p>
            <select
              value={voiceSettings.speechLang}
              onChange={(e) => {
                const lang = e.target.value as 'en-IN' | 'hi-IN' | 'en-US';
                updateVoiceSettings({ speechLang: lang });
                showSaved('Voice speech language updated.');
              }}
              className="w-full min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="en-IN">Both (English + Hindi Auto)</option>
              <option value="en-US">English Only</option>
              <option value="hi-IN">Hindi (हिन्दी Only)</option>
            </select>
          </div>

          <label className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">Auto-Speak</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Read replies aloud</p>
            </div>
            <input
              type="checkbox"
              checked={voiceSettings.autoSpeakReplies}
              onChange={(e) => {
                if (!e.target.checked) stopAssistantSpeech();
                updateVoiceSettings({ autoSpeakReplies: e.target.checked });
              }}
              className="w-5 h-5 accent-indigo-600 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Data Backup & Recovery */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-indigo-500" />
          <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
            Data Backup &amp; Recovery
          </h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Download a complete JSON snapshot of your timetable, completion history, habits, and focus sessions, or export your timetable as a CSV spreadsheet. Restoring adds missing records privately under your current account.
        </p>
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Full Backup (.json)
          </button>
          <button
            type="button"
            onClick={() => downloadTasksCsvExport(tasks)}
            disabled={tasks.length === 0}
            className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 disabled:opacity-45 cursor-pointer"
          >
            <Download className="w-4 h-4 text-indigo-500" />
            Export Timetable (.csv)
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleRestoreFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreInputRef.current?.click()}
            className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-emerald-500" />
            {restoring ? 'Restoring...' : 'Restore from JSON Backup'}
          </button>
        </div>
      </div>

      {/* About & Creator */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-indigo-500" />
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
              About DISCIPLINEX AI
            </h2>
          </div>
          <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
            v1.0.0
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Created &amp; Developed by <strong className="text-slate-900 dark:text-white">Uday Shankar</strong>. Designed for structured daily routines, background Android notifications, deep focus timers, and personal AI assistance.
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
          Package: com.disciplinex.ai
        </p>
      </div>

      {/* Privacy & Data Ownership */}
      <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-2">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-500" />
          <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
            Privacy &amp; Data Isolation
          </h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Your tasks, completion records, focus sessions, habits, and AI coaching conversations are stored privately under your own Firebase UID (<code className="font-mono">{profile?.uid || '—'}</code>) and protected by Firestore security rules. Guest mode data remains strictly local on this browser and never merges into registered accounts.
        </p>
      </div>
    </div>
  );
};
