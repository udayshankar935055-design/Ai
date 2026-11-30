import React, { useState } from 'react';
import { Bell, CheckCircle2, Clock, X, XCircle } from 'lucide-react';
import { DisciplineTask } from '../types/discipline';
import { formatTime12h } from '../utils/disciplineEngine';
import { useDiscipline } from '../context/DisciplineContext';

export const ReminderPromptModal: React.FC = () => {
  const { activeReminderPrompt, dismissReminderPrompt, recordTaskOutcome } = useDiscipline();
  const [showMissReason, setShowMissReason] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!activeReminderPrompt) return null;

  const { type, task, dateKey } = activeReminderPrompt;

  const handleConfirmYes = async () => {
    setSaving(true);
    try {
      await recordTaskOutcome({
        task,
        dateKey,
        status: 'completed',
      });
      setShowMissReason(false);
      setReason('');
      dismissReminderPrompt();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmNo = async () => {
    setSaving(true);
    try {
      await recordTaskOutcome({
        task,
        dateKey,
        status: 'missed',
        reason,
      });
      setShowMissReason(false);
      setReason('');
      dismissReminderPrompt();
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    setShowMissReason(false);
    setReason('');
    dismissReminderPrompt();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminder-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: task.color || '#6366F1' }}
            >
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                {type === 'start' ? 'Session Start Reminder' : 'Session End Check-In'}
              </p>
              <h2
                id="reminder-modal-title"
                className="text-lg font-bold font-display text-slate-900 dark:text-white"
              >
                {task.title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close reminder"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {type === 'start'
              ? `Your ${task.title} has started. Stay focused!`
              : `Did you complete your ${task.title}?`}
          </p>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <Clock className="w-3.5 h-3.5" />
            <span>
              {formatTime12h(task.startTime)} – {formatTime12h(task.endTime)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{task.category}</span>
          </div>
        </div>

        {type === 'start' ? (
          <button
            type="button"
            onClick={handleClose}
            className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-sm font-semibold hover:opacity-95 transition-opacity cursor-pointer"
          >
            Got It — Stay Focused
          </button>
        ) : !showMissReason ? (
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirmYes}
              className="min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              YES
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setShowMissReason(true)}
              className="min-h-[48px] rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              NO
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Optional reason (helps your AI teacher adjust your schedule)
            </label>
            <textarea
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Extra homework, low energy, ran late..."
              className="w-full rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowMissReason(false)}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmNo}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Record as Not Completed'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface MissReasonDialogProps {
  task: DisciplineTask | null;
  dateKey: string;
  onClose: () => void;
}

export const MissReasonDialog: React.FC<MissReasonDialogProps> = ({ task, dateKey, onClose }) => {
  const { recordTaskOutcome } = useDiscipline();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!task) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await recordTaskOutcome({
        task,
        dateKey,
        status: 'missed',
        reason,
      });
      setReason('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold font-display text-slate-900 dark:text-white">
            Mark &ldquo;{task.title}&rdquo; Not Completed
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Every miss is feedback, not failure. Share an optional note so you can spot patterns later.
        </p>
        <textarea
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional reason (e.g., Tired after class, overbooked slot...)"
          className="w-full rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
        />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Confirm Not Completed'}
          </button>
        </div>
      </form>
    </div>
  );
};
