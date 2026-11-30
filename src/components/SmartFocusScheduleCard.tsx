import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Compass, Layers, Plus, Sparkles, Timer } from 'lucide-react';
import { DisciplineTask, CompletionRecord, FocusSession } from '../types/discipline';
import {
  PRIORITY_META,
  buildSmartFocusSchedule,
  formatDurationMinutes,
  formatTime12h,
} from '../utils/disciplineEngine';

import { LongPressTaskItem } from './TaskContextMenu';

interface SmartFocusScheduleCardProps {
  tasks: DisciplineTask[];
  completions: CompletionRecord[];
  focusSessions: FocusSession[];
  now: Date;
  onStartFocusTask: (task: DisciplineTask) => void;
  onOpenNewTask: () => void;
  onNavigateCoach: () => void;
  onCompleteTask?: (task: DisciplineTask) => void;
  onTaskLongPress?: (task: DisciplineTask, x: number, y: number) => void;
}

export const SmartFocusScheduleCard: React.FC<SmartFocusScheduleCardProps> = ({
  tasks,
  completions,
  focusSessions,
  now,
  onStartFocusTask,
  onOpenNewTask,
  onNavigateCoach,
  onCompleteTask,
  onTaskLongPress,
}) => {
  const [scope, setScope] = useState<'today' | 'all_active'>('today');

  const plan = useMemo(
    () =>
      buildSmartFocusSchedule({
        tasks,
        completions,
        focusSessions,
        now,
        scope,
      }),
    [tasks, completions, focusSessions, now, scope]
  );

  const nonEmptyGroups = plan.groups.filter((g) => g.items.length > 0);

  return (
    <section
      aria-label="Smart Focus Schedule"
      className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 space-y-5"
    >
      {/* Header + Scope Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-500" />
            <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
              Smart Focus Schedule
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tasks grouped by estimated duration and priority to sequence your daily energy
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setScope('today')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'today'
                ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Today Queue
          </button>
          <button
            type="button"
            onClick={() => setScope('all_active')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'all_active'
                ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Full Routine
          </button>
        </div>
      </div>

      {/* Empty or All-Completed States */}
      {plan.totalTasksAnalyzed === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700/80 p-6 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {scope === 'today'
              ? 'No active tasks scheduled for today'
              : 'No active tasks in your timetable yet'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {scope === 'today' && tasks.some((t) => !t.paused)
              ? 'Switch to “Full Routine” above to inspect your active schedule, or add a block for today.'
              : 'Add timetable tasks with priorities and durations to unlock automatic daily flow sequencing.'}
          </p>
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={onOpenNewTask}
              className="min-h-[40px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Task
            </button>
            {scope === 'today' && tasks.some((t) => !t.paused) && (
              <button
                type="button"
                onClick={() => setScope('all_active')}
                className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
              >
                View Full Routine
              </button>
            )}
          </div>
        </div>
      ) : plan.pendingCount === 0 ? (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                Today&apos;s flow queue is complete
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                {plan.completedCount} of {plan.totalTasksAnalyzed} scheduled tasks finished today. Switch to Full Routine to plan tomorrow&apos;s flow.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScope('all_active')}
            className="min-h-[38px] px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Preview Full Routine
          </button>
        </div>
      ) : (
        <>
          {/* Recommended Next Block + Flow Summary */}
          {plan.nextRecommended && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span>Suggested Next Focus Block</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-slate-500 dark:text-slate-400 font-normal">
                    {formatDurationMinutes(plan.totalRemainingMinutes)} left (~{plan.estimatedPomodoros}{' '}
                    {plan.estimatedPomodoros === 1 ? 'sprint' : 'sprints'})
                  </span>
                </div>
                <p className="text-sm font-bold font-display text-slate-900 dark:text-white truncate">
                  {plan.nextRecommended.task.title}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {plan.nextReason}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {scope === 'today' && onCompleteTask && (
                  <button
                    type="button"
                    onClick={() => onCompleteTask(plan.nextRecommended!.task)}
                    className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Done
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onStartFocusTask(plan.nextRecommended!.task)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Timer className="w-3.5 h-3.5" />
                  Start Flow
                </button>
              </div>
            </div>
          )}

          {/* Duration × Priority Flow Groups */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {nonEmptyGroups.map((group) => (
              <div key={group.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                  <div>
                    <h3 className="text-xs font-bold font-display text-slate-900 dark:text-white">
                      {group.title}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {group.subtitle} · {group.energyWindow}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {group.items.length} {group.items.length === 1 ? 'task' : 'tasks'} ·{' '}
                    {formatDurationMinutes(group.totalMinutes)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {group.items.map((item) => {
                    const pMeta = PRIORITY_META[item.priority];
                    return (
                      <LongPressTaskItem
                        key={item.task.id}
                        onLongPress={(x, y) => onTaskLongPress?.(item.task, x, y)}
                        className="rounded-xl px-3 py-2.5 bg-slate-50/80 dark:bg-slate-900/50 hover:bg-slate-100/90 dark:hover:bg-slate-900/90 transition-colors flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.task.color || '#6366F1' }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {item.task.title}
                              </p>
                              {item.isLiveNow && (
                                <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
                                  · Live
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {formatDurationMinutes(item.durationMinutes)} ·{' '}
                              <span className={pMeta.textClass}>{pMeta.label}</span> ·{' '}
                              {formatTime12h(item.task.startTime)} · {item.focusPercentage}% focused
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onStartFocusTask(item.task)}
                          className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-500/50 text-xs font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Timer className="w-3.5 h-3.5" />
                          Focus
                        </button>
                      </LongPressTaskItem>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Flow Diagnostic Footer */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {plan.flowTip}
            </p>
            <button
              type="button"
              onClick={onNavigateCoach}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Rebalance with AI Teacher
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </>
      )}
    </section>
  );
};
