import React, { useEffect, useState } from 'react';
import { AlarmClock, Calendar, Clock, Flag, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { DEFAULT_REMINDER_SETTINGS, useAuth } from '../context/AuthContext';
import { getNotificationPermissionReport } from '../services/notificationService';
import { DisciplineTask, RepeatOption, TaskPriority } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  TASK_CATEGORIES,
  TASK_COLOR_PALETTE,
  findTaskTimeConflict,
  formatTime12h,
  getTaskPriority,
  timeToMinutes,
  toDateKey,
} from '../utils/disciplineEngine';
import { TaskInput, useDiscipline } from '../context/DisciplineContext';

interface TaskFormModalProps {
  open: boolean;
  editingTask: DisciplineTask | null;
  onClose: () => void;
}

export const TaskFormModal: React.FC<TaskFormModalProps> = ({ open, editingTask, onClose }) => {
  const { tasks, addTask, updateTask } = useDiscipline();
  const { profile, updateUserProfile } = useAuth();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>('Study');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [repeatOption, setRepeatOption] = useState<RepeatOption>('daily');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [specificDate, setSpecificDate] = useState(toDateKey(new Date()));
  const [color, setColor] = useState<string>('#6366F1');
  const [alarmModeEnabled, setAlarmModeEnabled] = useState(false);
  const [modeSaving, setModeSaving] = useState(false);
  const [modeNotice, setModeNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setModeNotice('');
    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setCategory(editingTask.category);
      setPriority(getTaskPriority(editingTask));
      setStartTime(editingTask.startTime);
      setEndTime(editingTask.endTime);
      setRepeatOption(editingTask.repeatOption);
      setDaysOfWeek(editingTask.daysOfWeek.length > 0 ? editingTask.daysOfWeek : [1, 2, 3, 4, 5]);
      setSpecificDate(editingTask.specificDate || toDateKey(new Date()));
      setColor(editingTask.color || '#6366F1');
    } else {
      setTitle('');
      setDescription('');
      setCategory('Study');
      setPriority('medium');
      setStartTime('09:00');
      setEndTime('10:00');
      setRepeatOption('daily');
      setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
      setSpecificDate(toDateKey(new Date()));
      setColor('#6366F1');
    }
  }, [editingTask, open]);

  useEffect(() => {
    if (open) {
      setAlarmModeEnabled(Boolean(profile?.reminderSettings?.alarmModeEnabled));
    }
  }, [open, profile?.reminderSettings?.alarmModeEnabled]);

  const handleAlarmModeChange = async (enabled: boolean) => {
    setModeNotice('');
    if (enabled) {
      const report = await getNotificationPermissionReport();
      if (
        !Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android' ||
        report.exactAlarmStatus !== 'granted'
      ) {
        setModeNotice(
          'Alarm Mode needs Android “Alarms & reminders” access first. Open Profile & Settings → Exact Alarm Setting. This task window will not request permission.'
        );
        return;
      }
    }

    setModeSaving(true);
    try {
      const nextSettings = {
        ...DEFAULT_REMINDER_SETTINGS,
        ...(profile?.reminderSettings || {}),
        alarmModeEnabled: enabled,
      };
      await updateUserProfile({ reminderSettings: nextSettings });
      setAlarmModeEnabled(enabled);
      setModeNotice(
        enabled
          ? 'Global Alarm Mode is ON for all active timetable tasks.'
          : 'Global Alarm Mode is OFF. Ordinary timetable reminders are active.'
      );
    } catch (err) {
      setModeNotice(err instanceof Error ? err.message : 'Could not update Global Alarm Mode.');
    } finally {
      setModeSaving(false);
    }
  };

  if (!open) return null;

  const handleRepeatChange = (option: RepeatOption) => {
    setRepeatOption(option);
    if (option === 'daily') setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    else if (option === 'weekdays') setDaysOfWeek([1, 2, 3, 4, 5]);
    else if (option === 'weekends') setDaysOfWeek([0, 6]);
    else if (option === 'once') {
      const dow = new Date(`${specificDate}T12:00:00`).getDay();
      setDaysOfWeek([Number.isNaN(dow) ? new Date().getDay() : dow]);
    }
  };

  const toggleDay = (dayIdx: number) => {
    setRepeatOption('custom');
    setDaysOfWeek((prev) => {
      if (prev.includes(dayIdx)) {
        return prev.length > 1 ? prev.filter((d) => d !== dayIdx) : prev;
      }
      return [...prev, dayIdx].sort((a, b) => a - b);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please enter a task name.');
      return;
    }

    const startMin = timeToMinutes(startTime);
    const endMin = timeToMinutes(endTime);
    if (endMin <= startMin) {
      setError('End time must be later than start time.');
      return;
    }

    if (repeatOption === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(specificDate)) {
      setError('Please select a valid date for this one-time task.');
      return;
    }

    if (daysOfWeek.length === 0) {
      setError('Select at least one scheduled day.');
      return;
    }

    const onceDow = new Date(`${specificDate}T12:00:00`).getDay();
    const effectiveDays =
      repeatOption === 'once'
        ? [Number.isNaN(onceDow) ? new Date().getDay() : onceDow]
        : daysOfWeek;

    const conflict = findTaskTimeConflict(
      {
        id: editingTask?.id,
        startTime,
        endTime,
        daysOfWeek: effectiveDays,
        repeatOption,
        specificDate: repeatOption === 'once' ? specificDate : '',
        paused: editingTask?.paused || false,
      },
      tasks
    );

    if (conflict) {
      setError(
        `Time conflict with "${conflict.title}" (${formatTime12h(conflict.startTime)} – ${formatTime12h(conflict.endTime)}). Adjust the time range or pause the conflicting task.`
      );
      return;
    }

    const payload: TaskInput = {
      title: trimmedTitle,
      description: description.trim(),
      category,
      priority,
      startTime,
      endTime,
      daysOfWeek: effectiveDays,
      repeatOption,
      specificDate: repeatOption === 'once' ? specificDate : '',
      color,
      // Legacy field retained for older stored task documents; delivery is now global.
      reminderEnabled: true,
    };

    setSaving(true);
    try {
      if (editingTask) {
        await updateTask(editingTask.id, payload);
      } else {
        await addTask(payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save task.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-modal-title"
    >
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2
              id="task-modal-title"
              className="text-lg font-bold font-display text-slate-900 dark:text-white"
            >
              {editingTask ? 'Edit Timetable Task' : 'Add Timetable Task'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Automatic start and end reminders attach to active slots
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300 leading-relaxed">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Task Name
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Study Time, Morning Run, Exam Prep"
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Description (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Chapters to cover, focus target, or notes"
              className="w-full rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="task-category"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Category
              </label>
              <select
                id="task-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                {TASK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                {category &&
                  !TASK_CATEGORIES.includes(category as (typeof TASK_CATEGORIES)[number]) && (
                    <option value={category}>{category}</option>
                  )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Repeat Schedule
              </label>
              <select
                value={repeatOption}
                onChange={(e) => handleRepeatChange(e.target.value as RepeatOption)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="daily">Every Day</option>
                <option value="weekdays">Weekdays (Mon–Fri)</option>
                <option value="weekends">Weekends (Sat–Sun)</option>
                <option value="custom">Custom Days</option>
                <option value="once">One-Time Date</option>
              </select>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              <Flag className="w-3.5 h-3.5 text-indigo-500" />
              Priority Level
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'high', label: 'High Priority', activeClass: 'bg-rose-600 text-white border-rose-500' },
                  { id: 'medium', label: 'Medium', activeClass: 'bg-indigo-600 text-white border-indigo-500' },
                  { id: 'low', label: 'Low', activeClass: 'bg-slate-700 text-white border-slate-600' },
                ] as Array<{ id: TaskPriority; label: string; activeClass: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPriority(opt.id)}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    priority === opt.id
                      ? opt.activeClass
                      : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Start Time
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-9 pr-3 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                End Time
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-9 pr-3 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {repeatOption === 'once' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Specific Date
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={specificDate}
                  onChange={(e) => setSpecificDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-9 pr-3 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Selected Days
              </label>
              <div className="grid grid-cols-7 gap-1.5">
                {DAY_NAMES_SHORT.map((dayLabel, idx) => {
                  const selected = daysOfWeek.includes(idx);
                  return (
                    <button
                      key={dayLabel}
                      type="button"
                      onClick={() => toggleDay(idx)}
                      className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {dayLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Task Accent Color
            </label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {TASK_COLOR_PALETTE.map((swatch) => {
                const active = color === swatch.value;
                return (
                  <button
                    key={swatch.value}
                    type="button"
                    aria-label={swatch.label}
                    onClick={() => setColor(swatch.value)}
                    className={`w-9 h-9 rounded-xl transition-transform cursor-pointer flex items-center justify-center ${
                      active ? 'ring-2 ring-offset-2 ring-indigo-500 dark:ring-offset-[#0D1428] scale-105' : ''
                    }`}
                    style={{ backgroundColor: swatch.value }}
                  />
                );
              })}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div className="flex items-center gap-3">
                <AlarmClock className="w-4 h-4 text-amber-500 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    Global Alarm Mode
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    ON: exact-time alarm alerts for all active timetable tasks. OFF: ordinary reminders.
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={alarmModeEnabled}
                disabled={modeSaving}
                onChange={(e) => void handleAlarmModeChange(e.target.checked)}
                className="w-5 h-5 accent-amber-500 rounded cursor-pointer"
              />
            </label>
            {modeNotice && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{modeNotice}</p>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              This is one setting for the whole timetable, not a separate alarm per task. YES / NO end check-ins remain available.
            </p>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[46px] rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : editingTask ? 'Save Changes' : 'Add to Timetable'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
