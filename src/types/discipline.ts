export type ThemeMode = 'dark' | 'light';

export type RepeatOption = 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';

export type TaskPriority = 'high' | 'medium' | 'low';

export type SoundTone = 'chime' | 'bell' | 'pulse' | 'gentle';

export type TaskCategory =
  | 'Study'
  | 'Work'
  | 'Exercise'
  | 'Personal'
  | 'Deep Work'
  | 'Fitness'
  | 'Reading'
  | 'Mindfulness'
  | 'Health'
  | 'Projects';

export interface ReminderSettings {
  startReminderEnabled: boolean;
  endReminderEnabled: boolean;
  /** One global mode for every active timetable task. */
  alarmModeEnabled?: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  leadMinutes: number;
  soundTone?: SoundTone;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  dailyGoalMinutes: number;
  weeklyGoalTasks?: number;
  monthlyGoalTasks?: number;
  theme: ThemeMode;
  reminderSettings: ReminderSettings;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DisciplineTask {
  id: string;
  userId: string;
  title: string;
  description: string;
  category: TaskCategory | string;
  priority?: TaskPriority;
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
  daysOfWeek: number[]; // 0 = Sun ... 6 = Sat
  repeatOption: RepeatOption;
  specificDate: string; // YYYY-MM-DD when repeatOption === 'once', else ''
  color: string;
  reminderEnabled: boolean;
  paused: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type Task = DisciplineTask;

export type CompletionStatus = 'completed' | 'missed';

export interface CompletionRecord {
  id: string; // deterministic: `${dateKey}_${taskId}`
  userId: string;
  taskId: string;
  taskTitle: string;
  category: string;
  dateKey: string; // YYYY-MM-DD
  scheduledStart: string;
  scheduledEnd: string;
  plannedMinutes: number;
  status: CompletionStatus;
  completedAt: string; // ISO string or ''
  onTime: boolean;
  reason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DailyActivity {
  userId: string;
  dateKey: string;
  totalTasks: number;
  completedTasks: number;
  missedTasks: number;
  pendingTasks: number;
  plannedMinutes: number;
  completedMinutes: number;
  completionPercentage: number;
  disciplineScore: number;
  updatedAt?: unknown;
}

export interface CoachMessage {
  id: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: unknown;
  localTimestamp?: string;
}

export type FocusMode = 'pomodoro' | 'deep_work' | 'task_block' | 'custom';

export interface FocusSession {
  id: string;
  userId: string;
  taskId: string;
  taskTitle: string;
  mode: FocusMode;
  plannedMinutes: number;
  completedMinutes: number;
  dateKey: string;
  completedAt: string;
  createdAt?: unknown;
}

export interface Habit {
  id: string;
  userId: string;
  title: string;
  category: string;
  targetDaysPerWeek: number;
  color: string;
  archived: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HabitLog {
  id: string; // deterministic: `${dateKey}_${habitId}`
  userId: string;
  habitId: string;
  dateKey: string;
  completed: boolean;
  updatedAt?: unknown;
}

export interface AchievementBadge {
  id: string;
  title: string;
  description: string;
  thresholdLabel: string;
  unlocked: boolean;
  progress: number; // 0..100
}

export interface ActiveReminderPrompt {
  type: 'start' | 'end';
  task: DisciplineTask;
  dateKey: string;
  triggeredAt: string;
}

export interface AiPlanInsights {
  summary: string;
  bottlenecks: Array<{
    issue: string;
    fix: string;
  }>;
  recoverySuggestions: Array<{
    missedTaskTitle: string;
    suggestion: string;
    proposedTask?: {
      title: string;
      category: string;
      priority: TaskPriority;
      startTime: string;
      endTime: string;
      daysOfWeek: number[];
      repeatOption: RepeatOption;
      specificDate: string;
      description: string;
    };
  }>;
  recommendedTasks: Array<{
    title: string;
    category: string;
    priority: TaskPriority;
    startTime: string;
    endTime: string;
    daysOfWeek: number[];
    repeatOption: RepeatOption;
    specificDate: string;
    description: string;
    rationale: string;
  }>;
}
