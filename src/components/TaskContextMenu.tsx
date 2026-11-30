import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlarmClock, CheckCircle2, RotateCcw, Timer, Trash2 } from 'lucide-react';
import { CompletionStatus, DisciplineTask } from '../types/discipline';
import { computeSnoozedTimes, formatTime12h } from '../utils/disciplineEngine';

export interface TaskContextMenuState {
  task: DisciplineTask;
  x: number;
  y: number;
  completionStatus?: CompletionStatus;
  dateKey?: string;
}

interface TaskContextMenuProps {
  menu: TaskContextMenuState | null;
  onClose: () => void;
  onStartFocus: (task: DisciplineTask) => void;
  onDelay15?: (task: DisciplineTask) => Promise<void> | void;
  onComplete: (
    task: DisciplineTask,
    currentStatus?: CompletionStatus,
    dateKey?: string
  ) => Promise<void> | void;
  onDelete: (task: DisciplineTask) => Promise<void> | void;
  startFocusLabel?: string;
  completeLabel?: string;
}

export const TaskContextMenu: React.FC<TaskContextMenuProps> = ({
  menu,
  onClose,
  onStartFocus,
  onDelay15,
  onComplete,
  onDelete,
  startFocusLabel = 'Start Focus Now',
  completeLabel = 'Mark as Completed',
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 16, top: 16 });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    setActionError('');
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 12;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    const left = Math.min(Math.max(pad, menu.x), maxLeft);
    const top = Math.min(Math.max(pad, menu.y), maxTop);
    setCoords({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { task, completionStatus, dateKey } = menu;
  const isCompleted = completionStatus === 'completed';
  const canDelay15 = !task.paused && Boolean(computeSnoozedTimes(task, 15));

  const handleDelay15Click = async () => {
    if (!onDelay15) return;
    setBusy(true);
    setActionError('');
    try {
      await onDelay15(task);
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delay task.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteClick = async () => {
    setBusy(true);
    setActionError('');
    try {
      await onComplete(task, completionStatus, dateKey);
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update task.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteClick = async () => {
    setBusy(true);
    setActionError('');
    try {
      await onDelete(task);
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete task.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]"
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        role="menu"
        aria-label={`Context actions for ${task.title}`}
        style={{ left: coords.left, top: coords.top }}
        className="fixed w-64 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-2xl p-1.5 space-y-1"
      >
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/90">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: task.color || '#6366F1' }}
              aria-hidden="true"
            />
            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
              {task.title}
            </p>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {formatTime12h(task.startTime)} – {formatTime12h(task.endTime)}
          </p>
        </div>

        {actionError && (
          <div className="mx-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
            {actionError}
          </div>
        )}

        <button
          type="button"
          role="menuitem"
          disabled={busy}
          onClick={() => {
            onStartFocus(task);
            onClose();
          }}
          className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/10 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Timer className="w-4 h-4 shrink-0" />
          <span>{startFocusLabel}</span>
        </button>

        {onDelay15 && !task.paused && (
          <button
            type="button"
            role="menuitem"
            disabled={busy || !canDelay15}
            onClick={() => void handleDelay15Click()}
            className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-amber-600 dark:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <AlarmClock className="w-4 h-4 shrink-0" />
            <span>Delay by 15 mins</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          disabled={busy}
          onClick={() => void handleCompleteClick()}
          className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
        >
          {isCompleted ? (
            <>
              <RotateCcw className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Undo Complete</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>{completeLabel}</span>
            </>
          )}
        </button>

        <div className="pt-1 border-t border-slate-100 dark:border-slate-800/90">
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void handleDeleteClick()}
            className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>Delete</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface LongPressTaskItemProps {
  className?: string;
  onLongPress: (x: number, y: number) => void;
  delayMs?: number;
  children: React.ReactNode;
}

export const LongPressTaskItem: React.FC<LongPressTaskItemProps> = ({
  className = '',
  onLongPress,
  delayMs = 450,
  children,
}) => {
  const timerRef = useRef<number | null>(null);
  const startCoordRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const onLongPressRef = useRef(onLongPress);

  useEffect(() => {
    onLongPressRef.current = onLongPress;
  }, [onLongPress]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  return (
    <div
      className={`select-none [-webkit-touch-callout:none] ${className}`}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, [role="menu"]')) return;

        clearTimer();
        const x = e.clientX;
        const y = e.clientY;
        startCoordRef.current = { x, y };

        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(14);
            } catch {
              // Ignore vibration restrictions
            }
          }
          onLongPressRef.current(x, y);
        }, delayMs);
      }}
      onPointerMove={(e) => {
        if (timerRef.current === null) return;
        const dx = Math.abs(e.clientX - startCoordRef.current.x);
        const dy = Math.abs(e.clientY - startCoordRef.current.y);
        if (dx > 10 || dy > 10) {
          clearTimer();
        }
      }}
      onPointerUp={clearTimer}
      onPointerCancel={clearTimer}
      onPointerLeave={clearTimer}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, [role="menu"]')) return;
        e.preventDefault();
        clearTimer();
        onLongPressRef.current(e.clientX, e.clientY);
      }}
    >
      {children}
    </div>
  );
};
