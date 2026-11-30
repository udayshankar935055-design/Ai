import {
  AchievementBadge,
  CompletionRecord,
  DailyActivity,
  DisciplineTask,
  FocusSession,
  HabitLog,
  TaskPriority,
} from '../types/discipline';

export const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const DAY_NAMES_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const TASK_CATEGORIES = [
  'Study',
  'Work',
  'Exercise',
  'Personal',
  'Deep Work',
  'Fitness',
  'Reading',
  'Mindfulness',
  'Health',
  'Projects',
] as const;

export const TASK_COLOR_PALETTE = [
  { label: 'Indigo', value: '#6366F1' },
  { label: 'Violet', value: '#8B5CF6' },
  { label: 'Sapphire', value: '#3B82F6' },
  { label: 'Cyan', value: '#06B6D4' },
  { label: 'Emerald', value: '#10B981' },
  { label: 'Amber', value: '#F59E0B' },
  { label: 'Rose', value: '#F43F5E' },
] as const;

export function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(date: Date, offset: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + offset);
  return copy;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function formatTime12h(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(':').map(Number);
  if (Number.isNaN(hRaw) || Number.isNaN(mRaw)) return hhmm;
  const suffix = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${String(mRaw).padStart(2, '0')} ${suffix}`;
}

export function minutesToTimeStr(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeSnoozedTimes(
  task: DisciplineTask,
  snoozeMinutes: number,
  now: Date = new Date()
): { startTime: string; endTime: string } | null {
  const startMin = timeToMinutes(task.startTime);
  const endMin = timeToMinutes(task.endTime);
  const duration = Math.max(5, endMin - startMin);
  const todayKey = toDateKey(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const scheduledToday = isTaskScheduledForDate(task, todayKey);
  const anchorStart = scheduledToday && startMin < nowMin ? nowMin : startMin;

  const newStartMin = anchorStart + snoozeMinutes;
  if (newStartMin >= 23 * 60 + 55) {
    return null;
  }
  const newEndMin = Math.min(23 * 60 + 59, newStartMin + duration);
  if (newEndMin <= newStartMin) {
    return null;
  }

  return {
    startTime: minutesToTimeStr(newStartMin),
    endTime: minutesToTimeStr(newEndMin),
  };
}

export function formatDurationMinutes(minutes: number): string {
  if (minutes <= 0) return '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function isTaskScheduledForDate(task: DisciplineTask, dateKey: string): boolean {
  if (task.paused) return false;
  if (task.repeatOption === 'once') {
    return task.specificDate === dateKey;
  }
  const dayIndex = parseDateKey(dateKey).getDay();
  return task.daysOfWeek.includes(dayIndex);
}

export function getTasksForDate(tasks: DisciplineTask[], dateKey: string): DisciplineTask[] {
  return tasks
    .filter((t) => isTaskScheduledForDate(t, dateKey))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
}

export function findTaskTimeConflict(
  candidate: {
    id?: string;
    startTime: string;
    endTime: string;
    daysOfWeek: number[];
    repeatOption: string;
    specificDate: string;
    paused?: boolean;
  },
  existingTasks: DisciplineTask[]
): DisciplineTask | null {
  if (candidate.paused) return null;
  const candStart = timeToMinutes(candidate.startTime);
  const candEnd = timeToMinutes(candidate.endTime);

  for (const existing of existingTasks) {
    if (existing.id === candidate.id || existing.paused) continue;

    // Check if they share at least one scheduled day or exact date
    let sharesDay = false;
    if (candidate.repeatOption === 'once' && existing.repeatOption === 'once') {
      sharesDay = candidate.specificDate === existing.specificDate;
    } else if (candidate.repeatOption === 'once' && candidate.specificDate) {
      const dow = parseDateKey(candidate.specificDate).getDay();
      sharesDay = existing.daysOfWeek.includes(dow);
    } else if (existing.repeatOption === 'once' && existing.specificDate) {
      const dow = parseDateKey(existing.specificDate).getDay();
      sharesDay = candidate.daysOfWeek.includes(dow);
    } else {
      sharesDay = candidate.daysOfWeek.some((d) => existing.daysOfWeek.includes(d));
    }

    if (!sharesDay) continue;

    const exStart = timeToMinutes(existing.startTime);
    const exEnd = timeToMinutes(existing.endTime);
    // Overlap check: intervals [candStart, candEnd) and [exStart, exEnd)
    if (candStart < exEnd && candEnd > exStart) {
      return existing;
    }
  }
  return null;
}

export interface RawAiScheduledTask {
  title: string;
  category: string;
  priority: TaskPriority;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  repeatOption: 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';
  specificDate: string;
  description: string;
}

export interface ResolvedAiScheduledTask extends RawAiScheduledTask {
  color: string;
  reminderEnabled: boolean;
  adjustedFrom?: string;
}

export function resolveNonConflictingAiScheduleInputs(
  proposedTasks: RawAiScheduledTask[],
  existingTasks: DisciplineTask[]
): ResolvedAiScheduledTask[] {
  const virtualExisting: DisciplineTask[] = [...existingTasks];
  const accepted: ResolvedAiScheduledTask[] = [];

  for (let i = 0; i < proposedTasks.length; i++) {
    const raw = proposedTasks[i];
    const origStartMin = timeToMinutes(raw.startTime);
    const origEndMin = timeToMinutes(raw.endTime);
    const durationMin = Math.max(15, Math.min(240, origEndMin - origStartMin || 45));

    const hasConflictAt = (candStartMin: number): boolean => {
      const startTime = minutesToTimeStr(candStartMin);
      const endTime = minutesToTimeStr(candStartMin + durationMin);
      return Boolean(
        findTaskTimeConflict(
          {
            startTime,
            endTime,
            daysOfWeek: raw.daysOfWeek,
            repeatOption: raw.repeatOption,
            specificDate: raw.specificDate,
            paused: false,
          },
          virtualExisting
        )
      );
    };

    let chosenStartMin: number | null = null;
    if (!hasConflictAt(origStartMin) && origStartMin + durationMin <= 23 * 60 + 55) {
      chosenStartMin = origStartMin;
    } else {
      // Search forward in 15m steps first, then earlier in the day (06:00..origStartMin)
      for (let s = origStartMin + 15; s + durationMin <= 23 * 60 + 30; s += 15) {
        if (!hasConflictAt(s)) {
          chosenStartMin = s;
          break;
        }
      }
      if (chosenStartMin === null) {
        for (let s = 6 * 60; s + durationMin <= origStartMin; s += 15) {
          if (!hasConflictAt(s)) {
            chosenStartMin = s;
            break;
          }
        }
      }
    }

    if (chosenStartMin === null) continue;

    const finalStart = minutesToTimeStr(chosenStartMin);
    const finalEnd = minutesToTimeStr(chosenStartMin + durationMin);
    const color = TASK_COLOR_PALETTE[(existingTasks.length + i) % TASK_COLOR_PALETTE.length].value;
    const adjustedFrom = chosenStartMin !== origStartMin ? raw.startTime : undefined;

    const resolved: ResolvedAiScheduledTask = {
      ...raw,
      startTime: finalStart,
      endTime: finalEnd,
      color,
      reminderEnabled: true,
      ...(adjustedFrom ? { adjustedFrom } : {}),
    };

    accepted.push(resolved);
    virtualExisting.push({
      id: `virtual_ai_${i}_${Date.now()}`,
      userId: 'virtual',
      title: resolved.title,
      description: resolved.description,
      category: resolved.category,
      priority: resolved.priority,
      startTime: resolved.startTime,
      endTime: resolved.endTime,
      daysOfWeek: resolved.daysOfWeek,
      repeatOption: resolved.repeatOption,
      specificDate: resolved.specificDate,
      color: resolved.color,
      reminderEnabled: true,
      paused: false,
    });
  }

  return accepted;
}

export interface DayMetrics {
  dateKey: string;
  totalTasks: number;
  completedTasks: number;
  missedTasks: number;
  pendingTasks: number;
  plannedMinutes: number;
  completedMinutes: number;
  completionPercentage: number;
  disciplineScore: number;
  onTimeCount: number;
  statusBand: 'excellent' | 'partial' | 'low' | 'none';
}

export function computeDayMetrics(
  dateKey: string,
  tasks: DisciplineTask[],
  completions: CompletionRecord[],
  currentStreak = 0
): DayMetrics {
  const scheduledTasks = getTasksForDate(tasks, dateKey);
  const dayCompletions = completions.filter((c) => c.dateKey === dateKey);
  const completionMap = new Map<string, CompletionRecord>();
  for (const rec of dayCompletions) {
    completionMap.set(rec.taskId, rec);
  }

  // Also include historical completion records whose tasks may have been edited/deleted later
  const scheduledIds = new Set(scheduledTasks.map((t) => t.id));
  const extraHistoricalRecords = dayCompletions.filter((c) => !scheduledIds.has(c.taskId));

  let totalTasks = scheduledTasks.length + extraHistoricalRecords.length;
  let completedTasks = 0;
  let missedTasks = 0;
  let pendingTasks = 0;
  let plannedMinutes = 0;
  let completedMinutes = 0;
  let onTimeCount = 0;

  for (const task of scheduledTasks) {
    const duration = Math.max(1, timeToMinutes(task.endTime) - timeToMinutes(task.startTime));
    plannedMinutes += duration;
    const rec = completionMap.get(task.id);
    if (rec?.status === 'completed') {
      completedTasks += 1;
      completedMinutes += duration;
      if (rec.onTime) onTimeCount += 1;
    } else if (rec?.status === 'missed') {
      missedTasks += 1;
    } else {
      pendingTasks += 1;
    }
  }

  for (const rec of extraHistoricalRecords) {
    plannedMinutes += rec.plannedMinutes;
    if (rec.status === 'completed') {
      completedTasks += 1;
      completedMinutes += rec.plannedMinutes;
      if (rec.onTime) onTimeCount += 1;
    } else if (rec.status === 'missed') {
      missedTasks += 1;
    }
  }

  if (totalTasks === 0) {
    return {
      dateKey,
      totalTasks: 0,
      completedTasks: 0,
      missedTasks: 0,
      pendingTasks: 0,
      plannedMinutes: 0,
      completedMinutes: 0,
      completionPercentage: 0,
      disciplineScore: 0,
      onTimeCount: 0,
      statusBand: 'none',
    };
  }

  const resolvedCount = completedTasks + missedTasks;
  const completionPercentage = Math.round((completedTasks / totalTasks) * 100);

  // Fair discipline scoring (0..100):
  // - Base completion up to 70 pts (weighted against total scheduled tasks)
  // - On-time bonus up to 15 pts
  // - Consistency/streak bonus up to 15 pts (scales up over 7 days)
  // Missed tasks reduce completion ratio gently rather than applying harsh negative penalties.
  const completionPoints = (completedTasks / totalTasks) * 70;
  const onTimePoints = completedTasks > 0 ? (onTimeCount / completedTasks) * 15 : 0;
  const consistencyFactor = Math.min(1, (Math.max(1, currentStreak) + (resolvedCount > 0 ? 1 : 0)) / 8);
  const consistencyPoints = completedTasks > 0 ? consistencyFactor * 15 : 0;

  const disciplineScore = Math.min(
    100,
    Math.max(0, Math.round(completionPoints + onTimePoints + consistencyPoints))
  );

  let statusBand: DayMetrics['statusBand'] = 'none';
  if (resolvedCount === 0 && pendingTasks === totalTasks) {
    // Only pending tasks today: still neutral unless missed or completed
    statusBand = 'none';
  } else if (completionPercentage >= 80) {
    statusBand = 'excellent';
  } else if (completionPercentage >= 40) {
    statusBand = 'partial';
  } else {
    statusBand = 'low';
  }

  return {
    dateKey,
    totalTasks,
    completedTasks,
    missedTasks,
    pendingTasks,
    plannedMinutes,
    completedMinutes,
    completionPercentage,
    disciplineScore,
    onTimeCount,
    statusBand,
  };
}

export function computeStreaks(
  tasks: DisciplineTask[],
  completions: CompletionRecord[],
  todayDateKey: string
): { currentStreak: number; bestStreak: number } {
  if (completions.length === 0) {
    return { currentStreak: 0, bestStreak: 0 };
  }

  // Collect all dates that have recorded activity (sorted ascending)
  const completedByDate = new Map<string, number>();
  for (const rec of completions) {
    if (rec.status === 'completed') {
      completedByDate.set(rec.dateKey, (completedByDate.get(rec.dateKey) || 0) + 1);
    }
  }

  if (completedByDate.size === 0) {
    return { currentStreak: 0, bestStreak: 0 };
  }

  // Evaluate past 365 days up to today
  const today = parseDateKey(todayDateKey);
  let bestStreak = 0;
  let running = 0;

  for (let i = 364; i >= 0; i--) {
    const dk = toDateKey(addDays(today, -i));
    const dayCompleted = completedByDate.get(dk) || 0;
    const scheduledCount = getTasksForDate(tasks, dk).length;

    if (dayCompleted > 0) {
      // A day counts toward streak if at least 1 task was completed and >= 50% of scheduled tasks (or >=1 when schedule changed)
      const ratio = scheduledCount > 0 ? dayCompleted / scheduledCount : 1;
      if (ratio >= 0.5 || dayCompleted >= 1) {
        running += 1;
        if (running > bestStreak) bestStreak = running;
      } else {
        running = 0;
      }
    } else if (scheduledCount > 0 && dk !== todayDateKey) {
      // Missed an active scheduled day prior to today -> resets running streak
      running = 0;
    } else if (dk !== todayDateKey && scheduledCount === 0) {
      // Rest day with no tasks scheduled doesn't break an active streak, but doesn't increment it
    }
  }

  // Current streak walks backwards from today (allowing today to still be in progress)
  let currentStreak = 0;
  for (let i = 0; i < 365; i++) {
    const dk = toDateKey(addDays(today, -i));
    const dayCompleted = completedByDate.get(dk) || 0;
    const scheduledCount = getTasksForDate(tasks, dk).length;

    if (dayCompleted > 0) {
      currentStreak += 1;
    } else if (i === 0) {
      // Today hasn't had a completion yet — check yesterday before breaking streak
      continue;
    } else if (scheduledCount === 0) {
      // Rest day with no tasks
      continue;
    } else {
      break;
    }
  }

  return {
    currentStreak,
    bestStreak: Math.max(bestStreak, currentStreak),
  };
}

export function computeAchievements(
  tasks: DisciplineTask[],
  completions: CompletionRecord[],
  dailyActivities: DailyActivity[],
  currentStreak: number,
  bestStreak: number
): AchievementBadge[] {
  const completedList = completions.filter((c) => c.status === 'completed');
  const totalCompleted = completedList.length;
  const onTimeCompleted = completedList.filter((c) => c.onTime).length;
  const perfectDays = dailyActivities.filter(
    (d) => d.totalTasks >= 2 && d.completedTasks === d.totalTasks
  ).length;
  const activeTaskCount = tasks.filter((t) => !t.paused).length;

  return [
    {
      id: 'first_step',
      title: 'First Commitment',
      description: 'Complete your very first scheduled discipline block.',
      thresholdLabel: '1 task completed',
      unlocked: totalCompleted >= 1,
      progress: Math.min(100, Math.round((totalCompleted / 1) * 100)),
    },
    {
      id: 'architect',
      title: 'Routine Architect',
      description: 'Build a structured daily timetable with 3 or more active blocks.',
      thresholdLabel: '3 active blocks',
      unlocked: activeTaskCount >= 3,
      progress: Math.min(100, Math.round((activeTaskCount / 3) * 100)),
    },
    {
      id: 'streak_3',
      title: 'Three-Day Spark',
      description: 'Maintain daily discipline completions for 3 consecutive days.',
      thresholdLabel: '3-day streak',
      unlocked: bestStreak >= 3 || currentStreak >= 3,
      progress: Math.min(100, Math.round((Math.max(bestStreak, currentStreak) / 3) * 100)),
    },
    {
      id: 'on_time_5',
      title: 'Precision Finisher',
      description: 'Complete 5 scheduled tasks right on time at their end bell.',
      thresholdLabel: '5 on-time tasks',
      unlocked: onTimeCompleted >= 5,
      progress: Math.min(100, Math.round((onTimeCompleted / 5) * 100)),
    },
    {
      id: 'perfect_day',
      title: 'Clean Sweep',
      description: 'Finish 100% of scheduled tasks on a day with 2+ blocks.',
      thresholdLabel: '1 perfect day',
      unlocked: perfectDays >= 1,
      progress: Math.min(100, Math.round((perfectDays / 1) * 100)),
    },
    {
      id: 'streak_7',
      title: 'Iron Week',
      description: 'Sustain a 7-day consistency streak without breaking rhythm.',
      thresholdLabel: '7-day streak',
      unlocked: bestStreak >= 7 || currentStreak >= 7,
      progress: Math.min(100, Math.round((Math.max(bestStreak, currentStreak) / 7) * 100)),
    },
    {
      id: 'momentum_25',
      title: 'Deep Momentum',
      description: 'Log 25 completed discipline sessions across your timetable.',
      thresholdLabel: '25 tasks completed',
      unlocked: totalCompleted >= 25,
      progress: Math.min(100, Math.round((totalCompleted / 25) * 100)),
    },
    {
      id: 'streak_30',
      title: 'Discipline Titan',
      description: 'Achieve a 30-day streak of consistent daily follow-through.',
      thresholdLabel: '30-day streak',
      unlocked: bestStreak >= 30 || currentStreak >= 30,
      progress: Math.min(100, Math.round((Math.max(bestStreak, currentStreak) / 30) * 100)),
    },
  ];
}

export function getScoreLabel(score: number): string {
  if (score >= 85) return 'Peak Consistency';
  if (score >= 70) return 'Strong Discipline';
  if (score >= 45) return 'Building Momentum';
  if (score > 0) return 'Getting Started';
  return 'Ready to Begin';
}

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; dotClass: string; textClass: string }
> = {
  high: { label: 'High Priority', dotClass: 'bg-rose-500', textClass: 'text-rose-500 dark:text-rose-400' },
  medium: { label: 'Medium', dotClass: 'bg-indigo-500', textClass: 'text-indigo-500 dark:text-indigo-400' },
  low: { label: 'Low', dotClass: 'bg-slate-400', textClass: 'text-slate-500 dark:text-slate-400' },
};

export function getTaskPriority(task: Pick<DisciplineTask, 'priority'>): TaskPriority {
  if (task.priority === 'high' || task.priority === 'low') return task.priority;
  return 'medium';
}

export function computeHabitStreak(habitId: string, logs: HabitLog[], todayKey: string): number {
  const completedDates = new Set(
    logs.filter((l) => l.habitId === habitId && l.completed).map((l) => l.dateKey)
  );
  if (completedDates.size === 0) return 0;

  const today = parseDateKey(todayKey);
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const dk = toDateKey(addDays(today, -i));
    if (completedDates.has(dk)) {
      streak += 1;
    } else if (i === 0) {
      // Allow today to still be unchecked without breaking yesterday's streak
      continue;
    } else {
      break;
    }
  }
  return streak;
}

export function getHabitWeeklyCount(
  habitId: string,
  logs: HabitLog[],
  anchorDate: Date = new Date()
): number {
  const dayOfWeek = anchorDate.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = addDays(anchorDate, mondayOffset);

  const weekKeys = new Set<string>();
  for (let i = 0; i < 7; i++) {
    weekKeys.add(toDateKey(addDays(monday, i)));
  }

  return logs.filter(
    (l) => l.habitId === habitId && l.completed && weekKeys.has(l.dateKey)
  ).length;
}

export interface TaskFocusProgress {
  focusedMinutes: number;
  targetMinutes: number;
  sessionCount: number;
  percentage: number;
  status: 'none' | 'in_progress' | 'complete';
}

export function computeTaskFocusProgress(
  task: DisciplineTask,
  focusSessions: FocusSession[],
  dateKey: string
): TaskFocusProgress {
  const targetMinutes = Math.max(
    1,
    timeToMinutes(task.endTime) - timeToMinutes(task.startTime)
  );
  const matching = focusSessions.filter(
    (s) => s.taskId === task.id && s.dateKey === dateKey
  );
  const focusedMinutes = matching.reduce((sum, s) => sum + s.completedMinutes, 0);
  const percentage = Math.min(100, Math.round((focusedMinutes / targetMinutes) * 100));
  const status: TaskFocusProgress['status'] =
    focusedMinutes <= 0 ? 'none' : percentage >= 100 ? 'complete' : 'in_progress';

  return {
    focusedMinutes,
    targetMinutes,
    sessionCount: matching.length,
    percentage,
    status,
  };
}

export type FlowGroupId = 'deep_focus' | 'momentum' | 'quick_wins';

export interface SmartFlowItem {
  task: DisciplineTask;
  durationMinutes: number;
  focusedMinutes: number;
  remainingFocusMinutes: number;
  focusPercentage: number;
  priority: TaskPriority;
  group: FlowGroupId;
  recommendedPomodoros: number;
  isLiveNow: boolean;
}

export interface SmartFlowGroup {
  id: FlowGroupId;
  title: string;
  subtitle: string;
  energyWindow: string;
  totalMinutes: number;
  remainingMinutes: number;
  items: SmartFlowItem[];
}

export interface SmartFocusSchedulePlan {
  scope: 'today' | 'all_active';
  totalTasksAnalyzed: number;
  pendingCount: number;
  completedCount: number;
  totalRemainingMinutes: number;
  estimatedPomodoros: number;
  nextRecommended: SmartFlowItem | null;
  nextReason: string;
  flowTip: string;
  groups: SmartFlowGroup[];
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function classifyFlowGroup(
  priority: TaskPriority,
  durationMinutes: number
): FlowGroupId {
  if ((priority === 'high' && durationMinutes >= 45) || (priority === 'medium' && durationMinutes >= 60)) {
    return 'deep_focus';
  }
  if ((priority === 'high' && durationMinutes < 45) || (priority === 'medium' && durationMinutes >= 25)) {
    return 'momentum';
  }
  return 'quick_wins';
}

export function buildSmartFocusSchedule(params: {
  tasks: DisciplineTask[];
  completions: CompletionRecord[];
  focusSessions: FocusSession[];
  now?: Date;
  scope?: 'today' | 'all_active';
}): SmartFocusSchedulePlan {
  const now = params.now ?? new Date();
  const scope = params.scope ?? 'today';
  const todayKey = toDateKey(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const baseTasks =
    scope === 'today'
      ? getTasksForDate(params.tasks, todayKey)
      : params.tasks
          .filter((t) => !t.paused)
          .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

  const todayCompletions = params.completions.filter((c) => c.dateKey === todayKey);
  const completedIds = new Set(
    todayCompletions.filter((c) => c.status === 'completed').map((c) => c.taskId)
  );
  const missedIds = new Set(
    todayCompletions.filter((c) => c.status === 'missed').map((c) => c.taskId)
  );

  const completedCount =
    scope === 'today' ? baseTasks.filter((t) => completedIds.has(t.id)).length : 0;

  const targetTasks =
    scope === 'today'
      ? baseTasks.filter((t) => !completedIds.has(t.id) && !missedIds.has(t.id))
      : baseTasks;

  const items: SmartFlowItem[] = targetTasks.map((task) => {
    const startMin = timeToMinutes(task.startTime);
    const endMin = timeToMinutes(task.endTime);
    const durationMinutes = Math.max(1, endMin - startMin);
    const priority = getTaskPriority(task);
    const focusDateKey =
      scope === 'all_active' && task.repeatOption === 'once' && task.specificDate
        ? task.specificDate
        : todayKey;
    const fp = computeTaskFocusProgress(task, params.focusSessions, focusDateKey);
    const remainingFocusMinutes = Math.max(0, durationMinutes - fp.focusedMinutes);
    const group = classifyFlowGroup(priority, durationMinutes);
    const recommendedPomodoros = Math.max(
      1,
      Math.ceil((remainingFocusMinutes > 0 ? remainingFocusMinutes : durationMinutes) / 25)
    );
    const isLiveNow = scope === 'today' && nowMinutes >= startMin && nowMinutes < endMin;

    return {
      task,
      durationMinutes,
      focusedMinutes: fp.focusedMinutes,
      remainingFocusMinutes,
      focusPercentage: fp.percentage,
      priority,
      group,
      recommendedPomodoros,
      isLiveNow,
    };
  });

  const deepItems = items
    .filter((i) => i.group === 'deep_focus')
    .sort(
      (a, b) =>
        Number(b.isLiveNow) - Number(a.isLiveNow) ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        b.durationMinutes - a.durationMinutes ||
        timeToMinutes(a.task.startTime) - timeToMinutes(b.task.startTime)
    );

  const momentumItems = items
    .filter((i) => i.group === 'momentum')
    .sort(
      (a, b) =>
        Number(b.isLiveNow) - Number(a.isLiveNow) ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        timeToMinutes(a.task.startTime) - timeToMinutes(b.task.startTime)
    );

  const quickItems = items
    .filter((i) => i.group === 'quick_wins')
    .sort(
      (a, b) =>
        Number(b.isLiveNow) - Number(a.isLiveNow) ||
        a.durationMinutes - b.durationMinutes ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        timeToMinutes(a.task.startTime) - timeToMinutes(b.task.startTime)
    );

  const makeGroup = (
    id: FlowGroupId,
    title: string,
    subtitle: string,
    energyWindow: string,
    list: SmartFlowItem[]
  ): SmartFlowGroup => ({
    id,
    title,
    subtitle,
    energyWindow,
    totalMinutes: list.reduce((s, i) => s + i.durationMinutes, 0),
    remainingMinutes: list.reduce((s, i) => s + i.remainingFocusMinutes, 0),
    items: list,
  });

  const groups: SmartFlowGroup[] = [
    makeGroup(
      'deep_focus',
      '01. Deep Focus Peak',
      'High priority or extended 45m+ blocks',
      'Best for peak focus energy',
      deepItems
    ),
    makeGroup(
      'momentum',
      '02. Priority & Core Sprints',
      'Focused 25–59m blocks & quick high-priority tasks',
      'Ideal mid-flow execution',
      momentumItems
    ),
    makeGroup(
      'quick_wins',
      '03. Quick Wins & Light Flow',
      'Under 25m micro-blocks & low-priority items',
      'Great between heavy blocks',
      quickItems
    ),
  ];

  // Pick single best next task to start right now
  let nextRecommended: SmartFlowItem | null = null;
  let nextReason = '';

  if (items.length > 0) {
    const scored = [...items].sort((a, b) => {
      const aLiveScore = a.isLiveNow ? 0 : 1;
      const bLiveScore = b.isLiveNow ? 0 : 1;
      if (aLiveScore !== bLiveScore) return aLiveScore - bLiveScore;

      const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (prioDiff !== 0) return prioDiff;

      const aUpcoming = timeToMinutes(a.task.startTime) >= nowMinutes - 15 ? 0 : 1;
      const bUpcoming = timeToMinutes(b.task.startTime) >= nowMinutes - 15 ? 0 : 1;
      if (scope === 'today' && aUpcoming !== bUpcoming) return aUpcoming - bUpcoming;

      if (a.focusPercentage !== b.focusPercentage) return a.focusPercentage - b.focusPercentage;
      return timeToMinutes(a.task.startTime) - timeToMinutes(b.task.startTime);
    });

    nextRecommended = scored[0];
    const pLabel = PRIORITY_META[nextRecommended.priority].label;
    if (nextRecommended.isLiveNow) {
      nextReason = `Active right now · ${pLabel} · ${formatDurationMinutes(nextRecommended.durationMinutes)} (${nextRecommended.focusPercentage}% focused)`;
    } else if (nextRecommended.group === 'deep_focus') {
      nextReason = `${pLabel} anchor block · ${formatDurationMinutes(nextRecommended.durationMinutes)} (~${nextRecommended.recommendedPomodoros} Pomodoro${nextRecommended.recommendedPomodoros > 1 ? 's' : ''})`;
    } else if (nextRecommended.group === 'quick_wins') {
      nextReason = `Fast ${formatDurationMinutes(nextRecommended.durationMinutes)} win to keep your streak moving`;
    } else {
      nextReason = `${pLabel} · ${formatDurationMinutes(nextRecommended.durationMinutes)} block at ${formatTime12h(nextRecommended.task.startTime)}`;
    }
  }

  // Diagnostic flow optimization tip from real task spacing
  const chronoPending = [...items].sort(
    (a, b) => timeToMinutes(a.task.startTime) - timeToMinutes(b.task.startTime)
  );
  let backToBackPair: [SmartFlowItem, SmartFlowItem] | null = null;
  for (let i = 0; i < chronoPending.length - 1; i++) {
    const cur = chronoPending[i];
    const nxt = chronoPending[i + 1];
    const gap = timeToMinutes(nxt.task.startTime) - timeToMinutes(cur.task.endTime);
    if (cur.durationMinutes >= 50 && nxt.durationMinutes >= 50 && gap >= 0 && gap < 10) {
      backToBackPair = [cur, nxt];
      break;
    }
  }

  let flowTip = '';
  if (items.length === 0) {
    flowTip =
      completedCount > 0
        ? `All ${completedCount} scheduled blocks for today are resolved.`
        : 'Add tasks with priorities and durations to generate your daily flow order.';
  } else if (backToBackPair) {
    flowTip = `Back-to-back long sessions detected (${backToBackPair[0].task.title} → ${backToBackPair[1].task.title}). Take a 5–10m stretch break between them.`;
  } else if (deepItems.length >= 2) {
    flowTip = `${deepItems.length} deep-focus blocks queued. Complete one Peak block before moving to Quick Wins.`;
  } else if (deepItems.length === 0 && quickItems.length > 0) {
    flowTip = `Low-friction flow day — batch your ${quickItems.length} quick win${quickItems.length > 1 ? 's' : ''} in a single 25m focus sprint.`;
  } else {
    const activeGroups = groups.filter((g) => g.items.length > 0);
    flowTip =
      activeGroups.length >= 2
        ? `Optimal flow: start with ${activeGroups[0].title.replace(/^\d+\.\s*/, '')}, then step down to ${activeGroups[1].title.replace(/^\d+\.\s*/, '')}.`
        : `Single-tier flow: ${formatDurationMinutes(items.reduce((s, i) => s + i.remainingFocusMinutes, 0))} of remaining focus work.`;
  }

  const totalRemainingMinutes = items.reduce((s, i) => s + i.remainingFocusMinutes, 0);
  const estimatedPomodoros =
    totalRemainingMinutes > 0 ? Math.ceil(totalRemainingMinutes / 25) : 0;

  return {
    scope,
    totalTasksAnalyzed: baseTasks.length,
    pendingCount: items.length,
    completedCount,
    totalRemainingMinutes,
    estimatedPomodoros,
    nextRecommended,
    nextReason,
    flowTip,
    groups,
  };
}

