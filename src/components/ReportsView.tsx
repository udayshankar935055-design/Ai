import React, { useMemo, useState } from 'react';
import {
  Award,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Timer,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { useDiscipline } from '../context/DisciplineContext';
import {
  DAY_NAMES_SHORT,
  addDays,
  computeAchievements,
  computeDayMetrics,
  computeStreaks,
  formatDurationMinutes,
  formatTime12h,
  parseDateKey,
  toDateKey,
} from '../utils/disciplineEngine';
import { triggerCsvDownload } from '../utils/csvScheduleImport';
import { ProgressRing } from './ProgressRing';

type ReportTab = 'daily' | 'weekly' | 'monthly' | 'calendar' | 'badges';

export const ReportsView: React.FC = () => {
  const { tasks, completions, dailyActivities, focusSessions } = useDiscipline();
  const [subTab, setSubTab] = useState<ReportTab>('daily');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => toDateKey(new Date()));
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const todayKey = toDateKey(new Date());
  const { currentStreak, bestStreak } = useMemo(
    () => computeStreaks(tasks, completions, todayKey),
    [tasks, completions, todayKey]
  );

  // Daily Report data
  const dailyReport = useMemo(
    () => computeDayMetrics(selectedDateKey, tasks, completions, currentStreak),
    [selectedDateKey, tasks, completions, currentStreak]
  );

  const dailyRecords = useMemo(
    () =>
      completions
        .filter((c) => c.dateKey === selectedDateKey)
        .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart)),
    [completions, selectedDateKey]
  );

  // Weekly Report data (Mon..Sun containing today + weekOffset*7)
  const weeklyData = useMemo(() => {
    const anchor = addDays(new Date(), weekOffset * 7);
    const dayOfWeek = anchor.getDay(); // 0=Sun..6=Sat
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = addDays(anchor, mondayOffset);

    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      const dk = toDateKey(d);
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      days.push({
        dateKey: dk,
        shortLabel: DAY_NAMES_SHORT[d.getDay()],
        fullLabel: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
        ...m,
      });
    }

    const active = days.filter((d) => d.totalTasks > 0);
    const totalCompleted = days.reduce((s, d) => s + d.completedTasks, 0);
    const totalMissed = days.reduce((s, d) => s + d.missedTasks, 0);
    const totalScheduled = days.reduce((s, d) => s + d.totalTasks, 0);
    const weeklyAvgScore =
      active.length > 0
        ? Math.round(active.reduce((s, d) => s + d.disciplineScore, 0) / active.length)
        : 0;
    const weeklyAvgPct =
      totalScheduled > 0 ? Math.round((totalCompleted / totalScheduled) * 100) : 0;

    const sortedByPerf = [...active].sort(
      (a, b) => b.disciplineScore - a.disciplineScore || b.completionPercentage - a.completionPercentage
    );

    const bestDay = sortedByPerf.length > 0 ? sortedByPerf[0] : null;
    const weakestDay = sortedByPerf.length > 1 ? sortedByPerf[sortedByPerf.length - 1] : null;

    return {
      rangeLabel: `${days[0].fullLabel} – ${days[6].fullLabel}`,
      days,
      totalCompleted,
      totalMissed,
      totalScheduled,
      weeklyAvgScore,
      weeklyAvgPct,
      bestDay,
      weakestDay,
    };
  }, [weekOffset, tasks, completions, currentStreak]);

  // Monthly Report data
  const monthlyData = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const todayDate = new Date();
    const isCurrentMonth =
      todayDate.getFullYear() === year && todayDate.getMonth() === month;
    const maxDayToEval = isCurrentMonth ? todayDate.getDate() : daysInMonth;

    const dayStats = [];
    for (let day = 1; day <= maxDayToEval; day++) {
      const dk = toDateKey(new Date(year, month, day));
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      dayStats.push(m);
    }

    const active = dayStats.filter((d) => d.totalTasks > 0);
    const totalCompleted = dayStats.reduce((s, d) => s + d.completedTasks, 0);
    const totalMissed = dayStats.reduce((s, d) => s + d.missedTasks, 0);
    const totalScheduled = dayStats.reduce((s, d) => s + d.totalTasks, 0);
    const monthlyScore =
      active.length > 0
        ? Math.round(active.reduce((s, d) => s + d.disciplineScore, 0) / active.length)
        : 0;
    const monthlyPct =
      totalScheduled > 0 ? Math.round((totalCompleted / totalScheduled) * 100) : 0;

    const bestDay =
      active.length > 0
        ? [...active].sort(
            (a, b) => b.disciplineScore - a.disciplineScore || b.completionPercentage - a.completionPercentage
          )[0]
        : null;

    // Previous month comparison
    const prevMonthDate = new Date(year, month - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonth = prevMonthDate.getMonth();
    const prevDaysCount = new Date(prevYear, prevMonth + 1, 0).getDate();
    let prevActive = 0;
    let prevScoreSum = 0;
    let prevScheduled = 0;
    let prevCompleted = 0;

    for (let day = 1; day <= prevDaysCount; day++) {
      const dk = toDateKey(new Date(prevYear, prevMonth, day));
      const m = computeDayMetrics(dk, tasks, completions, currentStreak);
      if (m.totalTasks > 0 && (m.completedTasks > 0 || m.missedTasks > 0)) {
        prevActive += 1;
        prevScoreSum += m.disciplineScore;
        prevScheduled += m.totalTasks;
        prevCompleted += m.completedTasks;
      }
    }

    const prevAvgScore = prevActive > 0 ? Math.round(prevScoreSum / prevActive) : null;
    const prevPct = prevScheduled > 0 ? Math.round((prevCompleted / prevScheduled) * 100) : null;

    return {
      monthLabel: calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      daysInMonth,
      monthlyScore,
      monthlyPct,
      totalCompleted,
      totalMissed,
      totalScheduled,
      bestDay,
      scoreDelta: prevAvgScore !== null ? monthlyScore - prevAvgScore : null,
      pctDelta: prevPct !== null ? monthlyPct - prevPct : null,
    };
  }, [calendarMonth, tasks, completions, currentStreak]);

  // Color-Coded Calendar cells
  const calendarCells = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: Array<{
      empty?: boolean;
      dateKey?: string;
      dayNumber?: number;
      metrics?: ReturnType<typeof computeDayMetrics>;
    }> = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ empty: true });
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dk = toDateKey(new Date(year, month, day));
      const isFuture = dk > todayKey;
      const metrics = computeDayMetrics(dk, tasks, completions, currentStreak);
      // Future dates with no completions stay gray ('none')
      const effectiveBand =
        isFuture && metrics.completedTasks === 0 && metrics.missedTasks === 0
          ? 'none'
          : metrics.statusBand;
      cells.push({
        dateKey: dk,
        dayNumber: day,
        metrics: { ...metrics, statusBand: effectiveBand },
      });
    }

    return cells;
  }, [calendarMonth, todayKey, tasks, completions, currentStreak]);

  const achievements = useMemo(
    () => computeAchievements(tasks, completions, dailyActivities, currentStreak, bestStreak),
    [tasks, completions, dailyActivities, currentStreak, bestStreak]
  );

  const weeklyAnalytics = useMemo(() => {
    const dayKeys = new Set(weeklyData.days.map((d) => d.dateKey));
    const focusMins = focusSessions
      .filter((s) => dayKeys.has(s.dateKey))
      .reduce((sum, s) => sum + s.completedMinutes, 0);

    const catMap = new Map<string, { completed: number; total: number }>();
    for (const rec of completions) {
      if (!dayKeys.has(rec.dateKey)) continue;
      const entry = catMap.get(rec.category) || { completed: 0, total: 0 };
      entry.total += 1;
      if (rec.status === 'completed') entry.completed += 1;
      catMap.set(rec.category, entry);
    }

    const categories = Array.from(catMap.entries())
      .map(([name, stats]) => ({
        name,
        completed: stats.completed,
        total: stats.total,
        pct: stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    return { focusMins, categories };
  }, [completions, focusSessions, weeklyData.days]);

  const handleExportWeeklyCsv = () => {
    const header = 'dateKey,day,totalTasks,completedTasks,missedTasks,completionPct,disciplineScore,plannedMinutes,completedMinutes';
    const rows = weeklyData.days.map((d) =>
      [
        d.dateKey,
        d.shortLabel,
        d.totalTasks,
        d.completedTasks,
        d.missedTasks,
        d.completionPercentage,
        d.disciplineScore,
        d.plannedMinutes,
        d.completedMinutes,
      ].join(',')
    );
    triggerCsvDownload([header, ...rows].join('\n'), `disciplinex_weekly_report_${todayKey}.csv`);
  };

  const shiftMonth = (delta: number) => {
    setCalendarMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Analytics, Reports &amp; Calendar
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Real performance history computed directly from your completion &amp; focus records
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportWeeklyCsv}
          className="min-h-[40px] px-4 rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-4 h-4 text-indigo-500" />
          Export Weekly CSV
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(
          [
            { id: 'daily', label: 'Daily Report' },
            { id: 'weekly', label: 'Weekly Report' },
            { id: 'monthly', label: 'Monthly Report' },
            { id: 'calendar', label: 'Color Calendar' },
            { id: 'badges', label: 'Achievements' },
          ] as Array<{ id: ReportTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === t.id
                ? 'bg-white dark:bg-gradient-to-r dark:from-indigo-600 dark:to-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* DAILY REPORT */}
      {subTab === 'daily' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                {parseDateKey(selectedDateKey).toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select any date to inspect task execution and time allocation
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDateKey(toDateKey(addDays(parseDateKey(selectedDateKey), -1)))}
                aria-label="Previous day"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                type="date"
                value={selectedDateKey}
                onChange={(e) => e.target.value && setSelectedDateKey(e.target.value)}
                className="min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setSelectedDateKey(toDateKey(addDays(parseDateKey(selectedDateKey), 1)))}
                aria-label="Next day"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Discipline Score</p>
              <p className="text-2xl font-bold font-display tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
                {dailyReport.disciplineScore}/100
              </p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total Tasks</p>
              <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white mt-1">
                {dailyReport.totalTasks}
              </p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Completed</p>
              <p className="text-2xl font-bold font-display tabular-nums text-emerald-500 mt-1">
                {dailyReport.completedTasks}
              </p>
            </div>
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Missed</p>
              <p className="text-2xl font-bold font-display tabular-nums text-rose-500 mt-1">
                {dailyReport.missedTasks}
              </p>
            </div>
            <div className="col-span-2 lg:col-span-1 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Planned Time</p>
              <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white mt-1">
                {formatDurationMinutes(dailyReport.plannedMinutes)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {dailyReport.completionPercentage}% completed
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <h3 className="text-base font-bold font-display text-slate-900 dark:text-white">
              Actual Completion Records
            </h3>
            {dailyRecords.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No completion or missed check-in records logged on {selectedDateKey}.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {dailyRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {rec.taskTitle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatTime12h(rec.scheduledStart)} – {formatTime12h(rec.scheduledEnd)} ·{' '}
                        {rec.category} · {formatDurationMinutes(rec.plannedMinutes)}
                        {rec.reason ? ` · Note: ${rec.reason}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-semibold shrink-0">
                      {rec.status === 'completed' ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-500">
                          <CheckCircle2 className="w-4 h-4" />
                          Completed
                          {rec.completedAt && (
                            <span className="text-slate-400 font-mono font-normal tabular-nums">
                              at{' '}
                              {new Date(rec.completedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-rose-500">
                          <XCircle className="w-4 h-4" />
                          Missed
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* WEEKLY REPORT */}
      {subTab === 'weekly' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Weekly Performance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {weeklyData.rangeLabel}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWeekOffset((w) => w - 1)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Prev
              </button>
              <button
                type="button"
                onClick={() => setWeekOffset(0)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold cursor-pointer"
              >
                This Week
              </button>
              <button
                type="button"
                onClick={() => setWeekOffset((w) => w + 1)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Weekly Average</p>
              <p className="text-2xl font-bold font-display tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
                {weeklyData.weeklyAvgScore}/100
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {weeklyData.weeklyAvgPct}% completion rate
              </p>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Completed vs Missed</p>
              <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white mt-1">
                {weeklyData.totalCompleted}{' '}
                <span className="text-sm font-normal text-slate-400">
                  / {weeklyData.totalMissed} missed
                </span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {weeklyData.totalScheduled} scheduled total
              </p>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Best Day</p>
              <p className="text-lg font-bold font-display text-emerald-500 mt-1">
                {weeklyData.bestDay ? weeklyData.bestDay.fullLabel : 'No data yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {weeklyData.bestDay
                  ? `${weeklyData.bestDay.disciplineScore} score · ${weeklyData.bestDay.completionPercentage}%`
                  : 'Complete tasks to rank days'}
              </p>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Weakest Day</p>
              <p className="text-lg font-bold font-display text-amber-500 mt-1">
                {weeklyData.weakestDay ? weeklyData.weakestDay.fullLabel : 'No data yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {weeklyData.weakestDay
                  ? `${weeklyData.weakestDay.disciplineScore} score · ${weeklyData.weakestDay.completionPercentage}%`
                  : 'Needs 2+ active days'}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <h3 className="text-base font-bold font-display text-slate-900 dark:text-white">
              Daily Breakdown (Monday – Sunday)
            </h3>
            <div className="grid grid-cols-7 gap-3 items-end h-48 pt-6">
              {weeklyData.days.map((day) => {
                const h = day.totalTasks > 0 ? Math.max(10, day.completionPercentage) : 4;
                return (
                  <div key={day.dateKey} className="flex flex-col items-center gap-2 h-full justify-end">
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {day.totalTasks > 0 ? `${day.completionPercentage}%` : '—'}
                    </span>
                    <div className="w-full max-w-[42px] flex-1 flex items-end">
                      <div
                        className={`w-full rounded-t-xl transition-all duration-500 ${
                          day.totalTasks === 0
                            ? 'bg-slate-200 dark:bg-slate-800'
                            : day.completionPercentage >= 80
                              ? 'bg-emerald-500'
                              : day.completionPercentage >= 40
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                        }`}
                        style={{ height: `${h}%` }}
                      />
                    </div>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {day.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-2">
              <div className="flex items-center gap-2">
                <Timer className="w-4 h-4 text-indigo-500" />
                <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                  Weekly Focus Time Logged
                </h3>
              </div>
              <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                {formatDurationMinutes(weeklyAnalytics.focusMins)}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Measured from completed Pomodoro and Deep Work timer sessions this week
              </p>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-3">
              <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                Category Breakdown (This Week)
              </h3>
              {weeklyAnalytics.categories.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Complete or check off tasks this week to view per-category consistency.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {weeklyAnalytics.categories.slice(0, 5).map((cat) => (
                    <div key={cat.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-200">{cat.name}</span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {cat.completed}/{cat.total} ({cat.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-500"
                          style={{ width: `${cat.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MONTHLY REPORT */}
      {subTab === 'monthly' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                {monthlyData.monthLabel} Summary
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Real month-to-date metrics and comparison against previous month
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Prev Month
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                Next Month
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Monthly Discipline Score</p>
                <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white mt-1">
                  {monthlyData.monthlyScore}/100
                </p>
                <p className="text-xs mt-1 flex items-center gap-1 tabular-nums">
                  {monthlyData.scoreDelta === null ? (
                    <span className="text-slate-500 dark:text-slate-400">No prior month history</span>
                  ) : monthlyData.scoreDelta >= 0 ? (
                    <span className="text-emerald-500 inline-flex items-center gap-1">
                      <TrendingUp className="w-3.5 h-3.5" />+{monthlyData.scoreDelta} vs last month
                    </span>
                  ) : (
                    <span className="text-amber-500 inline-flex items-center gap-1">
                      <TrendingDown className="w-3.5 h-3.5" />
                      {monthlyData.scoreDelta} vs last month
                    </span>
                  )}
                </p>
              </div>
              <ProgressRing value={monthlyData.monthlyScore} size={88} strokeWidth={8} />
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">Completion Totals</p>
              <p className="text-2xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                {monthlyData.monthlyPct}%
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {monthlyData.totalCompleted} completed · {monthlyData.totalMissed} missed ·{' '}
                {monthlyData.totalScheduled} scheduled
              </p>
              {monthlyData.pctDelta !== null && (
                <p className="text-xs text-indigo-500 tabular-nums">
                  {monthlyData.pctDelta >= 0 ? `+${monthlyData.pctDelta}%` : `${monthlyData.pctDelta}%`} vs last month
                </p>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">Best Performing Day</p>
              <p className="text-lg font-bold font-display text-emerald-500">
                {monthlyData.bestDay
                  ? parseDateKey(monthlyData.bestDay.dateKey).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      weekday: 'short',
                    })
                  : 'No recorded activity'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {monthlyData.bestDay
                  ? `Score ${monthlyData.bestDay.disciplineScore}/100 · ${monthlyData.bestDay.completedTasks}/${monthlyData.bestDay.totalTasks} tasks`
                  : 'Complete tasks to see your top day'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* COLOR-CODED CALENDAR */}
      {subTab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CalendarIcon className="w-5 h-5 text-indigo-500" />
                <h2 className="text-lg font-bold font-display text-slate-900 dark:text-white">
                  {calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                    setSelectedDateKey(toDateKey(now));
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Color Legend (paired with explicit text labels) */}
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-emerald-500" aria-hidden="true" />
                Excellent (80%+)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-amber-500" aria-hidden="true" />
                Partial (40–79%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-rose-500" aria-hidden="true" />
                Low (&lt;40%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-slate-300 dark:bg-slate-700" aria-hidden="true" />
                No Activity
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2 text-center">
              {DAY_NAMES_SHORT.map((d) => (
                <div key={d} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 py-1">
                  {d}
                </div>
              ))}

              {calendarCells.map((cell, idx) => {
                if (cell.empty || !cell.dateKey || !cell.metrics) {
                  return <div key={`empty_${idx}`} className="h-14 sm:h-16" />;
                }

                const isSelected = cell.dateKey === selectedDateKey;
                const band = cell.metrics.statusBand;
                const bandClass =
                  band === 'excellent'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : band === 'partial'
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                      : band === 'low'
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-100 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400';

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => setSelectedDateKey(cell.dateKey!)}
                    className={`h-14 sm:h-16 rounded-xl border p-1.5 flex flex-col items-center justify-between transition-transform hover:scale-[1.02] cursor-pointer ${bandClass} ${
                      isSelected ? 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-[#0D1428]' : ''
                    }`}
                  >
                    <span className="text-xs font-bold tabular-nums">{cell.dayNumber}</span>
                    <span className="text-[10px] font-mono tabular-nums leading-none">
                      {band === 'none' ? '—' : `${cell.metrics.completionPercentage}%`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Date Inspection Panel */}
          <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-4">
            <div>
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                Selected Date History
              </p>
              <h3 className="text-lg font-bold font-display text-slate-900 dark:text-white mt-0.5">
                {parseDateKey(selectedDateKey).toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Score</p>
                <p className="text-xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                  {dailyReport.disciplineScore}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Completion</p>
                <p className="text-xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
                  {dailyReport.completionPercentage}%
                </p>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Recorded Tasks ({dailyRecords.length})
              </p>
              {dailyRecords.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  No task completion or miss records saved on this date.
                </p>
              ) : (
                <div className="space-y-2">
                  {dailyRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {rec.taskTitle}
                        </p>
                        <span
                          className={`text-[11px] font-semibold ${
                            rec.status === 'completed' ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {rec.status === 'completed' ? 'Completed' : 'Missed'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {formatTime12h(rec.scheduledStart)} – {formatTime12h(rec.scheduledEnd)}
                      </p>
                      {rec.reason && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          Reason: {rec.reason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ACHIEVEMENTS & MILESTONES */}
      {subTab === 'badges' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {achievements.map((badge) => (
            <div
              key={badge.id}
              className={`rounded-2xl border p-5 space-y-3 ${
                badge.unlocked
                  ? 'bg-gradient-to-br from-indigo-500/15 to-blue-500/10 border-indigo-500/40'
                  : 'bg-white dark:bg-[#0D1428] border-slate-200 dark:border-slate-800/90'
              }`}
            >
              <div className="flex items-center justify-between">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    badge.unlocked
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-400'
                  }`}
                >
                  <Award className="w-5 h-5" />
                </div>
                <span
                  className={`text-xs font-semibold tabular-nums ${
                    badge.unlocked ? 'text-indigo-500' : 'text-slate-400'
                  }`}
                >
                  {badge.unlocked ? 'Unlocked' : `${badge.progress}%`}
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                  {badge.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {badge.description}
                </p>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-500"
                  style={{ width: `${badge.progress}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                Target: {badge.thresholdLabel}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
