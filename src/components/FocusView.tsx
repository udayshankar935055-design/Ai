import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Flame,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { DEFAULT_REMINDER_SETTINGS, useAuth } from '../context/AuthContext';
import { useDiscipline } from '../context/DisciplineContext';
import { DisciplineTask, FocusMode } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  TASK_CATEGORIES,
  TASK_COLOR_PALETTE,
  addDays,
  computeHabitStreak,
  formatDurationMinutes,
  formatTime12h,
  getHabitWeeklyCount,
  getTasksForDate,
  timeToMinutes,
  toDateKey,
} from '../utils/disciplineEngine';
import {
  cancelFocusCompleteNotification,
  playReminderChime,
  scheduleFocusCompleteNotification,
  showWebNotification,
} from '../services/notificationService';
import { ProgressRing } from './ProgressRing';

type FocusSubTab = 'timer' | 'habits' | 'history';

interface FocusViewProps {
  initialTask?: DisciplineTask | null;
}

const MODE_PRESETS: Array<{ id: FocusMode; label: string; minutes: number; desc: string }> = [
  { id: 'pomodoro', label: 'Pomodoro 25m', minutes: 25, desc: 'Classic 25-min focus sprint' },
  { id: 'deep_work', label: 'Deep Work 50m', minutes: 50, desc: 'Extended uninterrupted study block' },
  { id: 'custom', label: 'Quick 15m', minutes: 15, desc: 'Low-friction starter sprint' },
];

export const FocusView: React.FC<FocusViewProps> = ({ initialTask }) => {
  const { profile } = useAuth();
  const {
    tasks,
    completions,
    focusSessions,
    habits,
    habitLogs,
    logFocusSession,
    recordTaskOutcome,
    addHabit,
    toggleHabitArchive,
    deleteHabit,
    toggleHabitLog,
  } = useDiscipline();

  const [subTab, setSubTab] = useState<FocusSubTab>('timer');
  const [mode, setMode] = useState<FocusMode>(initialTask ? 'task_block' : 'pomodoro');
  const [selectedTaskId, setSelectedTaskId] = useState<string>(initialTask?.id || '');
  const [plannedMinutes, setPlannedMinutes] = useState<number>(() => {
    if (initialTask) {
      return Math.max(5, Math.min(180, timeToMinutes(initialTask.endTime) - timeToMinutes(initialTask.startTime)));
    }
    return 25;
  });
  const [remainingSeconds, setRemainingSeconds] = useState<number>(plannedMinutes * 60);
  const [running, setRunning] = useState<boolean>(false);
  const [ambientOn, setAmbientOn] = useState<boolean>(false);
  const [sessionCompletedBanner, setSessionCompletedBanner] = useState<string>('');
  const [showArchivedHabits, setShowArchivedHabits] = useState<boolean>(false);

  // Habit creation form
  const [habitTitle, setHabitTitle] = useState('');
  const [habitCategory, setHabitCategory] = useState('Personal');
  const [habitTarget, setHabitTarget] = useState(5);
  const [habitColor, setHabitColor] = useState<string>('#10B981');
  const [savingHabit, setSavingHabit] = useState(false);

  const endEpochRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  runningRef.current = running;
  const audioCtxRef = useRef<AudioContext | null>(null);
  const noiseNodeRef = useRef<AudioBufferSourceNode | null>(null);

  const todayKey = toDateKey(new Date());
  const todayTasks = useMemo(() => getTasksForDate(tasks, todayKey), [tasks, todayKey]);
  const activeTasks = useMemo(() => tasks.filter((t) => !t.paused), [tasks]);
  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) || null,
    [tasks, selectedTaskId]
  );

  // Sync when launched from a specific task row
  useEffect(() => {
    if (!initialTask) return;
    const duration = Math.max(
      5,
      Math.min(180, timeToMinutes(initialTask.endTime) - timeToMinutes(initialTask.startTime))
    );
    setSubTab('timer');
    setMode('task_block');
    setSelectedTaskId(initialTask.id);
    setPlannedMinutes(duration);
    setRemainingSeconds(duration * 60);
    setRunning(false);
    endEpochRef.current = null;
  }, [initialTask]);

  // Stop ambient noise on unmount or toggle off
  const stopAmbientNoise = () => {
    try {
      noiseNodeRef.current?.stop();
      noiseNodeRef.current?.disconnect();
      noiseNodeRef.current = null;
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
      audioCtxRef.current = null;
    } catch {
      // Ignore Web Audio cleanup errors
    }
  };

  useEffect(() => {
    if (!ambientOn || !running) {
      stopAmbientNoise();
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = output[i];
        output[i] *= 1.8; // Gentle brown noise warmth
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;

      const gain = ctx.createGain();
      gain.gain.value = 0.08;

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(0);
      noiseNodeRef.current = noise;
    } catch {
      // Web Audio blocked or unavailable
    }

    return () => {
      stopAmbientNoise();
    };
  }, [ambientOn, running]);

  const finishAndRecordSession = async (completedMinsOverride?: number) => {
    setRunning(false);
    endEpochRef.current = null;
    void cancelFocusCompleteNotification();
    const elapsedSeconds = plannedMinutes * 60 - remainingSeconds;
    const completedMins =
      completedMinsOverride ??
      Math.max(1, Math.round(elapsedSeconds / 60) || plannedMinutes);

    const activeSettings = profile?.reminderSettings || DEFAULT_REMINDER_SETTINGS;
    playReminderChime(activeSettings.soundEnabled, activeSettings.soundTone || 'chime');

    const sessionTitle = selectedTask ? selectedTask.title : `${mode === 'deep_work' ? 'Deep Work' : 'Pomodoro'} Focus`;

    if (!Capacitor.isNativePlatform() && typeof completedMinsOverride === 'number') {
      void showWebNotification(
        `${sessionTitle} — Focus Complete`,
        `Great discipline! You completed ${completedMins} minutes of focus.`,
        `focus_done_${Date.now()}`,
        undefined,
        {
          taskId: selectedTask?.id || '',
          type: 'start',
          dateKey: todayKey,
          silent: !activeSettings.soundEnabled,
          vibrate: activeSettings.vibrationEnabled,
        }
      );
    }

    await logFocusSession({
      taskId: selectedTask?.id || '',
      taskTitle: sessionTitle,
      mode,
      plannedMinutes,
      completedMinutes: completedMins,
    });

    setSessionCompletedBanner(
      `Logged ${completedMins} min focus session${selectedTask ? ` for "${selectedTask.title}"` : ''}.`
    );
    setRemainingSeconds(plannedMinutes * 60);
  };

  // Accurate epoch-based countdown loop + native background completion alarm
  useEffect(() => {
    if (!running) {
      void cancelFocusCompleteNotification();
      return;
    }
    const endAtMs = Date.now() + remainingSeconds * 1000;
    endEpochRef.current = endAtMs;

    const sessionTitle = selectedTask
      ? selectedTask.title
      : `${mode === 'deep_work' ? 'Deep Work' : 'Pomodoro'} Focus`;
    void scheduleFocusCompleteNotification(
      sessionTitle,
      new Date(endAtMs),
      profile?.reminderSettings || DEFAULT_REMINDER_SETTINGS
    );

    const id = window.setInterval(() => {
      if (!endEpochRef.current) return;
      const diffSec = Math.max(0, Math.ceil((endEpochRef.current - Date.now()) / 1000));
      setRemainingSeconds(diffSec);
      if (diffSec <= 0) {
        window.clearInterval(id);
        void finishAndRecordSession(plannedMinutes);
      }
    }, 500);

    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  useEffect(() => {
    return () => {
      if (runningRef.current) {
        void cancelFocusCompleteNotification();
      }
    };
  }, []);

  const selectPreset = (presetMode: FocusMode, mins: number) => {
    setRunning(false);
    endEpochRef.current = null;
    void cancelFocusCompleteNotification();
    setMode(presetMode);
    setPlannedMinutes(mins);
    setRemainingSeconds(mins * 60);
    setSessionCompletedBanner('');
  };

  const handleSelectTask = (taskId: string) => {
    setSelectedTaskId(taskId);
    const found = tasks.find((t) => t.id === taskId);
    if (found) {
      const duration = Math.max(
        5,
        Math.min(180, timeToMinutes(found.endTime) - timeToMinutes(found.startTime))
      );
      selectPreset('task_block', duration);
    }
  };

  const totalSeconds = plannedMinutes * 60;
  const elapsedPct =
    totalSeconds > 0
      ? Math.min(100, Math.max(0, Math.round(((totalSeconds - remainingSeconds) / totalSeconds) * 100)))
      : 0;

  const minsDisplay = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const secsDisplay = String(remainingSeconds % 60).padStart(2, '0');

  const todayFocusMinutes = useMemo(
    () =>
      focusSessions
        .filter((s) => s.dateKey === todayKey)
        .reduce((sum, s) => sum + s.completedMinutes, 0),
    [focusSessions, todayKey]
  );

  // Rolling 7 days for habit matrix
  const rollingSevenDays = useMemo(() => {
    const base = new Date(`${todayKey}T12:00:00`);
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(base, i - 6);
      return {
        dateKey: toDateKey(d),
        shortLabel: DAY_NAMES_SHORT[d.getDay()],
        dayNum: d.getDate(),
      };
    });
  }, [todayKey]);

  const visibleHabits = useMemo(
    () => habits.filter((h) => (showArchivedHabits ? h.archived : !h.archived)),
    [habits, showArchivedHabits]
  );

  const habitLogSet = useMemo(() => {
    const set = new Set<string>();
    for (const log of habitLogs) {
      if (log.completed) set.add(`${log.dateKey}_${log.habitId}`);
    }
    return set;
  }, [habitLogs]);

  const handleCreateHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!habitTitle.trim()) return;
    setSavingHabit(true);
    try {
      await addHabit({
        title: habitTitle.trim(),
        category: habitCategory,
        targetDaysPerWeek: habitTarget,
        color: habitColor,
      });
      setHabitTitle('');
    } finally {
      setSavingHabit(false);
    }
  };

  const selectedTaskCompletedToday =
    selectedTask &&
    completions.some(
      (c) => c.dateKey === todayKey && c.taskId === selectedTask.id && c.status === 'completed'
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Focus Timer &amp; Habit Tracker
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Run Pomodoro or Deep Work sessions linked to your timetable and track daily micro-habits
          </p>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 px-4 py-2.5">
          <Timer className="w-4 h-4 text-indigo-500" />
          <div className="text-xs">
            <span className="text-slate-500 dark:text-slate-400">Focused today: </span>
            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {formatDurationMinutes(todayFocusMinutes)}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-md">
        {(
          [
            { id: 'timer', label: 'Focus & Pomodoro' },
            { id: 'habits', label: `Habits (${habits.filter((h) => !h.archived).length})` },
            { id: 'history', label: `Session Log (${focusSessions.length})` },
          ] as Array<{ id: FocusSubTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === item.id
                ? 'bg-white dark:bg-gradient-to-r dark:from-indigo-600 dark:to-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* FOCUS & POMODORO TIMER */}
      {subTab === 'timer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 sm:p-8 flex flex-col items-center justify-center space-y-6">
            {sessionCompletedBanner && (
              <div className="w-full rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-600 dark:text-emerald-300 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {sessionCompletedBanner}
                </span>
                {selectedTask && !selectedTaskCompletedToday && (
                  <button
                    type="button"
                    onClick={() =>
                      void recordTaskOutcome({
                        task: selectedTask,
                        dateKey: todayKey,
                        status: 'completed',
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Mark Task Done
                  </button>
                )}
              </div>
            )}

            {/* Mode Presets */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {MODE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectPreset(preset.id, preset.minutes)}
                  className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    mode === preset.id
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              {selectedTask && (
                <button
                  type="button"
                  onClick={() =>
                    selectPreset(
                      'task_block',
                      Math.max(
                        5,
                        Math.min(180, timeToMinutes(selectedTask.endTime) - timeToMinutes(selectedTask.startTime))
                      )
                    )
                  }
                  className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'task_block'
                      ? 'bg-violet-600 text-white border-violet-500'
                      : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Task Duration
                </button>
              )}
            </div>

            {/* Countdown Ring */}
            <div className="py-2">
              <ProgressRing
                value={elapsedPct}
                size={210}
                strokeWidth={12}
                label={`${minsDisplay}:${secsDisplay}`}
                sublabel={selectedTask ? selectedTask.title.slice(0, 18) : 'Focus Sprint'}
              />
            </div>

            {/* Controls */}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSessionCompletedBanner('');
                  setRunning((r) => !r);
                }}
                className="min-h-[46px] px-7 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-95 cursor-pointer"
              >
                {running ? (
                  <>
                    <Pause className="w-4 h-4" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    {remainingSeconds < plannedMinutes * 60 ? 'Resume' : 'Start Focus'}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setRunning(false);
                  endEpochRef.current = null;
                  setRemainingSeconds(plannedMinutes * 60);
                }}
                className="min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Reset
              </button>

              {remainingSeconds < plannedMinutes * 60 && (
                <button
                  type="button"
                  onClick={() => void finishAndRecordSession()}
                  className="min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Finish &amp; Log
                </button>
              )}
            </div>

            {/* Ambient Focus Soundscape Toggle */}
            <button
              type="button"
              onClick={() => setAmbientOn((v) => !v)}
              className={`min-h-[38px] px-4 rounded-xl border text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
                ambientOn
                  ? 'bg-indigo-500/10 border-indigo-500/40 text-indigo-600 dark:text-indigo-300'
                  : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              {ambientOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {ambientOn ? 'Warm Focus Soundscape On' : 'Enable Focus Soundscape'}
            </button>
          </div>

          {/* Right Panel: Link Task & Custom Duration */}
          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Link to Timetable Task
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Attach this timer to an active task so your focus minutes and completion stay connected.
              </p>

              <select
                value={selectedTaskId}
                onChange={(e) => handleSelectTask(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">Free Focus Session (No linked task)</option>
                {activeTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({formatTime12h(t.startTime)} – {formatTime12h(t.endTime)})
                  </option>
                ))}
              </select>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Custom Timer Length (Minutes)
                </label>
                <div className="flex items-center gap-2">
                  {[25, 45, 60, 90].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => selectPreset('custom', m)}
                      className={`flex-1 min-h-[38px] rounded-xl border text-xs font-mono font-semibold cursor-pointer ${
                        plannedMinutes === m
                          ? 'bg-indigo-600/15 border-indigo-500 text-indigo-600 dark:text-indigo-300'
                          : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-3">
              <h2 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                Today&apos;s Scheduled Tasks ({todayTasks.length})
              </h2>
              {todayTasks.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No tasks scheduled today. Use Free Focus mode above anytime.
                </p>
              ) : (
                <div className="space-y-2">
                  {todayTasks.slice(0, 5).map((t) => {
                    const active = selectedTaskId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleSelectTask(t.id)}
                        className={`w-full text-left rounded-xl border p-3 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-indigo-500/10 border-indigo-500/40'
                            : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-indigo-500/30'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {t.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatTime12h(t.startTime)} – {formatTime12h(t.endTime)}
                          </p>
                        </div>
                        <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
                          {active ? 'Linked' : 'Load'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* HABIT TRACKER */}
      {subTab === 'habits' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateHabit}
            className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 sm:p-6 space-y-4"
          >
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
              Add Daily Discipline Habit
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="text"
                required
                maxLength={80}
                value={habitTitle}
                onChange={(e) => setHabitTitle(e.target.value)}
                placeholder="e.g., 30 min Reading, No Phone Before 8 AM, Hydrate 2L"
                className="sm:col-span-5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
              <select
                value={habitCategory}
                onChange={(e) => setHabitCategory(e.target.value)}
                className="sm:col-span-3 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={habitTarget}
                onChange={(e) => setHabitTarget(Number(e.target.value))}
                className="sm:col-span-2 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {[3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {n} days/wk
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={savingHabit || !habitTitle.trim()}
                className="sm:col-span-2 min-h-[44px] rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Habit
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">Color:</span>
              {TASK_COLOR_PALETTE.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  onClick={() => setHabitColor(swatch.value)}
                  aria-label={swatch.label}
                  className={`w-6 h-6 rounded-lg cursor-pointer ${
                    habitColor === swatch.value ? 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-[#0D1428]' : ''
                  }`}
                  style={{ backgroundColor: swatch.value }}
                />
              ))}
            </div>
          </form>

          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
              {showArchivedHabits ? 'Archived Habits' : '7-Day Habit Check-In Grid'}
            </h2>
            <button
              type="button"
              onClick={() => setShowArchivedHabits((v) => !v)}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {showArchivedHabits ? 'View Active Habits' : 'View Archived'}
            </button>
          </div>

          {visibleHabits.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {showArchivedHabits ? 'No archived habits' : 'No habits created yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Track unscheduled daily habits like reading, sleep hygiene, hydration, or zero-distraction mornings.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleHabits.map((habit) => {
                const streak = computeHabitStreak(habit.id, habitLogs, todayKey);
                const weekDone = getHabitWeeklyCount(habit.id, habitLogs);

                return (
                  <div
                    key={habit.id}
                    className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full mt-1.5 shrink-0"
                        style={{ backgroundColor: habit.color }}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold font-display text-slate-900 dark:text-white">
                          {habit.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 flex items-center gap-2 flex-wrap">
                          <span>{habit.category}</span>
                          <span>·</span>
                          <span>
                            {weekDone}/{habit.targetDaysPerWeek} this week
                          </span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                            <Flame className="w-3.5 h-3.5" />
                            {streak}d streak
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 flex-wrap">
                      <div className="grid grid-cols-7 gap-1.5">
                        {rollingSevenDays.map((day) => {
                          const done = habitLogSet.has(`${day.dateKey}_${habit.id}`);
                          const isToday = day.dateKey === todayKey;
                          return (
                            <button
                              key={day.dateKey}
                              type="button"
                              onClick={() => void toggleHabitLog(habit.id, day.dateKey)}
                              title={`${day.dateKey}: ${done ? 'Completed' : 'Mark complete'}`}
                              className={`w-10 h-11 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                                done
                                  ? 'bg-emerald-600 border-emerald-500 text-white'
                                  : isToday
                                    ? 'bg-indigo-500/10 border-indigo-500/40 text-slate-700 dark:text-slate-200'
                                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <span className="text-[10px] leading-none">{day.shortLabel}</span>
                              {done ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <span className="text-[10px] font-mono tabular-nums">{day.dayNum}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void toggleHabitArchive(habit)}
                          aria-label={habit.archived ? 'Restore habit' : 'Archive habit'}
                          className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-indigo-500 flex items-center justify-center cursor-pointer"
                        >
                          <Archive className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteHabit(habit)}
                          aria-label={`Delete ${habit.title}`}
                          className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* FOCUS SESSION HISTORY */}
      {subTab === 'history' && (
        <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
          <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
            Completed Focus Sessions
          </h2>
          {focusSessions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              No focus sessions recorded yet. Start a Pomodoro or Deep Work block in the timer tab to log real focus time.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {focusSessions.slice(0, 40).map((session) => (
                <div
                  key={session.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {session.taskTitle}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {session.dateKey} · {session.mode.replace('_', ' ')} ·{' '}
                      {new Date(session.completedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    +{session.completedMinutes} min focused
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
