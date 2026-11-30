import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Lock,
  Mic,
  Plus,
  ShieldCheck,
  Sparkles,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDiscipline } from '../context/DisciplineContext';
import { DisciplineTask } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  PRIORITY_META,
  addDays,
  computeAchievements,
  computeDayMetrics,
  computeStreaks,
  computeTaskFocusProgress,
  formatDurationMinutes,
  formatTime12h,
  getScoreLabel,
  getTaskPriority,
  getTasksForDate,
  timeToMinutes,
  toDateKey,
} from '../utils/disciplineEngine';
import { DailySummaryCard } from './DailySummaryCard';
import { ProgressRing, TaskFocusRing } from './ProgressRing';
import { MissReasonDialog } from './ReminderPromptModal';
import { SmartFocusScheduleCard } from './SmartFocusScheduleCard';
import {
  LongPressTaskItem,
  TaskContextMenu,
  TaskContextMenuState,
} from './TaskContextMenu';
import { TaskQuickActionMenu } from './TaskQuickActionMenu';

interface DashboardViewProps {
  onOpenNewTask: () => void;
  onOpenVoiceAssistant?: () => void;
  onNavigateTab: (tab: 'dashboard' | 'timetable' | 'focus' | 'reports' | 'coach' | 'settings') => void;
  onStartFocusTask: (task: DisciplineTask) => void;
}

const LiveClockBadge: React.FC = () => {
  const [clockTime, setClockTime] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setClockTime(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const formattedTime = clockTime.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return (
    <div className="px-3.5 sm:px-4 py-2.5 rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 flex items-center gap-2.5">
      <Clock className="w-4 h-4 text-indigo-500" />
      <span className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
        {formattedTime}
      </span>
    </div>
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenNewTask,
  onOpenVoiceAssistant,
  onNavigateTab,
  onStartFocusTask,
}) => {
  const { profile } = useAuth();
  const {
    tasks,
    completions,
    dailyActivities,
    focusSessions,
    habits,
    habitLogs,
    dataLoading,
    recordTaskOutcome,
    clearTaskOutcome,
    snoozeTask,
    deleteTask,
  } = useDiscipline();
  const [now, setNow] = useState(() => new Date());
  const [missTargetTask, setMissTargetTask] = useState<DisciplineTask | null>(null);
  const [quickNotice, setQuickNotice] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<TaskContextMenuState | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = new Date();
      setNow((prev) => {
        if (
          prev.getFullYear() === next.getFullYear() &&
          prev.getMonth() === next.getMonth() &&
          prev.getDate() === next.getDate() &&
          prev.getHours() === next.getHours() &&
          prev.getMinutes() === next.getMinutes()
        ) {
          return prev;
        }
        return next;
      });
    }, 10_000);
    return () => window.clearInterval(id);
  }, []);

  const todayKey = toDateKey(now);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const { currentStreak, bestStreak } = useMemo(
    () => computeStreaks(tasks, completions, todayKey),
    [tasks, completions, todayKey]
  );

  const todayMetrics = useMemo(
    () => computeDayMetrics(todayKey, tasks, completions, currentStreak),
    [todayKey, tasks, completions, currentStreak]
  );

  const todayTasks = useMemo(() => getTasksForDate(tasks, todayKey), [tasks, todayKey]);

  const completionMap = useMemo(() => {
    const map = new Map<string, (typeof completions)[number]>();
    for (const c of completions) {
      if (c.dateKey === todayKey) map.set(c.taskId, c);
    }
    return map;
  }, [completions, todayKey]);

  // Weekly 7-day rolling real data
  const weeklySeries = useMemo(() => {
    const baseDate = new Date(`${todayKey}T12:00:00`);
    const items = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(baseDate, -i);
      const dk = toDateKey(d);
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      items.push({
        dateKey: dk,
        label: DAY_NAMES_SHORT[d.getDay()],
        score: m.disciplineScore,
        completionPct: m.completionPercentage,
        total: m.totalTasks,
        completed: m.completedTasks,
      });
    }
    return items;
  }, [todayKey, tasks, completions, currentStreak]);

  const weeklyProgress = useMemo(() => {
    const activeDays = weeklySeries.filter((d) => d.total > 0);
    if (activeDays.length === 0) return { avgPct: 0, avgScore: 0, totalCompleted: 0, totalScheduled: 0 };
    const totalCompleted = activeDays.reduce((s, d) => s + d.completed, 0);
    const totalScheduled = activeDays.reduce((s, d) => s + d.total, 0);
    const avgScore = Math.round(activeDays.reduce((s, d) => s + d.score, 0) / activeDays.length);
    const avgPct = totalScheduled > 0 ? Math.round((totalCompleted / totalScheduled) * 100) : 0;
    return { avgPct, avgScore, totalCompleted, totalScheduled };
  }, [weeklySeries]);

  // Current calendar week (Monday - Sunday) Completed vs Pending breakdown
  const currentWeekExecution = useMemo(() => {
    const baseDate = new Date(`${todayKey}T12:00:00`);
    const dayOfWeek = baseDate.getDay(); // 0 = Sun ... 6 = Sat
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = addDays(baseDate, mondayOffset);

    let completed = 0;
    let pending = 0;
    let missed = 0;
    let total = 0;

    for (let i = 0; i < 7; i++) {
      const dk = toDateKey(addDays(monday, i));
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      completed += m.completedTasks;
      pending += m.pendingTasks;
      missed += m.missedTasks;
      total += m.totalTasks;
    }

    const completionRatioPct =
      total > 0 ? Math.round((completed / total) * 100) : 0;

    const sunday = addDays(monday, 6);
    const rangeLabel = `${monday.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    })} – ${sunday.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    })}`;

    return {
      completed,
      pending,
      missed,
      total,
      completionRatioPct,
      rangeLabel,
    };
  }, [todayKey, tasks, completions, currentStreak]);

  // Monthly real data
  const monthlyProgress = useMemo(() => {
    const baseDate = new Date(`${todayKey}T12:00:00`);
    const year = baseDate.getFullYear();
    const month = baseDate.getMonth();
    const daysSoFar = baseDate.getDate();
    let totalCompleted = 0;
    let totalScheduled = 0;
    let scoreSum = 0;
    let activeDays = 0;

    for (let day = 1; day <= daysSoFar; day++) {
      const dk = toDateKey(new Date(year, month, day));
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      if (m.totalTasks > 0) {
        totalScheduled += m.totalTasks;
        totalCompleted += m.completedTasks;
        scoreSum += m.disciplineScore;
        activeDays += 1;
      }
    }

    return {
      avgScore: activeDays > 0 ? Math.round(scoreSum / activeDays) : 0,
      completionPct: totalScheduled > 0 ? Math.round((totalCompleted / totalScheduled) * 100) : 0,
      totalCompleted,
      totalScheduled,
    };
  }, [todayKey, tasks, completions, currentStreak]);

  const achievements = useMemo(
    () => computeAchievements(tasks, completions, dailyActivities, currentStreak, bestStreak),
    [tasks, completions, dailyActivities, currentStreak, bestStreak]
  );

  const focusAndHabitToday = useMemo(() => {
    const focusMinutes = focusSessions
      .filter((s) => s.dateKey === todayKey)
      .reduce((sum, s) => sum + s.completedMinutes, 0);
    const activeHabits = habits.filter((h) => !h.archived);
    const completedHabits = activeHabits.filter((h) =>
      habitLogs.some((l) => l.habitId === h.id && l.dateKey === todayKey && l.completed)
    ).length;
    return {
      focusMinutes,
      activeHabitsCount: activeHabits.length,
      completedHabitsCount: completedHabits,
    };
  }, [focusSessions, habitLogs, habits, todayKey]);

  const weeklyGoalTasks = profile?.weeklyGoalTasks ?? 20;
  const monthlyGoalTasks = profile?.monthlyGoalTasks ?? 80;
  const weeklyGoalPct = Math.min(
    100,
    Math.round((currentWeekExecution.completed / Math.max(1, weeklyGoalTasks)) * 100)
  );
  const monthlyGoalPct = Math.min(
    100,
    Math.round((monthlyProgress.totalCompleted / Math.max(1, monthlyGoalTasks)) * 100)
  );

  const formattedDate = useMemo(
    () =>
      new Date(`${todayKey}T12:00:00`).toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
    [todayKey]
  );

  if (dataLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-20 rounded-2xl bg-slate-200 dark:bg-slate-800/60" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="h-36 rounded-2xl bg-slate-200 dark:bg-slate-800/60" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
            {formattedDate}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold font-display text-slate-900 dark:text-white tracking-tight mt-0.5">
            Welcome back, {profile?.displayName?.split(' ')[0] || 'Student'}
          </h1>
        </div>
        <div className="flex items-center gap-2.5 sm:gap-3 self-start sm:self-auto flex-wrap">
          <LiveClockBadge />
          {onOpenVoiceAssistant && (
            <button
              type="button"
              onClick={onOpenVoiceAssistant}
              className="min-h-[44px] px-3.5 sm:px-4 rounded-xl bg-indigo-500/10 border border-indigo-500/35 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-4 h-4" />
              <span>Voice AI</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewTask}
            className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold flex items-center gap-2 hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Task
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Daily Discipline Score */}
        <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Daily Discipline Score
            </p>
            <p className="text-lg font-bold font-display text-slate-900 dark:text-white">
              {getScoreLabel(todayMetrics.disciplineScore)}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatDurationMinutes(todayMetrics.completedMinutes)} /{' '}
              {formatDurationMinutes(todayMetrics.plannedMinutes)} planned
            </p>
          </div>
          <ProgressRing
            value={todayMetrics.disciplineScore}
            size={96}
            strokeWidth={9}
            label={`${todayMetrics.disciplineScore}`}
            sublabel="of 100"
          />
        </div>

        {/* Today's Completion */}
        <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 flex items-center justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Today&apos;s Execution
            </p>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                {todayMetrics.completedTasks}/{todayMetrics.totalTasks}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">tasks</span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{todayMetrics.pendingTasks} pending</span>
              <span aria-hidden="true">·</span>
              <span>{todayMetrics.missedTasks} missed</span>
            </div>
          </div>
          <ProgressRing
            value={todayMetrics.completionPercentage}
            size={96}
            strokeWidth={9}
            label={`${todayMetrics.completionPercentage}%`}
            sublabel="done"
          />
        </div>

        {/* Discipline Streak Counter */}
        {(() => {
          const nextTarget = currentStreak < 3 ? 3 : currentStreak < 7 ? 7 : 30;
          const nextTitle =
            nextTarget === 3
              ? 'Three-Day Spark'
              : nextTarget === 7
                ? 'Iron Week'
                : 'Discipline Titan';
          const milestonePct = Math.min(100, Math.round((currentStreak / nextTarget) * 100));
          const todayProtected = todayMetrics.completedTasks > 0;
          return (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 flex flex-col justify-between gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                    <Flame className="w-4 h-4" />
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Discipline Streak
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                    todayProtected
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3" />
                  {todayProtected ? 'Protected Today' : '1 Task to Extend'}
                </span>
              </div>

              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="flex items-baseline gap-1.5">
                    <p className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white leading-none">
                      {currentStreak}
                    </p>
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {currentStreak === 1 ? 'day' : 'days'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Current Run
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold font-display tabular-nums text-indigo-600 dark:text-indigo-400 leading-none">
                    {bestStreak}d
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Best Streak</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 truncate">
                    Next: {nextTitle}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                    {Math.min(currentStreak, nextTarget)}/{nextTarget}d
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 transition-all duration-500"
                    style={{ width: `${milestonePct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })()}

        {/* Weekly & Monthly Progress */}
        <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Weekly &amp; Monthly Pace
            </p>
            <TrendingUp className="w-4 h-4 text-blue-500" />
          </div>
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-300 font-medium">7-Day Progress</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                  {weeklyProgress.avgPct}% ({weeklyProgress.totalCompleted}/{weeklyProgress.totalScheduled})
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-500 transition-all duration-500"
                  style={{ width: `${weeklyProgress.avgPct}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-300 font-medium">Month-to-Date</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                  {monthlyProgress.completionPct}% ({monthlyProgress.totalCompleted}/{monthlyProgress.totalScheduled})
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-all duration-500"
                  style={{ width: `${monthlyProgress.completionPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Daily Summary AI Morning Briefing */}
      <DailySummaryCard
        userId={profile?.uid || 'guest'}
        displayName={profile?.displayName || 'Student'}
        todayKey={todayKey}
        hourOfDay={now.getHours()}
        currentMinutes={currentMinutes}
        todayTasks={todayTasks}
        completions={completions}
        currentStreak={currentStreak}
        focusMinutesToday={focusAndHabitToday.focusMinutes}
      />

      {/* Main Content Split: Today's Schedule + Smart Focus Schedule | Right Column */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          {/* Today's Timetable Queue */}
          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Today&apos;s Timetable
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Mark each block YES or NO to update your score
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('timetable')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Manage All
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {quickNotice && (
            <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 px-3.5 py-2 text-xs text-indigo-600 dark:text-indigo-300 flex items-center justify-between gap-2">
              <span>{quickNotice}</span>
              <button
                type="button"
                onClick={() => setQuickNotice('')}
                className="text-xs font-semibold hover:underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {todayTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700/80 p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No tasks scheduled for today yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Create your first timetable block (like Study Time 9:00 AM – 10:00 AM) to activate reminders and discipline tracking.
              </p>
              <button
                type="button"
                onClick={onOpenNewTask}
                className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create First Task
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {todayTasks.map((task) => {
                const record = completionMap.get(task.id);
                const startMin = timeToMinutes(task.startTime);
                const endMin = timeToMinutes(task.endTime);
                const isLive = currentMinutes >= startMin && currentMinutes < endMin && !record;
                const priority = getTaskPriority(task);
                const pMeta = PRIORITY_META[priority];
                const focusProgress = computeTaskFocusProgress(task, focusSessions, todayKey);

                return (
                  <LongPressTaskItem
                    key={task.id}
                    onLongPress={(x, y) =>
                      setContextMenu({
                        task,
                        x,
                        y,
                        completionStatus: record?.status,
                      })
                    }
                    className="py-3.5 px-1.5 -mx-1.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors active:bg-slate-100/80 dark:active:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <TaskFocusRing
                        percentage={focusProgress.percentage}
                        focusedMinutes={focusProgress.focusedMinutes}
                        targetMinutes={focusProgress.targetMinutes}
                        status={focusProgress.status}
                        accentColor={task.color || '#6366F1'}
                        size={40}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: task.color || '#6366F1' }}
                            aria-hidden="true"
                          />
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {task.title}
                          </p>
                          {priority === 'high' && (
                            <span className={`text-[11px] font-semibold ${pMeta.textClass}`}>
                              · High Priority
                            </span>
                          )}
                          {isLive && (
                            <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                              · In Progress
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {formatTime12h(task.startTime)} – {formatTime12h(task.endTime)} · {task.category}
                          {focusProgress.focusedMinutes > 0
                            ? ` · ${formatDurationMinutes(focusProgress.focusedMinutes)}/${formatDurationMinutes(focusProgress.targetMinutes)} focus`
                            : ' · 0% focus'}
                          {record?.status === 'completed' && ' · Completed'}
                          {record?.status === 'missed' && ' · Not Completed'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {!record && (
                        <button
                          type="button"
                          onClick={() => onStartFocusTask(task)}
                          title="Start Focus Timer for this task"
                          className="min-h-[38px] px-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Timer className="w-3.5 h-3.5" />
                          Focus
                        </button>
                      )}
                      {record?.status === 'completed' ? (
                        <button
                          type="button"
                          onClick={() => setMissTargetTask(task)}
                          className="min-h-[38px] px-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Done
                        </button>
                      ) : record?.status === 'missed' ? (
                        <button
                          type="button"
                          onClick={() =>
                            void recordTaskOutcome({
                              task,
                              dateKey: todayKey,
                              status: 'completed',
                            })
                          }
                          className="min-h-[38px] px-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Missed
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void recordTaskOutcome({
                                task,
                                dateKey: todayKey,
                                status: 'completed',
                              })
                            }
                            className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            YES
                          </button>
                          <button
                            type="button"
                            onClick={() => setMissTargetTask(task)}
                            className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-700 dark:text-slate-300 hover:text-rose-500 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            NO
                          </button>
                        </>
                      )}
                      <TaskQuickActionMenu
                        task={task}
                        dateKey={todayKey}
                        completionStatus={record?.status}
                        onFeedback={(msg) => setQuickNotice(msg)}
                      />
                    </div>
                  </LongPressTaskItem>
                );
              })}
            </div>
          )}
          </div>

          <SmartFocusScheduleCard
            tasks={tasks}
            completions={completions}
            focusSessions={focusSessions}
            now={now}
            onStartFocusTask={onStartFocusTask}
            onOpenNewTask={onOpenNewTask}
            onNavigateCoach={() => onNavigateTab('coach')}
            onCompleteTask={(task) =>
              void recordTaskOutcome({
                task,
                dateKey: todayKey,
                status: 'completed',
              })
            }
            onTaskLongPress={(task, x, y) =>
              setContextMenu({
                task,
                x,
                y,
                completionStatus: completionMap.get(task.id)?.status,
              })
            }
          />
        </div>

        {/* Right Column: Current Week Summary + Weekly Chart + AI Teacher Quick Entry */}
        <div className="lg:col-span-5 space-y-6">
          {/* Focus & Goals Snapshot Card */}
          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-indigo-500" />
                <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                  Focus, Habits &amp; Goals
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('focus')}
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Open Focus
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Focus Today</p>
                <p className="text-xl font-bold font-display tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {formatDurationMinutes(focusAndHabitToday.focusMinutes)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Daily Habits</p>
                <p className="text-xl font-bold font-display tabular-nums text-emerald-500 mt-0.5">
                  {focusAndHabitToday.completedHabitsCount}/{focusAndHabitToday.activeHabitsCount}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">Weekly Task Goal</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                    {currentWeekExecution.completed}/{weeklyGoalTasks} ({weeklyGoalPct}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-500"
                    style={{ width: `${weeklyGoalPct}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">Monthly Task Goal</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                    {monthlyProgress.totalCompleted}/{monthlyGoalTasks} ({monthlyGoalPct}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500"
                    style={{ width: `${monthlyGoalPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Current Week Completed vs Pending Summary Card */}
          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 flex items-center justify-between gap-4">
            <div className="space-y-3 min-w-0">
              <div>
                <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  Current Week · {currentWeekExecution.rangeLabel}
                </p>
                <h2 className="text-base font-bold font-display text-slate-900 dark:text-white mt-0.5">
                  Weekly Task Progress
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-0.5">
                <div>
                  <p className="text-2xl font-bold font-display tabular-nums text-emerald-500">
                    {currentWeekExecution.completed}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Completed</p>
                </div>
                <div>
                  <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                    {currentWeekExecution.pending}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Pending</p>
                </div>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {currentWeekExecution.total} scheduled this week
                {currentWeekExecution.missed > 0 ? ` · ${currentWeekExecution.missed} missed` : ''}
              </p>
            </div>

            <ProgressRing
              value={currentWeekExecution.completionRatioPct}
              size={104}
              strokeWidth={10}
              label={`${currentWeekExecution.completionRatioPct}%`}
              sublabel="done"
            />
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                  7-Day Discipline Trend
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Average score: {weeklyProgress.avgScore}/100
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('reports')}
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Full Reports
              </button>
            </div>

            <div className="grid grid-cols-7 gap-2 items-end h-36 pt-4">
              {weeklySeries.map((bar) => {
                const heightPct = bar.total > 0 ? Math.max(10, bar.score) : 4;
                const isToday = bar.dateKey === todayKey;
                return (
                  <div key={bar.dateKey} className="flex flex-col items-center gap-2 h-full justify-end">
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {bar.total > 0 ? bar.score : '—'}
                    </span>
                    <div className="w-full max-w-[32px] flex-1 flex items-end">
                      <div
                        className={`w-full rounded-t-lg transition-all duration-500 ${
                          bar.total === 0
                            ? 'bg-slate-200 dark:bg-slate-800'
                            : isToday
                              ? 'bg-gradient-to-t from-indigo-600 to-blue-400'
                              : 'bg-indigo-500/70 dark:bg-indigo-500/60'
                        }`}
                        style={{ height: `${heightPct}%` }}
                        title={`${bar.dateKey}: ${bar.completed}/${bar.total} tasks (${bar.score} score)`}
                      />
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        isToday
                          ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {bar.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Achievement Badges & AI Assistant */}
          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                  Achievement Badges
                </h2>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[11px] font-mono tabular-nums font-semibold">
                  {achievements.filter((a) => a.unlocked).length}/{achievements.length} Unlocked
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('reports')}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  View All
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {achievements.map((badge) => (
                <div
                  key={badge.id}
                  title={badge.description}
                  className={`rounded-xl p-3 border space-y-2 transition-colors ${
                    badge.unlocked
                      ? 'bg-gradient-to-br from-amber-500/12 via-indigo-500/8 to-transparent border-amber-500/35'
                      : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800/80 opacity-85'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {badge.unlocked ? (
                        <Award className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {badge.title}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {badge.progress}%
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {badge.unlocked ? 'Unlocked' : badge.thresholdLabel}
                  </p>

                  <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        badge.unlocked
                          ? 'bg-gradient-to-r from-amber-500 to-emerald-500'
                          : 'bg-indigo-500/75'
                      }`}
                      style={{ width: `${badge.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('coach')}
              className="w-full min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-indigo-500" />
              Open Voice &amp; AI Assistant
            </button>
          </div>
        </div>
      </div>

      <MissReasonDialog
        task={missTargetTask}
        dateKey={todayKey}
        onClose={() => setMissTargetTask(null)}
      />

      <TaskContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        startFocusLabel="Start Focus Now"
        completeLabel="Mark as Completed"
        onStartFocus={(task) => onStartFocusTask(task)}
        onDelay15={async (task) => {
          try {
            const next = await snoozeTask(task, 15);
            setQuickNotice(
              `Delayed "${task.title}" by 15 mins to ${next.startTime} – ${next.endTime}.`
            );
          } catch (err) {
            setQuickNotice(
              err instanceof Error ? err.message : 'Unable to delay this task by 15 mins.'
            );
          }
        }}
        onComplete={async (task, currentStatus) => {
          if (currentStatus === 'completed') {
            await clearTaskOutcome(task, todayKey);
            setQuickNotice(`Marked "${task.title}" as pending.`);
          } else {
            await recordTaskOutcome({
              task,
              dateKey: todayKey,
              status: 'completed',
            });
            setQuickNotice(`Completed "${task.title}".`);
          }
        }}
        onDelete={async (task) => {
          await deleteTask(task);
          setQuickNotice(`Deleted "${task.title}".`);
        }}
      />
    </div>
  );
};
