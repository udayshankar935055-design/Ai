import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Download,
  Edit3,
  Pause,
  Play,
  Plus,
  Search,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useDiscipline } from '../context/DisciplineContext';
import { DisciplineTask, TaskPriority } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  PRIORITY_META,
  addDays,
  computeTaskFocusProgress,
  formatDurationMinutes,
  formatTime12h,
  getTaskPriority,
  getTasksForDate,
  timeToMinutes,
  toDateKey,
} from '../utils/disciplineEngine';
import { downloadTasksCsvExport } from '../utils/csvScheduleImport';
import { CsvImportModal } from './CsvImportModal';
import { TaskFocusRing } from './ProgressRing';
import { MissReasonDialog } from './ReminderPromptModal';
import {
  LongPressTaskItem,
  TaskContextMenu,
  TaskContextMenuState,
} from './TaskContextMenu';
import { TaskQuickActionMenu } from './TaskQuickActionMenu';
import { VoiceAiTaskModal } from './VoiceAiTaskModal';

type TimetableTab = 'today' | 'upcoming' | 'future' | 'all' | 'paused';
type PriorityFilter = 'all' | TaskPriority;

interface TimetableViewProps {
  onOpenNewTask: () => void;
  onEditTask: (task: DisciplineTask) => void;
  onStartFocusTask: (task: DisciplineTask) => void;
}

export const TimetableView: React.FC<TimetableViewProps> = ({
  onOpenNewTask,
  onEditTask,
  onStartFocusTask,
}) => {
  const {
    tasks,
    completions,
    focusSessions,
    toggleTaskPause,
    snoozeTask,
    deleteTask,
    recordTaskOutcome,
    clearTaskOutcome,
  } = useDiscipline();
  const [tab, setTab] = useState<TimetableTab>('today');
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [missTask, setMissTask] = useState<DisciplineTask | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<TaskContextMenuState | null>(null);

  const todayKey = toDateKey(new Date());
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesSearch = (task: DisciplineTask) => {
    const taskPriority = getTaskPriority(task);
    if (priorityFilter !== 'all' && taskPriority !== priorityFilter) return false;
    if (!normalizedQuery) return true;
    return (
      task.title.toLowerCase().includes(normalizedQuery) ||
      task.category.toLowerCase().includes(normalizedQuery)
    );
  };

  const todayCompletionMap = useMemo(() => {
    const map = new Map<string, (typeof completions)[number]>();
    for (const c of completions) {
      if (c.dateKey === todayKey) map.set(c.taskId, c);
    }
    return map;
  }, [completions, todayKey]);

  const todayTasks = useMemo(
    () => getTasksForDate(tasks, todayKey).filter(matchesSearch),
    [tasks, todayKey, normalizedQuery, priorityFilter]
  );

  const upcomingDays = useMemo(() => {
    const result: Array<{ dateKey: string; label: string; list: DisciplineTask[] }> = [];
    const base = new Date();
    for (let offset = 1; offset <= 6; offset++) {
      const d = addDays(base, offset);
      const dk = toDateKey(d);
      result.push({
        dateKey: dk,
        label: d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
        list: getTasksForDate(tasks, dk).filter(matchesSearch),
      });
    }
    return result;
  }, [tasks, normalizedQuery, priorityFilter]);

  const activeTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.paused && matchesSearch(t))
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime)),
    [tasks, normalizedQuery, priorityFilter]
  );

  const pausedTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.paused && matchesSearch(t))
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime)),
    [tasks, normalizedQuery, priorityFilter]
  );

  // Keep future one-time tasks visible even when their date is beyond the six-day preview.
  const futureTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.paused && t.repeatOption === 'once' && Boolean(t.specificDate) && t.specificDate >= todayKey && matchesSearch(t))
        .sort((a, b) => a.specificDate.localeCompare(b.specificDate) || timeToMinutes(a.startTime) - timeToMinutes(b.startTime)),
    [tasks, todayKey, normalizedQuery, priorityFilter]
  );

  const renderDaysSummary = (task: DisciplineTask) => {
    if (task.repeatOption === 'once') return `Once (${task.specificDate})`;
    if (task.daysOfWeek.length === 7) return 'Every day';
    return task.daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(', ');
  };

  const renderTaskRow = (
    task: DisciplineTask,
    showCompletionControls: boolean,
    referenceDateKey: string
  ) => {
    const rec = showCompletionControls ? todayCompletionMap.get(task.id) : undefined;
    const isConfirmingDelete = confirmDeleteId === task.id;
    const priority = getTaskPriority(task);
    const pMeta = PRIORITY_META[priority];
    const focusProgress = computeTaskFocusProgress(task, focusSessions, referenceDateKey);

    return (
      <LongPressTaskItem
        key={task.id}
        onLongPress={(x, y) =>
          setContextMenu({
            task,
            x,
            y,
            completionStatus: rec?.status,
            dateKey: referenceDateKey,
          })
        }
        className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-indigo-500/35 transition-colors"
      >
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <TaskFocusRing
            percentage={focusProgress.percentage}
            focusedMinutes={focusProgress.focusedMinutes}
            targetMinutes={focusProgress.targetMinutes}
            status={focusProgress.status}
            accentColor={task.color || '#6366F1'}
            size={42}
          />
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: task.color || '#6366F1' }}
                aria-hidden="true"
              />
              <h3 className="text-base font-bold font-display text-slate-900 dark:text-white">
                {task.title}
              </h3>
              {priority !== 'medium' && (
                <span className={`text-xs font-semibold ${pMeta.textClass}`}>
                  · {pMeta.label}
                </span>
              )}
              {task.paused && (
                <span className="text-xs font-medium text-amber-500">· Paused</span>
              )}
              {rec?.status === 'completed' && (
                <span className="text-xs font-medium text-emerald-500">· Completed</span>
              )}
              {rec?.status === 'missed' && (
                <span className="text-xs font-medium text-rose-400">· Missed</span>
              )}
            </div>

            {task.description && (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {task.description}
              </p>
            )}

            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                {formatTime12h(task.startTime)} – {formatTime12h(task.endTime)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{task.category}</span>
              <span aria-hidden="true">·</span>
              <span>
                {focusProgress.focusedMinutes > 0
                  ? `${formatDurationMinutes(focusProgress.focusedMinutes)}/${formatDurationMinutes(focusProgress.targetMinutes)} focus`
                  : '0% focus'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{renderDaysSummary(task)}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                {task.reminderEnabled ? (
                  <>
                    <Bell className="w-3 h-3 text-indigo-500" />
                    Reminders on
                  </>
                ) : (
                  <>
                    <BellOff className="w-3 h-3" />
                    Reminders off
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 shrink-0">
          {!task.paused && (
            <button
              type="button"
              onClick={() => onStartFocusTask(task)}
              className="min-h-[40px] px-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Timer className="w-3.5 h-3.5" />
              Focus
            </button>
          )}

          {showCompletionControls && !task.paused && !rec && (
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
                className="min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                YES
              </button>
              <button
                type="button"
                onClick={() => setMissTask(task)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-700 dark:text-slate-300 hover:text-rose-400 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                NO
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onEditTask(task)}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Edit
          </button>

          <button
            type="button"
            onClick={() => void toggleTaskPause(task)}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-amber-500/50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {task.paused ? (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-500" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 text-amber-500" />
                Pause
              </>
            )}
          </button>

          {isConfirmingDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void deleteTask(task);
                  setConfirmDeleteId(null);
                }}
                className="min-h-[40px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="min-h-[40px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(task.id)}
              aria-label={`Delete ${task.title}`}
              className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-500 hover:border-rose-500/40 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <TaskQuickActionMenu
            task={task}
            dateKey={referenceDateKey}
            completionStatus={
              referenceDateKey === todayKey ? todayCompletionMap.get(task.id)?.status : undefined
            }
            onStartFocus={(t) => onStartFocusTask(t)}
            onFeedback={(msg) => setImportNotice(msg)}
          />
        </div>
      </LongPressTaskItem>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Smart Timetable &amp; Tasks
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Schedule non-overlapping routines with automatic start and end notifications
          </p>
        </div>
        <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
          <button
            type="button"
            onClick={() => setAiModalOpen(true)}
            className="min-h-[44px] px-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            Voice &amp; AI Assistant
          </button>
          <button
            type="button"
            onClick={() => setCsvModalOpen(true)}
            className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-indigo-500" />
            Import CSV
          </button>
          {tasks.length > 0 && (
            <button
              type="button"
              onClick={() => downloadTasksCsvExport(tasks)}
              className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500/50 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 text-slate-400" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewTask}
            className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>
        </div>
      </div>

      {importNotice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-700 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{importNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportNotice('')}
            aria-label="Dismiss import notice"
            className="min-h-[28px] min-w-[28px] rounded-lg flex items-center justify-center hover:bg-emerald-500/15 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Segmented Navigation + Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'today', label: `Today (${todayTasks.length})` },
              { id: 'upcoming', label: 'Upcoming 6 Days' },
              { id: 'future', label: `Future Dates (${futureTasks.length})` },
              { id: 'all', label: `All Active (${activeTasks.length})` },
              { id: 'paused', label: `Paused (${pausedTasks.length})` },
            ] as Array<{ id: TimetableTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'bg-white dark:bg-gradient-to-r dark:from-indigo-600 dark:to-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
            aria-label="Filter by priority"
            className="min-h-[44px] rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Priorities</option>
            <option value="high">High Priority</option>
            <option value="medium">Medium Priority</option>
            <option value="low">Low Priority</option>
          </select>

          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search task name or category..."
              aria-label="Filter tasks by name or category"
              className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 pl-10 pr-10 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear task search"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tab Content */}
      {tab === 'today' && (
        <div className="space-y-3">
          {todayTasks.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {normalizedQuery ? 'No matching tasks for today' : 'Nothing scheduled for today'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {normalizedQuery
                  ? `No tasks matched "${searchQuery.trim()}". Try another name or category.`
                  : "Add a task to today's timetable to begin tracking."}
              </p>
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            todayTasks.map((t) => renderTaskRow(t, true, todayKey))
          )}
        </div>
      )}

      {tab === 'upcoming' && (
        <div className="space-y-6">
          {upcomingDays.map((day) => (
            <div key={day.dateKey} className="space-y-3">
              <h2 className="text-sm font-bold font-display text-slate-700 dark:text-slate-300">
                {day.label}
              </h2>
              {day.list.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 pl-1">
                  {normalizedQuery ? 'No matching tasks' : 'No tasks scheduled'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {day.list.map((t) => renderTaskRow(t, false, day.dateKey))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'future' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-indigo-500/5 border border-indigo-500/20 p-4">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">One-time scheduled tasks</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Tasks set for a specific future date appear here, including dates next month.</p>
          </div>
          {futureTasks.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">No future one-time tasks</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Create a task and choose “One-Time Date” to schedule it for a particular date.</p>
            </div>
          ) : (
            futureTasks.map((t) => (
              <div key={t.id} className="space-y-2">
                <h2 className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  {new Date(`${t.specificDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                </h2>
                {renderTaskRow(t, false, t.specificDate)}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'all' && (
        <div className="space-y-3">
          {activeTasks.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {normalizedQuery ? 'No matching active tasks' : 'Your timetable is empty'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {normalizedQuery
                  ? `No active tasks matched "${searchQuery.trim()}".`
                  : 'Tap “New Task” to create your personal discipline routine.'}
              </p>
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            activeTasks.map((t) =>
              renderTaskRow(
                t,
                false,
                t.repeatOption === 'once' && t.specificDate ? t.specificDate : todayKey
              )
            )
          )}
        </div>
      )}

      {tab === 'paused' && (
        <div className="space-y-3">
          {pausedTasks.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {normalizedQuery
                  ? `No paused tasks matched "${searchQuery.trim()}".`
                  : 'No paused tasks. Paused routines keep your history while pausing reminders.'}
              </p>
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            pausedTasks.map((t) =>
              renderTaskRow(
                t,
                false,
                t.repeatOption === 'once' && t.specificDate ? t.specificDate : todayKey
              )
            )
          )}
        </div>
      )}

      <MissReasonDialog
        task={missTask}
        dateKey={todayKey}
        onClose={() => setMissTask(null)}
      />

      <CsvImportModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        onImported={(count) => {
          setImportNotice(
            `Imported ${count} ${count === 1 ? 'task' : 'tasks'} into your timetable with automatic reminders.`
          );
          setTab('all');
        }}
      />

      <VoiceAiTaskModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onCreated={(count) => {
          setImportNotice(
            `Added ${count} AI-scheduled ${count === 1 ? 'task' : 'tasks'} into your timetable with automatic reminders.`
          );
          setTab('all');
        }}
      />

      <TaskContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        startFocusLabel="Start Focus Now"
        completeLabel="Mark as Completed"
        onStartFocus={(task) => onStartFocusTask(task)}
        onDelay15={async (task) => {
          const next = await snoozeTask(task, 15);
          setImportNotice(
            `Delayed "${task.title}" by 15 mins (${formatTime12h(next.startTime)} – ${formatTime12h(next.endTime)}).`
          );
        }}
        onComplete={async (task, currentStatus, targetDateKey) => {
          const dk = targetDateKey || todayKey;
          if (currentStatus === 'completed') {
            await clearTaskOutcome(task, dk);
            setImportNotice(`Marked "${task.title}" as pending.`);
          } else {
            await recordTaskOutcome({
              task,
              dateKey: dk,
              status: 'completed',
            });
            setImportNotice(`Marked "${task.title}" as completed.`);
          }
        }}
        onDelete={async (task) => {
          await deleteTask(task);
          setImportNotice(`Deleted "${task.title}".`);
        }}
      />
    </div>
  );
};
