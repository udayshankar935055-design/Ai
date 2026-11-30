import React, { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  CheckCircle2,
  MoreVertical,
  RotateCcw,
  Timer,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useDiscipline } from '../context/DisciplineContext';
import { CompletionStatus, DisciplineTask } from '../types/discipline';
import { computeSnoozedTimes, formatTime12h } from '../utils/disciplineEngine';

interface TaskQuickActionMenuProps {
  task: DisciplineTask;
  dateKey: string;
  completionStatus?: CompletionStatus;
  onStartFocus?: (task: DisciplineTask) => void;
  onFeedback?: (message: string) => void;
}

const SNOOZE_OPTIONS = [
  { minutes: 15, label: '+15m' },
  { minutes: 30, label: '+30m' },
  { minutes: 60, label: '+1h' },
] as const;

export const TaskQuickActionMenu: React.FC<TaskQuickActionMenuProps> = ({
  task,
  dateKey,
  completionStatus,
  onStartFocus,
  onFeedback,
}) => {
  const { recordTaskOutcome, clearTaskOutcome, snoozeTask, deleteTask } = useDiscipline();
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggleOpen = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUpward(spaceBelow < 260);
    }
    setOpen((prev) => !prev);
  };

  const handleToggleCompletion = async () => {
    setBusy(true);
    try {
      if (completionStatus === 'completed') {
        await clearTaskOutcome(task, dateKey);
        onFeedback?.(`Marked "${task.title}" as pending.`);
      } else {
        await recordTaskOutcome({
          task,
          dateKey,
          status: 'completed',
        });
        onFeedback?.(`Completed "${task.title}".`);
      }
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkMissed = async () => {
    setBusy(true);
    try {
      await recordTaskOutcome({
        task,
        dateKey,
        status: 'missed',
        reason: '',
      });
      onFeedback?.(`Marked "${task.title}" as not completed.`);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSnooze = async (minutes: number) => {
    setBusy(true);
    try {
      const next = await snoozeTask(task, minutes);
      onFeedback?.(
        `Snoozed "${task.title}" to ${formatTime12h(next.startTime)} – ${formatTime12h(next.endTime)}.`
      );
      setOpen(false);
    } catch (err) {
      onFeedback?.(err instanceof Error ? err.message : 'Unable to snooze this task.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteTask(task);
      onFeedback?.(`Deleted "${task.title}".`);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleOpen}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Quick actions for ${task.title}`}
        title="Quick actions"
        className={`min-h-[40px] min-w-[40px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
          open
            ? 'bg-indigo-600/15 border-indigo-500/40 text-indigo-600 dark:text-indigo-300'
            : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-indigo-500/40'
        }`}
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={`Quick actions for ${task.title}`}
          className={`absolute right-0 z-50 w-56 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-2xl p-1.5 space-y-1 ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {onStartFocus && !task.paused && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                onStartFocus(task);
                setOpen(false);
              }}
              className="w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/10 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Timer className="w-4 h-4 shrink-0" />
              <span>Start Focus Now</span>
            </button>
          )}

          {/* Toggle completion status */}
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void handleToggleCompletion()}
            className="w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
          >
            {completionStatus === 'completed' ? (
              <>
                <RotateCcw className="w-4 h-4 text-amber-500 shrink-0" />
                <span>Mark Pending (Undo)</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Mark Completed</span>
              </>
            )}
          </button>

          {completionStatus !== 'missed' && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void handleMarkMissed()}
              className="w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
            >
              <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
              <span>Mark Not Completed</span>
            </button>
          )}

          {/* Snooze task */}
          {!task.paused && (
            <div className="px-2.5 py-2 border-t border-slate-100 dark:border-slate-800/90 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <AlarmClock className="w-3.5 h-3.5 text-indigo-500" />
                <span>Snooze Task</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {SNOOZE_OPTIONS.map((opt) => {
                  const feasible = Boolean(computeSnoozedTimes(task, opt.minutes));
                  return (
                    <button
                      key={opt.minutes}
                      type="button"
                      role="menuitem"
                      disabled={busy || !feasible}
                      onClick={() => void handleSnooze(opt.minutes)}
                      className="min-h-[34px] rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct Delete */}
          <div className="pt-1 border-t border-slate-100 dark:border-slate-800/90">
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void handleDelete()}
              className="w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Delete Task</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
