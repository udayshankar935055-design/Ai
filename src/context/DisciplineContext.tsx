import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { apiUrl, isNativeBackendUnconfigured } from '../lib/api';
import { OperationType, db, handleFirestoreError } from '../lib/firebase';
import {
  ActiveReminderPrompt,
  CoachMessage,
  CompletionRecord,
  CompletionStatus,
  DailyActivity,
  DisciplineTask,
  FocusMode,
  FocusSession,
  Habit,
  HabitLog,
  RepeatOption,
  TaskPriority,
} from '../types/discipline';
import {
  RawAiScheduledTask,
  ResolvedAiScheduledTask,
  addDays,
  computeDayMetrics,
  computeHabitStreak,
  computeSnoozedTimes,
  computeStreaks,
  getHabitWeeklyCount,
  getTaskPriority,
  getTasksForDate,
  resolveNonConflictingAiScheduleInputs,
  timeToMinutes,
  toDateKey,
} from '../utils/disciplineEngine';
import {
  NOTIF_PERMISSION_ASKED_KEY,
  attachNativeNotificationListeners,
  cancelTaskNotifications,
  playReminderChime,
  requestAppNotificationPermissions,
  scheduleNativeTestNotification,
  showWebNotification,
  syncAllNativeTaskNotifications,
} from '../services/notificationService';
import { DEFAULT_REMINDER_SETTINGS, useAuth } from './AuthContext';

const GUEST_DATA_KEY = 'disciplinex_guest_data_v1';

interface GuestDataStore {
  tasks: DisciplineTask[];
  completions: CompletionRecord[];
  dailyActivities: DailyActivity[];
  coachMessages: CoachMessage[];
  focusSessions: FocusSession[];
  habits: Habit[];
  habitLogs: HabitLog[];
}

function loadGuestData(): GuestDataStore {
  try {
    const raw = localStorage.getItem(GUEST_DATA_KEY);
    if (!raw) {
      return {
        tasks: [],
        completions: [],
        dailyActivities: [],
        coachMessages: [],
        focusSessions: [],
        habits: [],
        habitLogs: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<GuestDataStore>;
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      completions: Array.isArray(parsed.completions) ? parsed.completions : [],
      dailyActivities: Array.isArray(parsed.dailyActivities) ? parsed.dailyActivities : [],
      coachMessages: Array.isArray(parsed.coachMessages) ? parsed.coachMessages : [],
      focusSessions: Array.isArray(parsed.focusSessions) ? parsed.focusSessions : [],
      habits: Array.isArray(parsed.habits) ? parsed.habits : [],
      habitLogs: Array.isArray(parsed.habitLogs) ? parsed.habitLogs : [],
    };
  } catch {
    return {
      tasks: [],
      completions: [],
      dailyActivities: [],
      coachMessages: [],
      focusSessions: [],
      habits: [],
      habitLogs: [],
    };
  }
}

function saveGuestData(store: GuestDataStore): void {
  localStorage.setItem(GUEST_DATA_KEY, JSON.stringify(store));
}

export interface TaskInput {
  title: string;
  description: string;
  category: string;
  priority?: TaskPriority;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  repeatOption: RepeatOption;
  specificDate: string;
  color: string;
  reminderEnabled: boolean;
}

const VALID_HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function sanitizeTaskInputFields(
  input: TaskInput,
  fallbackPriority: TaskPriority = 'medium'
): Omit<DisciplineTask, 'id' | 'userId' | 'paused'> {
  const specificDate =
    input.repeatOption === 'once'
      ? VALID_DATE_RE.test(input.specificDate)
        ? input.specificDate
        : toDateKey(new Date())
      : '';

  let startTime = VALID_HHMM_RE.test(input.startTime) ? input.startTime : '09:00';
  let endTime = VALID_HHMM_RE.test(input.endTime) ? input.endTime : '10:00';
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  if (endMin <= startMin) {
    if (startMin >= 23 * 60 + 30) {
      startTime = '23:00';
      endTime = '23:30';
    } else {
      endTime = formatHHMM(Math.min(23 * 60 + 55, startMin + 30));
    }
  }

  const validDays = Array.from(
    new Set(input.daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);

  let daysOfWeek = validDays.slice(0, 7);
  if (input.repeatOption === 'once') {
    const dow = new Date(`${specificDate}T12:00:00`).getDay();
    daysOfWeek = [Number.isNaN(dow) ? new Date().getDay() : dow];
  } else if (daysOfWeek.length === 0) {
    daysOfWeek = [1, 2, 3, 4, 5];
  }

  return {
    title: input.title.trim().slice(0, 100) || 'Untitled Task',
    description: input.description.trim().slice(0, 400),
    category: input.category.trim().slice(0, 40) || 'Study',
    priority: input.priority || fallbackPriority,
    startTime,
    endTime,
    daysOfWeek,
    repeatOption: input.repeatOption,
    specificDate,
    color: input.color.slice(0, 20) || '#6366F1',
    reminderEnabled: Boolean(input.reminderEnabled),
  };
}

export interface HabitInput {
  title: string;
  category: string;
  targetDaysPerWeek: number;
  color: string;
}

export type CoachRole =
  | 'concise_buddy'
  | 'discipline_coach'
  | 'study_strategist'
  | 'habit_architect';
export type CoachSpeed = 'balanced' | 'fast';

interface DisciplineContextValue {
  tasks: DisciplineTask[];
  completions: CompletionRecord[];
  dailyActivities: DailyActivity[];
  coachMessages: CoachMessage[];
  focusSessions: FocusSession[];
  habits: Habit[];
  habitLogs: HabitLog[];
  streamingCoachReply: string;
  dataLoading: boolean;
  activeReminderPrompt: ActiveReminderPrompt | null;
  dismissReminderPrompt: () => void;
  resyncNativeNotifications: () => Promise<boolean>;
  triggerTestReminder: (
    type: 'start' | 'end',
    options?: { delaySeconds?: number }
  ) => Promise<{ ok: boolean; systemNotificationSent: boolean; message: string }>;
  addTask: (input: TaskInput) => Promise<void>;
  bulkAddTasks: (inputs: TaskInput[]) => Promise<number>;
  updateTask: (taskId: string, input: TaskInput) => Promise<void>;
  snoozeTask: (task: DisciplineTask, minutes: number) => Promise<{ startTime: string; endTime: string }>;
  toggleTaskPause: (task: DisciplineTask) => Promise<void>;
  deleteTask: (task: DisciplineTask) => Promise<void>;
  recordTaskOutcome: (params: {
    task: DisciplineTask;
    dateKey: string;
    status: CompletionStatus;
    reason?: string;
  }) => Promise<void>;
  clearTaskOutcome: (task: DisciplineTask, dateKey: string) => Promise<void>;
  logFocusSession: (params: {
    taskId?: string;
    taskTitle: string;
    mode: FocusMode;
    plannedMinutes: number;
    completedMinutes: number;
  }) => Promise<void>;
  addHabit: (input: HabitInput) => Promise<void>;
  toggleHabitArchive: (habit: Habit) => Promise<void>;
  deleteHabit: (habit: Habit) => Promise<void>;
  toggleHabitLog: (habitId: string, dateKey: string) => Promise<void>;
  buildAiContextPayload: () => Record<string, unknown>;
  autoScheduleAiTasks: (
    proposedTasks: RawAiScheduledTask[]
  ) => Promise<ResolvedAiScheduledTask[]>;
  sendCoachMessage: (
    text: string,
    options?: {
      role?: CoachRole;
      speed?: CoachSpeed;
      skipSaveUserMessage?: boolean;
      preferredLang?: string;
      voiceMode?: boolean;
      responseStyle?: 'quick' | 'balanced';
    }
  ) => Promise<{
    assistantMessageId: string;
    reply: string;
    scheduledTasks: ResolvedAiScheduledTask[];
  } | void>;
  clearCoachHistory: () => Promise<void>;
  exportBackupJson: () => string;
  restoreBackupJson: (rawJson: string) => Promise<{ tasksAdded: number; habitsAdded: number; sessionsAdded: number }>;
  clearGuestData: () => void;
}

const DisciplineContext = createContext<DisciplineContextValue | null>(null);

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export const DisciplineProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile, isGuest, authReady } = useAuth();

  const [tasks, setTasks] = useState<DisciplineTask[]>([]);
  const [completions, setCompletions] = useState<CompletionRecord[]>([]);
  const [dailyActivities, setDailyActivities] = useState<DailyActivity[]>([]);
  const [coachMessages, setCoachMessages] = useState<CoachMessage[]>([]);
  const [focusSessions, setFocusSessions] = useState<FocusSession[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>([]);
  const [streamingCoachReply, setStreamingCoachReply] = useState<string>('');
  const [dataLoading, setDataLoading] = useState<boolean>(true);
  const [activeReminderPrompt, setActiveReminderPrompt] = useState<ActiveReminderPrompt | null>(null);
  const [pendingNativeActions, setPendingNativeActions] = useState<
    Array<{
      taskId: string;
      type: 'start' | 'end';
      actionId: 'YES' | 'NO' | 'tap';
      dateKey?: string;
    }>
  >([]);

  const firedRemindersRef = useRef<Set<string>>(new Set());
  const pendingDeletedCoachIdsRef = useRef<Set<string>>(new Set());
  const reminderSettings = profile?.reminderSettings || DEFAULT_REMINDER_SETTINGS;
  const tasksRef = useRef(tasks);
  const reminderSettingsRef = useRef(reminderSettings);
  const recordTaskOutcomeRef = useRef<
    (params: {
      task: DisciplineTask;
      dateKey: string;
      status: CompletionStatus;
      reason?: string;
    }) => Promise<void>
  >(async () => {});

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  useEffect(() => {
    reminderSettingsRef.current = reminderSettings;
  }, [reminderSettings]);

  const hasProfile = Boolean(profile);
  const userUid = user?.uid || null;
  const isVerifiedUser = Boolean(user?.emailVerified);

  // Subscribe to Firestore collections OR isolated Guest storage
  useEffect(() => {
    if (!authReady) return;

    if (isGuest) {
      const store = loadGuestData();
      setTasks(store.tasks);
      setCompletions(store.completions);
      setDailyActivities(store.dailyActivities);
      setCoachMessages(store.coachMessages);
      setFocusSessions(store.focusSessions);
      setHabits(store.habits);
      setHabitLogs(store.habitLogs);
      setDataLoading(false);
      return;
    }

    if (!userUid || !isVerifiedUser || !hasProfile) {
      setTasks([]);
      setCompletions([]);
      setDailyActivities([]);
      setCoachMessages([]);
      setFocusSessions([]);
      setHabits([]);
      setHabitLogs([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    const uid = userUid;
    const tasksPath = `users/${uid}/tasks`;
    const completionsPath = `users/${uid}/completions`;
    const activityPath = `users/${uid}/dailyActivity`;
    const coachPath = `users/${uid}/coachMessages`;
    const focusPath = `users/${uid}/focusSessions`;
    const habitsPath = `users/${uid}/habits`;
    const habitLogsPath = `users/${uid}/habitLogs`;

    const loadedFlags = {
      tasks: false,
      completions: false,
      activity: false,
      coach: false,
      focus: false,
      habits: false,
      habitLogs: false,
    };

    const markReady = (key: keyof typeof loadedFlags) => {
      loadedFlags[key] = true;
      if (Object.values(loadedFlags).every(Boolean)) {
        setDataLoading(false);
      }
    };

    const onCollectionError = (key: keyof typeof loadedFlags, path: string, err: unknown) => {
      const code = (err as { code?: string })?.code;
      const msg = err instanceof Error ? err.message : '';
      if (code === 'unavailable' || msg.includes('the client is offline')) {
        markReady(key);
        return;
      }
      handleFirestoreError(err, OperationType.LIST, path);
    };

    const unsubTasks = onSnapshot(
      collection(db, tasksPath),
      (snap) => {
        setTasks(snap.docs.map((d) => ({ ...(d.data() as Omit<DisciplineTask, 'id'>), id: d.id })));
        markReady('tasks');
      },
      (err) => onCollectionError('tasks', tasksPath, err)
    );

    const unsubCompletions = onSnapshot(
      collection(db, completionsPath),
      (snap) => {
        setCompletions(
          snap.docs.map((d) => ({ ...(d.data() as Omit<CompletionRecord, 'id'>), id: d.id }))
        );
        markReady('completions');
      },
      (err) => onCollectionError('completions', completionsPath, err)
    );

    const unsubActivity = onSnapshot(
      collection(db, activityPath),
      (snap) => {
        setDailyActivities(snap.docs.map((d) => d.data() as DailyActivity));
        markReady('activity');
      },
      (err) => onCollectionError('activity', activityPath, err)
    );

    const unsubCoach = onSnapshot(
      query(collection(db, coachPath), orderBy('createdAt', 'asc')),
      (snap) => {
        const presentIds = new Set(snap.docs.map((d) => d.id));
        for (const pendingId of Array.from(pendingDeletedCoachIdsRef.current)) {
          if (!presentIds.has(pendingId)) {
            pendingDeletedCoachIdsRef.current.delete(pendingId);
          }
        }
        setCoachMessages(
          snap.docs
            .filter((d) => !pendingDeletedCoachIdsRef.current.has(d.id))
            .map((d) => ({ ...(d.data() as Omit<CoachMessage, 'id'>), id: d.id }))
        );
        markReady('coach');
      },
      (err) => onCollectionError('coach', coachPath, err)
    );

    const unsubFocus = onSnapshot(
      query(collection(db, focusPath), orderBy('createdAt', 'desc')),
      (snap) => {
        setFocusSessions(
          snap.docs.map((d) => ({ ...(d.data() as Omit<FocusSession, 'id'>), id: d.id }))
        );
        markReady('focus');
      },
      (err) => onCollectionError('focus', focusPath, err)
    );

    const unsubHabits = onSnapshot(
      collection(db, habitsPath),
      (snap) => {
        setHabits(snap.docs.map((d) => ({ ...(d.data() as Omit<Habit, 'id'>), id: d.id })));
        markReady('habits');
      },
      (err) => onCollectionError('habits', habitsPath, err)
    );

    const unsubHabitLogs = onSnapshot(
      collection(db, habitLogsPath),
      (snap) => {
        setHabitLogs(snap.docs.map((d) => ({ ...(d.data() as Omit<HabitLog, 'id'>), id: d.id })));
        markReady('habitLogs');
      },
      (err) => onCollectionError('habitLogs', habitLogsPath, err)
    );

    return () => {
      unsubTasks();
      unsubCompletions();
      unsubActivity();
      unsubCoach();
      unsubFocus();
      unsubHabits();
      unsubHabitLogs();
    };
  }, [authReady, hasProfile, isGuest, isVerifiedUser, userUid]);

  // Sync Capacitor Android native local notifications whenever tasks, settings, focus, or OS permissions change
  useEffect(() => {
    if (!authReady || dataLoading || (!isGuest && (!user || !user.emailVerified))) return;
    const triggerSync = () => {
      void syncAllNativeTaskNotifications(tasks, reminderSettings);
    };
    triggerSync();

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      triggerSync();
    };

    window.addEventListener('disciplinexPermissionsUpdated', triggerSync);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('disciplinexPermissionsUpdated', triggerSync);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [authReady, dataLoading, isGuest, reminderSettings, tasks, user]);

  const syncDailyActivitySnapshot = useCallback(
    async (
      dateKey: string,
      nextTasks: DisciplineTask[],
      nextCompletions: CompletionRecord[]
    ) => {
      const todayKey = toDateKey(new Date());
      const streaks = computeStreaks(nextTasks, nextCompletions, todayKey);
      const metrics = computeDayMetrics(dateKey, nextTasks, nextCompletions, streaks.currentStreak);

      const payload: DailyActivity = {
        userId: isGuest ? 'guest_local' : user?.uid || '',
        dateKey,
        totalTasks: metrics.totalTasks,
        completedTasks: metrics.completedTasks,
        missedTasks: metrics.missedTasks,
        pendingTasks: metrics.pendingTasks,
        plannedMinutes: metrics.plannedMinutes,
        completedMinutes: metrics.completedMinutes,
        completionPercentage: metrics.completionPercentage,
        disciplineScore: metrics.disciplineScore,
      };

      if (isGuest) {
        const current = loadGuestData();
        const idx = current.dailyActivities.findIndex((d) => d.dateKey === dateKey);
        if (idx >= 0) current.dailyActivities[idx] = payload;
        else current.dailyActivities.push(payload);
        saveGuestData({
          ...current,
          tasks: nextTasks,
          completions: nextCompletions,
        });
        setDailyActivities([...current.dailyActivities]);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/dailyActivity/${dateKey}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'dailyActivity', dateKey), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      }
    },
    [isGuest, user]
  );

  const recordTaskOutcome = useCallback(
    async ({
      task,
      dateKey,
      status,
      reason = '',
    }: {
      task: DisciplineTask;
      dateKey: string;
      status: CompletionStatus;
      reason?: string;
    }) => {
      const completionId = `${dateKey}_${task.id}`;
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const endMinutes = timeToMinutes(task.endTime);
      const plannedMinutes = Math.max(1, endMinutes - timeToMinutes(task.startTime));
      const isToday = dateKey === toDateKey(now);
      const onTime = status === 'completed' && (!isToday || nowMinutes <= endMinutes + 30);

      const cleanRecord: CompletionRecord = {
        id: completionId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        taskId: task.id,
        taskTitle: task.title.slice(0, 100),
        category: task.category.slice(0, 40),
        dateKey,
        scheduledStart: task.startTime,
        scheduledEnd: task.endTime,
        plannedMinutes,
        status,
        completedAt: status === 'completed' ? now.toISOString() : '',
        onTime,
        reason: reason.trim().slice(0, 300),
      };

      if (isGuest) {
        const current = loadGuestData();
        const idx = current.completions.findIndex((c) => c.id === completionId);
        if (idx >= 0) current.completions[idx] = cleanRecord;
        else current.completions.push(cleanRecord);
        saveGuestData(current);
        setCompletions([...current.completions]);
        await syncDailyActivitySnapshot(dateKey, current.tasks, current.completions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/completions/${completionId}`;
      const ref = doc(db, 'users', user.uid, 'completions', completionId);
      const existing = completions.find((c) => c.id === completionId);

      try {
        if (existing) {
          await updateDoc(ref, {
            status: cleanRecord.status,
            completedAt: cleanRecord.completedAt,
            onTime: cleanRecord.onTime,
            reason: cleanRecord.reason,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            userId: user.uid,
            taskId: cleanRecord.taskId,
            taskTitle: cleanRecord.taskTitle,
            category: cleanRecord.category,
            dateKey: cleanRecord.dateKey,
            scheduledStart: cleanRecord.scheduledStart,
            scheduledEnd: cleanRecord.scheduledEnd,
            plannedMinutes: cleanRecord.plannedMinutes,
            status: cleanRecord.status,
            completedAt: cleanRecord.completedAt,
            onTime: cleanRecord.onTime,
            reason: cleanRecord.reason,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const nextCompletions = existing
          ? completions.map((c) => (c.id === completionId ? cleanRecord : c))
          : [...completions, cleanRecord];
        await syncDailyActivitySnapshot(dateKey, tasks, nextCompletions);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const clearTaskOutcome = useCallback(
    async (task: DisciplineTask, dateKey: string) => {
      const completionId = `${dateKey}_${task.id}`;

      if (isGuest) {
        const current = loadGuestData();
        const nextCompletions = current.completions.filter((c) => c.id !== completionId);
        saveGuestData({ ...current, completions: nextCompletions });
        setCompletions(nextCompletions);
        await syncDailyActivitySnapshot(dateKey, current.tasks, nextCompletions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const exists = completions.some((c) => c.id === completionId);
      if (!exists) return;

      const docPath = `users/${user.uid}/completions/${completionId}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'completions', completionId));
        const nextCompletions = completions.filter((c) => c.id !== completionId);
        await syncDailyActivitySnapshot(dateKey, tasks, nextCompletions);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  useEffect(() => {
    recordTaskOutcomeRef.current = recordTaskOutcome;
  }, [recordTaskOutcome]);

  // Attach Capacitor Android & Web Service Worker notification listeners ONCE
  useEffect(() => {
    const detachNative = attachNativeNotificationListeners(
      (payload) => {
        setPendingNativeActions((prev) => [...prev, payload]);
      },
      () => {
        void syncAllNativeTaskNotifications(tasksRef.current, reminderSettingsRef.current);
      },
      (received) => {
        // Android NotificationManager already posts the system heads-up banner in the status bar;
        // do NOT hijack the screen with an in-app popup unless the user taps the notification.
        const settings = reminderSettingsRef.current;
        if (!settings.soundEnabled) return;
        // Subtle chime only when channel sound isn't playing or in foreground awareness; keep UI clean
        void received;
      }
    );

    // Handle Web/PWA Service Worker YES/NO clicks routed via URL query params or postMessage
    if (typeof window !== 'undefined' && !Capacitor.isNativePlatform()) {
      const params = new URLSearchParams(window.location.search);
      const notifAction = params.get('notifAction');
      const taskId = params.get('taskId');
      const notifType = params.get('notifType') === 'start' ? 'start' : 'end';
      const dateKey = params.get('dateKey') || undefined;
      if (
        taskId &&
        (notifAction === 'YES' || notifAction === 'NO' || notifAction === 'tap')
      ) {
        setPendingNativeActions((prev) => [
          ...prev,
          { taskId, type: notifType, actionId: notifAction, dateKey },
        ]);
        params.delete('notifAction');
        params.delete('taskId');
        params.delete('notifType');
        params.delete('dateKey');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    }

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            payload?: {
              taskId?: string;
              type?: 'start' | 'end';
              actionId?: 'YES' | 'NO' | 'tap';
              dateKey?: string;
            };
          }
        | undefined;
      if (data?.type === 'DISCIPLINEX_NOTIF_ACTION' && data.payload?.taskId) {
        setPendingNativeActions((prev) => [
          ...prev,
          {
            taskId: data.payload!.taskId!,
            type: data.payload!.type || 'end',
            actionId: data.payload!.actionId || 'tap',
            dateKey: data.payload!.dateKey,
          },
        ]);
      }
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      detachNative();
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, []);

  // Process queued native/SW notification actions once Auth & Firestore/Guest tasks finish loading
  useEffect(() => {
    if (pendingNativeActions.length === 0) return;
    if (!authReady || dataLoading || (!isGuest && (!user || !user.emailVerified))) return;

    const currentQueue = pendingNativeActions;
    setPendingNativeActions([]);

    for (const action of currentQueue) {
      const resolvedDate = action.dateKey || toDateKey(new Date());
      const targetTask =
        tasks.find((t) => t.id === action.taskId) ||
        (action.taskId === 'preview_sample'
          ? {
              id: 'preview_sample',
              userId: isGuest ? 'guest_local' : user?.uid || 'preview',
              title: 'Study Time',
              description: 'Focused session reminder test',
              category: 'Study',
              priority: 'medium' as TaskPriority,
              startTime: '09:00',
              endTime: '10:00',
              daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
              repeatOption: 'daily' as RepeatOption,
              specificDate: '',
              color: '#6366F1',
              reminderEnabled: true,
              paused: false,
            }
          : undefined);
      if (!targetTask) continue;

      if (action.actionId === 'YES') {
        void recordTaskOutcomeRef.current({
          task: targetTask,
          dateKey: resolvedDate,
          status: 'completed',
        });
      } else if (action.actionId === 'NO') {
        setActiveReminderPrompt({
          type: 'end',
          task: targetTask,
          dateKey: resolvedDate,
          triggeredAt: new Date().toISOString(),
        });
      } else {
        setActiveReminderPrompt({
          type: action.type,
          task: targetTask,
          dateKey: resolvedDate,
          triggeredAt: new Date().toISOString(),
        });
      }
    }
  }, [authReady, dataLoading, isGuest, pendingNativeActions, tasks, user]);

  // Web & fallback scheduler (Native Android relies on AlarmManager + LocalNotifications listeners, not setInterval)
  useEffect(() => {
    if (!authReady || dataLoading || (!isGuest && (!user || !user.emailVerified))) return;

    const isNative = Capacitor.isNativePlatform();
    let cancelled = false;
    let timerId: number | null = null;

    const checkSchedule = () => {
      const now = new Date();
      const todayKey = toDateKey(now);
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      const todayTasks = getTasksForDate(tasks, todayKey);

      for (const task of todayTasks) {
        if (!task.reminderEnabled || task.paused) continue;

        const rawStartMin = timeToMinutes(task.startTime) - reminderSettings.leadMinutes;
        const startMin = Math.max(0, rawStartMin);
        const endMin = timeToMinutes(task.endTime);

        const startKey = `${todayKey}_${task.id}_${task.startTime}_start`;
        const inStartWindow =
          rawStartMin >= 0 &&
          currentMinutes >= startMin &&
          currentMinutes <= Math.min(Math.max(startMin, endMin - 1), startMin + 5);

        if (
          reminderSettings.startReminderEnabled &&
          inStartWindow &&
          !firedRemindersRef.current.has(startKey)
        ) {
          firedRemindersRef.current.add(startKey);
          playReminderChime(reminderSettings.soundEnabled, reminderSettings.soundTone || 'chime');
          if (!isNative) {
            void showWebNotification(
              `${task.title} — Starting`,
              `Your ${task.title} (${task.startTime}–${task.endTime}) has started. Stay focused!`,
              startKey,
              () => {
                setActiveReminderPrompt({
                  type: 'start',
                  task,
                  dateKey: todayKey,
                  triggeredAt: now.toISOString(),
                });
              },
              {
                taskId: task.id,
                type: 'start',
                dateKey: todayKey,
                withActions: false,
                silent: !reminderSettings.soundEnabled,
                vibrate: reminderSettings.vibrationEnabled,
              }
            ).then((res) => {
              if (!res.shown) {
                setActiveReminderPrompt({
                  type: 'start',
                  task,
                  dateKey: todayKey,
                  triggeredAt: now.toISOString(),
                });
              }
            });
          }
        }

        const endKey = `${todayKey}_${task.id}_${task.endTime}_end`;
        const alreadyRecorded = completions.some(
          (c) => c.dateKey === todayKey && c.taskId === task.id
        );
        // Catch up end check-in for up to 15m in case browser throttled timers
        const inEndWindow = currentMinutes >= endMin && currentMinutes <= endMin + 15;

        if (
          reminderSettings.endReminderEnabled &&
          inEndWindow &&
          !alreadyRecorded &&
          !firedRemindersRef.current.has(endKey)
        ) {
          firedRemindersRef.current.add(endKey);
          playReminderChime(reminderSettings.soundEnabled, reminderSettings.soundTone || 'chime');
          if (!isNative) {
            void showWebNotification(
              `${task.title} — Complete?`,
              `Did you complete your ${task.title}? Tap YES or NO.`,
              endKey,
              () => {
                setActiveReminderPrompt({
                  type: 'end',
                  task,
                  dateKey: todayKey,
                  triggeredAt: now.toISOString(),
                });
              },
              {
                taskId: task.id,
                type: 'end',
                dateKey: todayKey,
                withActions: true,
                silent: !reminderSettings.soundEnabled,
                vibrate: reminderSettings.vibrationEnabled,
              }
            ).then((res) => {
              if (!res.shown) {
                setActiveReminderPrompt({
                  type: 'end',
                  task,
                  dateKey: todayKey,
                  triggeredAt: now.toISOString(),
                });
              }
            });
          }
        }
      }
    };

    const startWebOrFallbackPolling = () => {
      if (isNative || cancelled) {
        // Native Android/iOS uses @capacitor/local-notifications AlarmManager directly, never JS timers
        return;
      }
      checkSchedule();
      timerId = window.setInterval(checkSchedule, 15000);
    };

    const handleWebFocusCheck = () => {
      if (isNative || cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      checkSchedule();
    };

    startWebOrFallbackPolling();
    if (!isNative) {
      window.addEventListener('focus', handleWebFocusCheck);
      document.addEventListener('visibilitychange', handleWebFocusCheck);
    }
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearInterval(timerId);
      if (!isNative) {
        window.removeEventListener('focus', handleWebFocusCheck);
        document.removeEventListener('visibilitychange', handleWebFocusCheck);
      }
    };
  }, [authReady, completions, dataLoading, isGuest, reminderSettings, tasks, user]);

  const dismissReminderPrompt = useCallback(() => {
    setActiveReminderPrompt(null);
  }, []);

  const resyncNativeNotifications = useCallback(async () => {
    return syncAllNativeTaskNotifications(tasks, reminderSettings);
  }, [reminderSettings, tasks]);

  const triggerTestReminder = useCallback(
    async (
      type: 'start' | 'end',
      options?: { delaySeconds?: number }
    ): Promise<{ ok: boolean; systemNotificationSent: boolean; message: string }> => {
      const todayKey = toDateKey(new Date());
      const sampleTask =
        tasks.find((t) => !t.paused) || {
          id: 'preview_sample',
          userId: isGuest ? 'guest_local' : user?.uid || 'preview',
          title: 'Study Time',
          description: 'Focused session reminder test',
          category: 'Study',
          priority: 'medium' as TaskPriority,
          startTime: '09:00',
          endTime: '10:00',
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          repeatOption: 'daily' as RepeatOption,
          specificDate: '',
          color: '#6366F1',
          reminderEnabled: true,
          paused: false,
        };

      if (Capacitor.isNativePlatform()) {
        const requestedDelay = options?.delaySeconds ?? 0;
        const nativeRes = await scheduleNativeTestNotification(
          type,
          sampleTask,
          todayKey,
          reminderSettings,
          requestedDelay
        );
        if (nativeRes.ok) {
          return {
            ok: true,
            systemNotificationSent: true,
            message:
              nativeRes.mode === 'immediate'
                ? 'Native Android notification sent to your system tray! Pull down the notification bar to view it.'
                : `Android background notification scheduled for ${requestedDelay}s — minimize or lock your phone now to verify.`,
          };
        }
        return {
          ok: false,
          systemNotificationSent: false,
          message:
            nativeRes.error ||
            'Android notification permission is denied. Tap "Enable Notification Permission" or allow notifications in Android App Info.',
        };
      }

      const alreadyAskedNotif =
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(NOTIF_PERMISSION_ASKED_KEY) === '1';
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default' &&
        !alreadyAskedNotif
      ) {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(NOTIF_PERMISSION_ASKED_KEY, '1');
        }
        await requestAppNotificationPermissions();
      }

      const webRes = await showWebNotification(
        type === 'start' ? `${sampleTask.title} — Starting` : `${sampleTask.title} — Check-In`,
        type === 'start'
          ? `Your ${sampleTask.title} has started. Stay focused!`
          : `Did you complete your ${sampleTask.title}? Tap YES or NO.`,
        `test_${type}_${Date.now()}`,
        () => {
          setActiveReminderPrompt({
            type,
            task: sampleTask,
            dateKey: todayKey,
            triggeredAt: new Date().toISOString(),
          });
        },
        {
          taskId: sampleTask.id,
          type,
          dateKey: todayKey,
          withActions: type === 'end',
          silent: !reminderSettings.soundEnabled,
          vibrate: reminderSettings.vibrationEnabled,
        }
      );

      if (webRes.shown) {
        playReminderChime(reminderSettings.soundEnabled, reminderSettings.soundTone || 'chime');
        return {
          ok: true,
          systemNotificationSent: true,
          message:
            'System notification sent to your device notification bar! Tap the notification to open the check-in.',
        };
      }

      // Only fall back to in-app dialog if browser/preview environment blocks external OS notifications
      playReminderChime(reminderSettings.soundEnabled, reminderSettings.soundTone || 'chime');
      setActiveReminderPrompt({
        type,
        task: sampleTask,
        dateKey: todayKey,
        triggeredAt: new Date().toISOString(),
      });
      return {
        ok: false,
        systemNotificationSent: false,
        message:
          webRes.reason ||
          'OS notifications are blocked in this preview window. Opened in-app fallback instead.',
      };
    },
    [isGuest, reminderSettings, tasks, user?.uid]
  );

  const addTask = useCallback(
    async (input: TaskInput) => {
      const taskId = generateId('task');
      const normalized = sanitizeTaskInputFields(input, 'medium');
      const cleanTask: DisciplineTask = {
        id: taskId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        ...normalized,
        paused: false,
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = [...current.tasks, cleanTask];
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/tasks/${taskId}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'tasks', taskId), {
          userId: user.uid,
          title: cleanTask.title,
          description: cleanTask.description,
          category: cleanTask.category,
          priority: cleanTask.priority,
          startTime: cleanTask.startTime,
          endTime: cleanTask.endTime,
          daysOfWeek: cleanTask.daysOfWeek,
          repeatOption: cleanTask.repeatOption,
          specificDate: cleanTask.specificDate,
          color: cleanTask.color,
          reminderEnabled: cleanTask.reminderEnabled,
          paused: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await syncDailyActivitySnapshot(toDateKey(new Date()), [...tasks, cleanTask], completions);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const bulkAddTasks = useCallback(
    async (inputs: TaskInput[]): Promise<number> => {
      if (inputs.length === 0) return 0;

      const timestampSeed = Date.now();
      const createdTasks: DisciplineTask[] = inputs.map((input, idx) => {
        const rand = Math.random().toString(36).slice(2, 8);
        const taskId = `task_${timestampSeed}_${idx}_${rand}`;
        const normalized = sanitizeTaskInputFields(input, 'medium');
        return {
          id: taskId,
          userId: isGuest ? 'guest_local' : user?.uid || '',
          ...normalized,
          paused: false,
        };
      });

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = [...current.tasks, ...createdTasks];
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return createdTasks.length;
      }

      if (!user || !user.emailVerified) return 0;

      const CHUNK_SIZE = 400;
      const collectionPath = `users/${user.uid}/tasks`;

      try {
        for (let i = 0; i < createdTasks.length; i += CHUNK_SIZE) {
          const chunk = createdTasks.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const cleanTask of chunk) {
            batch.set(doc(db, 'users', user.uid, 'tasks', cleanTask.id), {
              userId: user.uid,
              title: cleanTask.title,
              description: cleanTask.description,
              category: cleanTask.category,
              priority: cleanTask.priority,
              startTime: cleanTask.startTime,
              endTime: cleanTask.endTime,
              daysOfWeek: cleanTask.daysOfWeek,
              repeatOption: cleanTask.repeatOption,
              specificDate: cleanTask.specificDate,
              color: cleanTask.color,
              reminderEnabled: cleanTask.reminderEnabled,
              paused: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }

        await syncDailyActivitySnapshot(
          toDateKey(new Date()),
          [...tasks, ...createdTasks],
          completions
        );
        return createdTasks.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, collectionPath);
        throw err;
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const updateTask = useCallback(
    async (taskId: string, input: TaskInput) => {
      const existing = tasks.find((t) => t.id === taskId);
      if (!existing) return;

      await cancelTaskNotifications(existing);

      const normalized = sanitizeTaskInputFields(input, getTaskPriority(existing));
      const updated: DisciplineTask = {
        ...existing,
        ...normalized,
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = current.tasks.map((t) => (t.id === taskId ? updated : t));
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/tasks/${taskId}`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'tasks', taskId), {
          title: updated.title,
          description: updated.description,
          category: updated.category,
          priority: updated.priority,
          startTime: updated.startTime,
          endTime: updated.endTime,
          daysOfWeek: updated.daysOfWeek,
          repeatOption: updated.repeatOption,
          specificDate: updated.specificDate,
          color: updated.color,
          reminderEnabled: updated.reminderEnabled,
          updatedAt: serverTimestamp(),
        });
        const nextTasks = tasks.map((t) => (t.id === taskId ? updated : t));
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, completions);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const snoozeTask = useCallback(
    async (task: DisciplineTask, minutes: number): Promise<{ startTime: string; endTime: string }> => {
      const nextWindow = computeSnoozedTimes(task, minutes, new Date());
      if (!nextWindow) {
        throw new Error('Cannot snooze this task past 11:55 PM today.');
      }

      await cancelTaskNotifications(task);
      setActiveReminderPrompt((prev) => (prev?.task.id === task.id ? null : prev));

      const updated: DisciplineTask = {
        ...task,
        startTime: nextWindow.startTime,
        endTime: nextWindow.endTime,
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = current.tasks.map((t) => (t.id === task.id ? updated : t));
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return nextWindow;
      }

      if (!user || !user.emailVerified) {
        return nextWindow;
      }

      const docPath = `users/${user.uid}/tasks/${task.id}`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'tasks', task.id), {
          startTime: nextWindow.startTime,
          endTime: nextWindow.endTime,
          updatedAt: serverTimestamp(),
        });
        const nextTasks = tasks.map((t) => (t.id === task.id ? updated : t));
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, completions);
        return nextWindow;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
        throw err;
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const toggleTaskPause = useCallback(
    async (task: DisciplineTask) => {
      const nextPaused = !task.paused;
      if (nextPaused) {
        await cancelTaskNotifications(task);
      }

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = current.tasks.map((t) =>
          t.id === task.id ? { ...t, paused: nextPaused } : t
        );
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/tasks/${task.id}`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'tasks', task.id), {
          paused: nextPaused,
          updatedAt: serverTimestamp(),
        });
        const nextTasks = tasks.map((t) =>
          t.id === task.id ? { ...t, paused: nextPaused } : t
        );
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, completions);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const deleteTask = useCallback(
    async (task: DisciplineTask) => {
      await cancelTaskNotifications(task);

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = current.tasks.filter((t) => t.id !== task.id);
        saveGuestData({ ...current, tasks: nextTasks });
        setTasks(nextTasks);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, current.completions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/tasks/${task.id}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'tasks', task.id));
        const nextTasks = tasks.filter((t) => t.id !== task.id);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, completions);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, docPath);
      }
    },
    [completions, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const logFocusSession = useCallback(
    async ({
      taskId = '',
      taskTitle,
      mode,
      plannedMinutes,
      completedMinutes,
    }: {
      taskId?: string;
      taskTitle: string;
      mode: FocusMode;
      plannedMinutes: number;
      completedMinutes: number;
    }) => {
      const now = new Date();
      const sessionId = generateId('focus');
      const cleanSession: FocusSession = {
        id: sessionId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        taskId: taskId.slice(0, 128),
        taskTitle: taskTitle.trim().slice(0, 100) || 'Deep Focus Session',
        mode,
        plannedMinutes: Math.max(1, Math.min(360, Math.round(plannedMinutes))),
        completedMinutes: Math.max(1, Math.min(360, Math.round(completedMinutes))),
        dateKey: toDateKey(now),
        completedAt: now.toISOString(),
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextSessions = [cleanSession, ...current.focusSessions];
        saveGuestData({ ...current, focusSessions: nextSessions });
        setFocusSessions(nextSessions);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/focusSessions/${sessionId}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'focusSessions', sessionId), {
          userId: user.uid,
          taskId: cleanSession.taskId,
          taskTitle: cleanSession.taskTitle,
          mode: cleanSession.mode,
          plannedMinutes: cleanSession.plannedMinutes,
          completedMinutes: cleanSession.completedMinutes,
          dateKey: cleanSession.dateKey,
          completedAt: cleanSession.completedAt,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, docPath);
      }
    },
    [isGuest, user]
  );

  const addHabit = useCallback(
    async (input: HabitInput) => {
      const habitId = generateId('habit');
      const cleanHabit: Habit = {
        id: habitId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        title: input.title.trim().slice(0, 80) || 'Daily Habit',
        category: input.category.trim().slice(0, 40) || 'Personal',
        targetDaysPerWeek: Math.max(1, Math.min(7, Math.round(input.targetDaysPerWeek))),
        color: input.color.slice(0, 20) || '#10B981',
        archived: false,
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextHabits = [...current.habits, cleanHabit];
        saveGuestData({ ...current, habits: nextHabits });
        setHabits(nextHabits);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/habits/${habitId}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'habits', habitId), {
          userId: user.uid,
          title: cleanHabit.title,
          category: cleanHabit.category,
          targetDaysPerWeek: cleanHabit.targetDaysPerWeek,
          color: cleanHabit.color,
          archived: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, docPath);
      }
    },
    [isGuest, user]
  );

  const toggleHabitArchive = useCallback(
    async (habit: Habit) => {
      const nextArchived = !habit.archived;
      if (isGuest) {
        const current = loadGuestData();
        const nextHabits = current.habits.map((h) =>
          h.id === habit.id ? { ...h, archived: nextArchived } : h
        );
        saveGuestData({ ...current, habits: nextHabits });
        setHabits(nextHabits);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/habits/${habit.id}`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'habits', habit.id), {
          archived: nextArchived,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, docPath);
      }
    },
    [isGuest, user]
  );

  const deleteHabit = useCallback(
    async (habit: Habit) => {
      if (isGuest) {
        const current = loadGuestData();
        const nextHabits = current.habits.filter((h) => h.id !== habit.id);
        const nextLogs = current.habitLogs.filter((l) => l.habitId !== habit.id);
        saveGuestData({ ...current, habits: nextHabits, habitLogs: nextLogs });
        setHabits(nextHabits);
        setHabitLogs(nextLogs);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/habits/${habit.id}`;
      try {
        const matchingLogs = habitLogs.filter((l) => l.habitId === habit.id);
        const batch = writeBatch(db);
        batch.delete(doc(db, 'users', user.uid, 'habits', habit.id));
        for (const log of matchingLogs) {
          batch.delete(doc(db, 'users', user.uid, 'habitLogs', log.id));
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, docPath);
      }
    },
    [habitLogs, isGuest, user]
  );

  const toggleHabitLog = useCallback(
    async (habitId: string, dateKey: string) => {
      const logId = `${dateKey}_${habitId}`;
      const existing = habitLogs.find((l) => l.id === logId);
      const nextCompleted = existing ? !existing.completed : true;

      const cleanLog: HabitLog = {
        id: logId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        habitId,
        dateKey,
        completed: nextCompleted,
      };

      if (isGuest) {
        const current = loadGuestData();
        const idx = current.habitLogs.findIndex((l) => l.id === logId);
        if (idx >= 0) current.habitLogs[idx] = cleanLog;
        else current.habitLogs.push(cleanLog);
        saveGuestData(current);
        setHabitLogs([...current.habitLogs]);
        return;
      }

      if (!user || !user.emailVerified) return;
      const docPath = `users/${user.uid}/habitLogs/${logId}`;
      const ref = doc(db, 'users', user.uid, 'habitLogs', logId);
      try {
        if (existing) {
          await updateDoc(ref, {
            completed: nextCompleted,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            userId: user.uid,
            habitId,
            dateKey,
            completed: nextCompleted,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      }
    },
    [habitLogs, isGuest, user]
  );

  const buildAiContextPayload = useCallback(() => {
    const now = new Date();
    const todayKey = toDateKey(now);
    const streaks = computeStreaks(tasks, completions, todayKey);
    const todayMetrics = computeDayMetrics(todayKey, tasks, completions, streaks.currentStreak);

    const weekStartKey = toDateKey(addDays(now, -6));
    const focusMinutesToday = focusSessions
      .filter((s) => s.dateKey === todayKey)
      .reduce((acc, s) => acc + s.completedMinutes, 0);
    const focusMinutesWeek = focusSessions
      .filter((s) => s.dateKey >= weekStartKey)
      .reduce((acc, s) => acc + s.completedMinutes, 0);

    const recentMissReasons = completions
      .filter((c) => c.status === 'missed' && c.reason.trim().length > 0)
      .slice(-8)
      .map((c) => ({
        taskTitle: c.taskTitle,
        scheduledStart: c.scheduledStart,
        dateKey: c.dateKey,
        reason: c.reason,
      }));

    return {
      displayName: profile?.displayName || 'Student',
      todayDate: todayKey,
      dailyScore: todayMetrics.disciplineScore,
      currentStreak: streaks.currentStreak,
      bestStreak: streaks.bestStreak,
      weeklyGoalTasks: profile?.weeklyGoalTasks ?? 20,
      monthlyGoalTasks: profile?.monthlyGoalTasks ?? 80,
      focusMinutesToday,
      focusMinutesWeek,
      todaySummary: {
        totalTasks: todayMetrics.totalTasks,
        completedTasks: todayMetrics.completedTasks,
        missedTasks: todayMetrics.missedTasks,
        pendingTasks: todayMetrics.pendingTasks,
        completionPercentage: todayMetrics.completionPercentage,
      },
      tasks: tasks.slice(0, 24).map((t) => ({
        title: t.title,
        category: t.category,
        priority: getTaskPriority(t),
        startTime: t.startTime,
        endTime: t.endTime,
        paused: t.paused,
        repeatOption: t.repeatOption,
        daysOfWeek: t.daysOfWeek,
      })),
      habits: habits
        .filter((h) => !h.archived)
        .slice(0, 12)
        .map((h) => ({
          title: h.title,
          category: h.category,
          targetDaysPerWeek: h.targetDaysPerWeek,
          completedThisWeek: getHabitWeeklyCount(h.id, habitLogs, now),
          streak: computeHabitStreak(h.id, habitLogs, todayKey),
        })),
      recentMissReasons,
    };
  }, [completions, focusSessions, habitLogs, habits, profile, tasks]);

  const autoScheduleAiTasks = useCallback(
    async (proposedTasks: RawAiScheduledTask[]): Promise<ResolvedAiScheduledTask[]> => {
      if (!Array.isArray(proposedTasks) || proposedTasks.length === 0) return [];
      const resolved = resolveNonConflictingAiScheduleInputs(proposedTasks, tasksRef.current);
      if (resolved.length === 0) return [];
      await bulkAddTasks(
        resolved.map((item) => ({
          title: item.title,
          description: item.description || 'Scheduled automatically by Voice & AI Assistant',
          category: item.category,
          priority: item.priority,
          startTime: item.startTime,
          endTime: item.endTime,
          daysOfWeek: item.daysOfWeek,
          repeatOption: item.repeatOption,
          specificDate: item.specificDate,
          color: item.color,
          reminderEnabled: true,
        }))
      );
      return resolved;
    },
    [bulkAddTasks]
  );

  const sendCoachMessage = useCallback(
    async (
      text: string,
      options?: {
        role?: CoachRole;
        speed?: CoachSpeed;
        skipSaveUserMessage?: boolean;
        preferredLang?: string;
        voiceMode?: boolean;
        responseStyle?: 'quick' | 'balanced';
      }
    ): Promise<{
      assistantMessageId: string;
      reply: string;
      scheduledTasks: ResolvedAiScheduledTask[];
    } | void> => {
      const cleanText = text.trim().slice(0, 2000);
      if (!cleanText) return;

      const historySource =
        options?.skipSaveUserMessage &&
        coachMessages.length > 0 &&
        coachMessages[coachMessages.length - 1].role === 'user' &&
        coachMessages[coachMessages.length - 1].content === cleanText
          ? coachMessages.slice(0, -1)
          : coachMessages;

      const priorHistory = historySource.slice(-12).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      if (!options?.skipSaveUserMessage) {
        const userMsgId = generateId('msg');
        const userMessage: CoachMessage = {
          id: userMsgId,
          userId: isGuest ? 'guest_local' : user?.uid || '',
          role: 'user',
          content: cleanText,
          localTimestamp: new Date().toISOString(),
        };

        if (isGuest) {
          const current = loadGuestData();
          const nextMsgs = [...current.coachMessages, userMessage];
          saveGuestData({ ...current, coachMessages: nextMsgs });
          setCoachMessages(nextMsgs);
        } else if (user && user.emailVerified) {
          const docPath = `users/${user.uid}/coachMessages/${userMsgId}`;
          try {
            await setDoc(doc(db, 'users', user.uid, 'coachMessages', userMsgId), {
              userId: user.uid,
              role: 'user',
              content: cleanText,
              createdAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, docPath);
          }
        }
      }

      if (isNativeBackendUnconfigured()) {
        throw new Error(
          'AI Assistant needs a hosted backend URL in the Android APK. Set VITE_API_BASE_URL in .env.local before running npm run cap:sync.'
        );
      }

      const contextPayload = {
        ...buildAiContextPayload(),
        clientNowIso: new Date().toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
      };

      setStreamingCoachReply('');
      let assembledReply = '';
      let rawScheduledTasks: RawAiScheduledTask[] = [];

      const fetchNonStreamingReply = async (): Promise<{
        reply: string;
        scheduledTasks: RawAiScheduledTask[];
      }> => {
        const res = await fetch(apiUrl('/api/coach'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: cleanText,
            history: priorHistory,
            role: options?.role || 'discipline_coach',
            speed: options?.speed || 'fast',
            preferredLang: options?.preferredLang,
            voiceMode: options?.voiceMode,
            responseStyle: options?.responseStyle,
            context: contextPayload,
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error(
            'AI backend server is unreachable. Verify your internet connection or VITE_API_BASE_URL.'
          );
        }
        const data = (await res.json().catch(() => ({}))) as {
          reply?: string;
          scheduledTasks?: RawAiScheduledTask[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Unable to get a response from AI Assistant.');
        }
        return {
          reply: (data.reply || '').trim(),
          scheduledTasks: Array.isArray(data.scheduledTasks) ? data.scheduledTasks : [],
        };
      };

      try {
        const res = await fetch(apiUrl('/api/coach/stream'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: cleanText,
            history: priorHistory,
            role: options?.role || 'discipline_coach',
            speed: options?.speed || 'fast',
            preferredLang: options?.preferredLang,
            voiceMode: options?.voiceMode,
            responseStyle: options?.responseStyle,
            context: contextPayload,
          }),
        });

        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'Unable to get a response from AI Assistant.');
        }

        const contentType = res.headers.get('content-type') || '';
        const reader = contentType.includes('text/event-stream') ? res.body?.getReader() : undefined;
        if (!reader) {
          const fb = await fetchNonStreamingReply();
          assembledReply = fb.reply;
          rawScheduledTasks = fb.scheduledTasks;
        } else {
          const decoder = new TextDecoder();
          let buffer = '';
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n\n');
            buffer = lines.pop() || '';
            for (const block of lines) {
              const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
              if (!dataLine) continue;
              const parsed = JSON.parse(dataLine.slice(6)) as {
                chunk?: string;
                scheduledTasks?: RawAiScheduledTask[];
                done?: boolean;
                error?: string;
              };
              if (parsed.error) {
                throw new Error(parsed.error);
              }
              if (parsed.chunk) {
                assembledReply += parsed.chunk;
                setStreamingCoachReply(assembledReply);
              }
              if (Array.isArray(parsed.scheduledTasks) && parsed.scheduledTasks.length > 0) {
                rawScheduledTasks = parsed.scheduledTasks;
              }
            }
          }
          if (!assembledReply.trim()) {
            const fb = await fetchNonStreamingReply();
            assembledReply = fb.reply;
            if (fb.scheduledTasks.length > 0) {
              rawScheduledTasks = fb.scheduledTasks;
            }
          }
        }
      } catch (streamErr) {
        if (!assembledReply.trim()) {
          try {
            const fb = await fetchNonStreamingReply();
            assembledReply = fb.reply;
            rawScheduledTasks = fb.scheduledTasks;
          } catch {
            throw streamErr;
          }
        }
      } finally {
        setStreamingCoachReply('');
      }

      const finalReply = assembledReply.trim();
      if (!finalReply) {
        throw new Error('The Gemini chatbot returned an empty response. Please try again.');
      }

      let resolvedScheduled: ResolvedAiScheduledTask[] = [];
      if (rawScheduledTasks.length > 0) {
        try {
          resolvedScheduled = await autoScheduleAiTasks(rawScheduledTasks);
        } catch (schedErr) {
          console.error('Auto-scheduling AI tasks failed:', schedErr);
        }
      }

      const aiMsgId = generateId('msg');
      const aiMessage: CoachMessage = {
        id: aiMsgId,
        userId: isGuest ? 'guest_local' : user?.uid || '',
        role: 'assistant',
        content: finalReply.slice(0, 4000),
        localTimestamp: new Date().toISOString(),
      };

      if (isGuest) {
        const current = loadGuestData();
        const nextMsgs = [...current.coachMessages, aiMessage];
        saveGuestData({ ...current, coachMessages: nextMsgs });
        setCoachMessages(nextMsgs);
      } else if (user && user.emailVerified) {
        const docPath = `users/${user.uid}/coachMessages/${aiMsgId}`;
        try {
          await setDoc(doc(db, 'users', user.uid, 'coachMessages', aiMsgId), {
            userId: user.uid,
            role: 'assistant',
            content: aiMessage.content,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, docPath);
        }
      }

      return {
        assistantMessageId: aiMsgId,
        reply: aiMessage.content,
        scheduledTasks: resolvedScheduled,
      };
    },
    [autoScheduleAiTasks, buildAiContextPayload, coachMessages, isGuest, user]
  );

  const clearCoachHistory = useCallback(async () => {
    const idsToRemove = coachMessages.map((m) => m.id);
    setCoachMessages([]);

    if (isGuest) {
      const current = loadGuestData();
      saveGuestData({ ...current, coachMessages: [] });
      return;
    }

    if (!user || !user.emailVerified) return;
    for (const id of idsToRemove) {
      pendingDeletedCoachIdsRef.current.add(id);
    }
    await Promise.all(
      idsToRemove.map(async (id) => {
        const docPath = `users/${user.uid}/coachMessages/${id}`;
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'coachMessages', id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, docPath);
        }
      })
    );
  }, [coachMessages, isGuest, user]);

  const exportBackupJson = useCallback((): string => {
    const payload = {
      app: 'DISCIPLINEX AI',
      version: 2,
      exportedAt: new Date().toISOString(),
      tasks,
      completions,
      dailyActivities,
      focusSessions,
      habits,
      habitLogs,
    };
    return JSON.stringify(payload, null, 2);
  }, [completions, dailyActivities, focusSessions, habitLogs, habits, tasks]);

  const restoreBackupJson = useCallback(
    async (
      rawJson: string
    ): Promise<{ tasksAdded: number; habitsAdded: number; sessionsAdded: number }> => {
      const parsed = JSON.parse(rawJson) as {
        app?: string;
        tasks?: DisciplineTask[];
        completions?: CompletionRecord[];
        focusSessions?: FocusSession[];
        habits?: Habit[];
        habitLogs?: HabitLog[];
      };

      if (!parsed || typeof parsed !== 'object' || parsed.app !== 'DISCIPLINEX AI') {
        throw new Error('Invalid backup file. Choose a JSON backup exported from DISCIPLINEX AI.');
      }

      const existingTaskIds = new Set(tasks.map((t) => t.id));
      const existingHabitIds = new Set(habits.map((h) => h.id));
      const existingSessionIds = new Set(focusSessions.map((s) => s.id));
      const existingCompletionIds = new Set(completions.map((c) => c.id));
      const existingHabitLogIds = new Set(habitLogs.map((l) => l.id));

      const isSafeId = (val: unknown): val is string =>
        typeof val === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(val);
      const isValidTime = (val: unknown): val is string =>
        typeof val === 'string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(val);
      const isValidDate = (val: unknown): val is string =>
        typeof val === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(val);

      const incomingTasks = (Array.isArray(parsed.tasks) ? parsed.tasks : []).filter(
        (t) =>
          t &&
          isSafeId(t.id) &&
          typeof t.title === 'string' &&
          t.title.trim().length > 0 &&
          isValidTime(t.startTime) &&
          isValidTime(t.endTime) &&
          timeToMinutes(t.endTime) > timeToMinutes(t.startTime) &&
          !existingTaskIds.has(t.id)
      );
      const incomingHabits = (Array.isArray(parsed.habits) ? parsed.habits : []).filter(
        (h) =>
          h &&
          isSafeId(h.id) &&
          typeof h.title === 'string' &&
          h.title.trim().length > 0 &&
          !existingHabitIds.has(h.id)
      );
      const incomingSessions = (Array.isArray(parsed.focusSessions) ? parsed.focusSessions : []).filter(
        (s) =>
          s &&
          isSafeId(s.id) &&
          typeof s.taskTitle === 'string' &&
          s.taskTitle.trim().length > 0 &&
          isValidDate(s.dateKey) &&
          !existingSessionIds.has(s.id)
      );
      const incomingCompletions = (Array.isArray(parsed.completions) ? parsed.completions : []).filter(
        (c) =>
          c &&
          isSafeId(c.id) &&
          isSafeId(c.taskId) &&
          isValidDate(c.dateKey) &&
          isValidTime(c.scheduledStart) &&
          isValidTime(c.scheduledEnd) &&
          !existingCompletionIds.has(c.id)
      );
      const incomingLogs = (Array.isArray(parsed.habitLogs) ? parsed.habitLogs : []).filter(
        (l) =>
          l &&
          isSafeId(l.id) &&
          isSafeId(l.habitId) &&
          isValidDate(l.dateKey) &&
          !existingHabitLogIds.has(l.id)
      );

      const ownerUid = isGuest ? 'guest_local' : user?.uid || '';

      if (isGuest) {
        const current = loadGuestData();
        const nextTasks = [...current.tasks, ...incomingTasks.map((t) => ({ ...t, userId: ownerUid }))];
        const nextCompletions = [
          ...current.completions,
          ...incomingCompletions.map((c) => ({ ...c, userId: ownerUid })),
        ];
        const nextStore: GuestDataStore = {
          ...current,
          tasks: nextTasks,
          habits: [...current.habits, ...incomingHabits.map((h) => ({ ...h, userId: ownerUid }))],
          focusSessions: [
            ...incomingSessions.map((s) => ({ ...s, userId: ownerUid })),
            ...current.focusSessions,
          ],
          completions: nextCompletions,
          habitLogs: [...current.habitLogs, ...incomingLogs.map((l) => ({ ...l, userId: ownerUid }))],
        };
        saveGuestData(nextStore);
        setTasks(nextStore.tasks);
        setHabits(nextStore.habits);
        setFocusSessions(nextStore.focusSessions);
        setCompletions(nextStore.completions);
        setHabitLogs(nextStore.habitLogs);
        await syncDailyActivitySnapshot(toDateKey(new Date()), nextTasks, nextCompletions);
        return {
          tasksAdded: incomingTasks.length,
          habitsAdded: incomingHabits.length,
          sessionsAdded: incomingSessions.length,
        };
      }

      if (!user || !user.emailVerified) {
        throw new Error('Sign in with a verified account to restore cloud backups.');
      }

      type WriteOp = { path: string; id: string; data: Record<string, unknown> };
      const ops: WriteOp[] = [];

      for (const t of incomingTasks) {
        const cleanDays = Array.isArray(t.daysOfWeek)
          ? Array.from(new Set(t.daysOfWeek.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)))
          : [];
        const repeatOption = ['daily', 'weekdays', 'weekends', 'custom', 'once'].includes(t.repeatOption)
          ? t.repeatOption
          : 'weekdays';
        const specificDate =
          repeatOption === 'once' && isValidDate(t.specificDate)
            ? t.specificDate
            : repeatOption === 'once'
              ? toDateKey(new Date())
              : '';

        ops.push({
          path: 'tasks',
          id: t.id,
          data: {
            userId: user.uid,
            title: t.title.trim().slice(0, 100) || 'Task',
            description: String(t.description || '').slice(0, 400),
            category: String(t.category || 'Study').trim().slice(0, 40) || 'Study',
            priority: getTaskPriority(t),
            startTime: t.startTime,
            endTime: t.endTime,
            daysOfWeek: cleanDays.length > 0 ? cleanDays : [1, 2, 3, 4, 5],
            repeatOption,
            specificDate,
            color: String(t.color || '#6366F1').trim().slice(0, 20) || '#6366F1',
            reminderEnabled: Boolean(t.reminderEnabled),
            paused: Boolean(t.paused),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (const c of incomingCompletions) {
        ops.push({
          path: 'completions',
          id: c.id,
          data: {
            userId: user.uid,
            taskId: c.taskId,
            taskTitle: String(c.taskTitle || 'Task').trim().slice(0, 100) || 'Task',
            category: String(c.category || 'Study').trim().slice(0, 40) || 'Study',
            dateKey: c.dateKey,
            scheduledStart: c.scheduledStart,
            scheduledEnd: c.scheduledEnd,
            plannedMinutes: Math.max(1, Math.min(1440, Math.round(c.plannedMinutes || 30))),
            status: c.status === 'missed' ? 'missed' : 'completed',
            completedAt: String(c.completedAt || '').slice(0, 40),
            onTime: Boolean(c.onTime),
            reason: String(c.reason || '').slice(0, 300),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (const h of incomingHabits) {
        ops.push({
          path: 'habits',
          id: h.id,
          data: {
            userId: user.uid,
            title: h.title.trim().slice(0, 80) || 'Habit',
            category: String(h.category || 'Personal').trim().slice(0, 40) || 'Personal',
            targetDaysPerWeek: Math.max(1, Math.min(7, Math.round(h.targetDaysPerWeek || 5))),
            color: String(h.color || '#10B981').trim().slice(0, 20) || '#10B981',
            archived: Boolean(h.archived),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (const l of incomingLogs) {
        ops.push({
          path: 'habitLogs',
          id: l.id,
          data: {
            userId: user.uid,
            habitId: l.habitId,
            dateKey: l.dateKey,
            completed: Boolean(l.completed),
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (const s of incomingSessions) {
        const cleanMode = ['pomodoro', 'deep_work', 'task_block', 'custom'].includes(s.mode)
          ? s.mode
          : 'pomodoro';
        ops.push({
          path: 'focusSessions',
          id: s.id,
          data: {
            userId: user.uid,
            taskId: String(s.taskId || '').slice(0, 128),
            taskTitle: s.taskTitle.trim().slice(0, 100) || 'Deep Focus Session',
            mode: cleanMode,
            plannedMinutes: Math.max(1, Math.min(360, Math.round(s.plannedMinutes || 25))),
            completedMinutes: Math.max(1, Math.min(360, Math.round(s.completedMinutes || 25))),
            dateKey: s.dateKey,
            completedAt: String(s.completedAt || new Date().toISOString()).trim().slice(0, 40) || new Date().toISOString(),
            createdAt: serverTimestamp(),
          },
        });
      }

      const CHUNK = 400;
      const restorePath = `users/${user.uid}`;
      try {
        for (let i = 0; i < ops.length; i += CHUNK) {
          const batch = writeBatch(db);
          for (const op of ops.slice(i, i + CHUNK)) {
            batch.set(doc(db, 'users', user.uid, op.path, op.id), op.data);
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, restorePath);
        throw err;
      }

      if (incomingTasks.length > 0 || incomingCompletions.length > 0) {
        await syncDailyActivitySnapshot(
          toDateKey(new Date()),
          [...tasks, ...incomingTasks],
          [...completions, ...incomingCompletions]
        );
      }

      return {
        tasksAdded: incomingTasks.length,
        habitsAdded: incomingHabits.length,
        sessionsAdded: incomingSessions.length,
      };
    },
    [completions, focusSessions, habitLogs, habits, isGuest, syncDailyActivitySnapshot, tasks, user]
  );

  const clearGuestData = useCallback(() => {
    if (!isGuest) return;
    localStorage.removeItem(GUEST_DATA_KEY);
    setTasks([]);
    setCompletions([]);
    setDailyActivities([]);
    setCoachMessages([]);
    setFocusSessions([]);
    setHabits([]);
    setHabitLogs([]);
  }, [isGuest]);

  const value = useMemo(
    () => ({
      tasks,
      completions,
      dailyActivities,
      coachMessages,
      focusSessions,
      habits,
      habitLogs,
      streamingCoachReply,
      dataLoading,
      activeReminderPrompt,
      dismissReminderPrompt,
      resyncNativeNotifications,
      triggerTestReminder,
      addTask,
      bulkAddTasks,
      updateTask,
      snoozeTask,
      toggleTaskPause,
      deleteTask,
      recordTaskOutcome,
      clearTaskOutcome,
      logFocusSession,
      addHabit,
      toggleHabitArchive,
      deleteHabit,
      toggleHabitLog,
      buildAiContextPayload,
      autoScheduleAiTasks,
      sendCoachMessage,
      clearCoachHistory,
      exportBackupJson,
      restoreBackupJson,
      clearGuestData,
    }),
    [
      activeReminderPrompt,
      addHabit,
      addTask,
      autoScheduleAiTasks,
      buildAiContextPayload,
      bulkAddTasks,
      clearCoachHistory,
      clearGuestData,
      clearTaskOutcome,
      coachMessages,
      completions,
      dailyActivities,
      dataLoading,
      deleteHabit,
      deleteTask,
      dismissReminderPrompt,
      exportBackupJson,
      focusSessions,
      habitLogs,
      habits,
      logFocusSession,
      recordTaskOutcome,
      restoreBackupJson,
      resyncNativeNotifications,
      sendCoachMessage,
      snoozeTask,
      streamingCoachReply,
      tasks,
      toggleHabitArchive,
      toggleHabitLog,
      toggleTaskPause,
      triggerTestReminder,
      updateTask,
    ]
  );

  return <DisciplineContext.Provider value={value}>{children}</DisciplineContext.Provider>;
};

export function useDiscipline(): DisciplineContextValue {
  const ctx = useContext(DisciplineContext);
  if (!ctx) throw new Error('useDiscipline must be used inside DisciplineProvider');
  return ctx;
}
