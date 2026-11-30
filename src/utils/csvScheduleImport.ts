import { TaskInput } from '../context/DisciplineContext';
import { DisciplineTask, RepeatOption, TaskPriority } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  TASK_CATEGORIES,
  TASK_COLOR_PALETTE,
  findTaskTimeConflict,
  formatTime12h,
  getTaskPriority,
  timeToMinutes,
} from './disciplineEngine';

export interface CsvColumnMapping {
  title: number | null;
  startTime: number | null;
  endTime: number | null;
  days: number | null;
  repeatOption: number | null;
  specificDate: number | null;
  category: number | null;
  priority?: number | null;
  description: number | null;
  reminderEnabled: number | null;
  color: number | null;
}

export interface ParsedCsvDocument {
  headers: string[];
  rows: string[][];
}

export interface CsvImportPreviewRow {
  rowIndex: number; // 1-based data row index
  titlePreview: string;
  categoryPreview: string;
  timePreview: string;
  schedulePreview: string;
  taskInput: TaskInput | null;
  status: 'ready' | 'conflict' | 'invalid';
  message: string;
}

export const REQUIRED_TIMETABLE_CSV_COLUMNS = [
  'name',
  'category',
  'startTime',
  'endTime',
  'days',
] as const;

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Generates a formatted CSV template string with the required Timetable columns
 * (`name`, `category`, `startTime`, `endTime`, `days`) and optional example rows.
 */
export function generateTimetableCsvTemplate(includeExamples = true): string {
  const headerRow = REQUIRED_TIMETABLE_CSV_COLUMNS.join(',');
  if (!includeExamples) return headerRow;

  const exampleRows: Array<[string, string, string, string, string]> = [
    ['Data Structures Lecture', 'Study', '09:00', '10:30', 'Mon, Wed, Fri'],
    ['Calculus II Seminar', 'Study', '11:00', '12:15', 'Tue, Thu'],
    ['Part-Time Work Shift', 'Deep Work', '14:00', '17:30', 'weekdays'],
    ['Evening Workout', 'Fitness', '18:15', '19:15', 'Mon, Wed, Fri'],
    ['Morning Reading', 'Reading', '07:30', '08:15', 'daily'],
  ];

  const serializedRows = exampleRows.map((row) =>
    row.map((cell) => escapeCsvCell(cell)).join(',')
  );

  return [headerRow, ...serializedRows].join('\n');
}

export const SAMPLE_CSV_TEMPLATE = generateTimetableCsvTemplate(true);

/**
 * Triggers a browser file download for a ready-to-fill Timetable CSV template.
 */
export function downloadTimetableCsvTemplate(
  filename = 'disciplinex_timetable_template.csv'
): void {
  const csvContent = generateTimetableCsvTemplate(true);
  // Prepend UTF-8 BOM so Excel and spreadsheet apps preserve encoding cleanly.
  const blob = new Blob([`\uFEFF${csvContent}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

/**
 * RFC-4180 compliant CSV parser supporting BOM, CRLF/LF, quoted fields, and escaped quotes.
 */
export function parseCsvText(rawText: string): ParsedCsvDocument {
  const text = rawText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    records.push(currentRow);
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h, idx) => h || `Column ${idx + 1}`);
  const rows = records.slice(1).map((row) => {
    const padded = [...row];
    while (padded.length < headers.length) padded.push('');
    return padded;
  });

  return { headers, rows };
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findMatchingHeaderIndex(headers: string[], aliases: string[]): number | null {
  const normalizedHeaders = headers.map(normalizeHeaderKey);
  for (const alias of aliases) {
    const exactIdx = normalizedHeaders.indexOf(alias);
    if (exactIdx !== -1) return exactIdx;
  }
  for (const alias of aliases) {
    const partialIdx = normalizedHeaders.findIndex((h) => h.includes(alias));
    if (partialIdx !== -1) return partialIdx;
  }
  return null;
}

export function autoDetectCsvColumns(headers: string[]): CsvColumnMapping {
  return {
    title: findMatchingHeaderIndex(headers, [
      'name',
      'title',
      'taskname',
      'task',
      'course',
      'subject',
      'class',
      'shift',
      'event',
      'activity',
    ]),
    startTime: findMatchingHeaderIndex(headers, [
      'starttime',
      'start',
      'from',
      'begin',
      'timestart',
      'opens',
    ]),
    endTime: findMatchingHeaderIndex(headers, [
      'endtime',
      'end',
      'to',
      'finish',
      'until',
      'timeend',
      'closes',
    ]),
    days: findMatchingHeaderIndex(headers, [
      'daysofweek',
      'days',
      'weekdays',
      'weekday',
      'day',
      'schedule',
      'pattern',
    ]),
    repeatOption: findMatchingHeaderIndex(headers, [
      'repeatoption',
      'repeat',
      'frequency',
      'recurrence',
    ]),
    specificDate: findMatchingHeaderIndex(headers, [
      'specificdate',
      'date',
      'ondate',
      'examdate',
    ]),
    category: findMatchingHeaderIndex(headers, [
      'category',
      'type',
      'group',
      'department',
      'tag',
    ]),
    priority: findMatchingHeaderIndex(headers, ['priority', 'importance', 'urgency']),
    description: findMatchingHeaderIndex(headers, [
      'description',
      'desc',
      'notes',
      'note',
      'details',
      'location',
      'room',
    ]),
    reminderEnabled: findMatchingHeaderIndex(headers, [
      'reminderenabled',
      'reminders',
      'reminder',
      'notify',
      'notifications',
      'alert',
    ]),
    color: findMatchingHeaderIndex(headers, ['color', 'colour', 'hex', 'accent']),
  };
}

/**
 * Parses 24h ("09:00", "9:00", "14:30:00", "0900") and 12h ("9:00 AM", "2:15pm", "9am") times into "HH:MM".
 */
export function parseFlexibleTime(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  // Match HH:MM(:SS)? with optional AM/PM
  const colonMatch = value.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (colonMatch) {
    let hour = Number(colonMatch[1]);
    const minute = Number(colonMatch[2]);
    const meridiem = colonMatch[3]?.toLowerCase();

    if (minute < 0 || minute > 59) return null;

    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      if (meridiem === 'am') {
        hour = hour === 12 ? 0 : hour;
      } else {
        hour = hour === 12 ? 12 : hour + 12;
      }
    } else if (hour < 0 || hour > 23) {
      return null;
    }

    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  // Match hour-only with AM/PM like "9am" or "12 pm"
  const hourOnlyMatch = value.match(/^(\d{1,2})\s*(am|pm)$/i);
  if (hourOnlyMatch) {
    let hour = Number(hourOnlyMatch[1]);
    const meridiem = hourOnlyMatch[2].toLowerCase();
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'am') {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
    return `${String(hour).padStart(2, '0')}:00`;
  }

  // Match 4-digit 24h like "0900" or "1430"
  const compactMatch = value.match(/^(\d{2})(\d{2})$/);
  if (compactMatch) {
    const hour = Number(compactMatch[1]);
    const minute = Number(compactMatch[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Parses YYYY-MM-DD, YYYY/MM/DD, or MM/DD/YYYY into YYYY-MM-DD.
 */
export function parseFlexibleDateKey(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const usMatch = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (!usMatch) return null;
    month = Number(usMatch[1]);
    day = Number(usMatch[2]);
    year = Number(usMatch[3]);
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1970 || year > 2100) {
    return null;
  }

  const probe = new Date(year, month - 1, day);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const DAY_TOKEN_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  su: 0,
  u: 0,
  '0': 0,
  '7': 0,
  mon: 1,
  monday: 1,
  mo: 1,
  m: 1,
  '1': 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  tu: 2,
  t: 2,
  '2': 2,
  wed: 3,
  wednesday: 3,
  we: 3,
  w: 3,
  '3': 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  th: 4,
  r: 4,
  '4': 4,
  fri: 5,
  friday: 5,
  fr: 5,
  f: 5,
  '5': 5,
  sat: 6,
  saturday: 6,
  sa: 6,
  s: 6,
  '6': 6,
};

function parseCompactDayCodes(token: string): number[] | null {
  // Handle academic compact strings such as MWF, TTh, TuTh, MTWTF, MTWRF, SuSa
  const cleaned = token.replace(/\s+/g, '');
  if (!cleaned || !/^[a-zA-Z]+$/.test(cleaned)) return null;

  const days = new Set<number>();
  let idx = 0;
  const lower = cleaned.toLowerCase();

  while (idx < lower.length) {
    const two = lower.slice(idx, idx + 2);
    if (two === 'su' || two === 'mo' || two === 'tu' || two === 'we' || two === 'th' || two === 'fr' || two === 'sa') {
      days.add(DAY_TOKEN_MAP[two]);
      idx += 2;
      continue;
    }
    const one = lower[idx];
    if (one === 'm' || one === 't' || one === 'w' || one === 'r' || one === 'f') {
      days.add(DAY_TOKEN_MAP[one]);
      idx += 1;
      continue;
    }
    return null;
  }

  return days.size > 0 ? Array.from(days).sort((a, b) => a - b) : null;
}

function parseDaysAndRepeat(
  daysRaw: string,
  repeatRaw: string,
  specificDateRaw: string
): {
  daysOfWeek: number[];
  repeatOption: RepeatOption;
  specificDate: string;
  error?: string;
} {
  const daysCleaned = daysRaw.trim().replace(/^\[|\]$/g, '').trim();
  const daysNorm = daysCleaned.toLowerCase();
  const repeatNorm = repeatRaw.trim().toLowerCase();
  const dateTrimmed = specificDateRaw.trim();

  let parsedDate = '';
  if (dateTrimmed) {
    const resolved = parseFlexibleDateKey(dateTrimmed);
    if (!resolved) {
      return {
        daysOfWeek: [],
        repeatOption: 'once',
        specificDate: '',
        error: `Invalid date "${specificDateRaw}" (use YYYY-MM-DD or MM/DD/YYYY).`,
      };
    }
    parsedDate = resolved;
  }

  // Explicit one-time schedule
  if (
    repeatNorm === 'once' ||
    repeatNorm === 'one-time' ||
    repeatNorm === 'onetime' ||
    repeatNorm === 'single' ||
    daysNorm === 'once' ||
    daysNorm === 'one-time' ||
    (parsedDate && !daysNorm && !repeatNorm)
  ) {
    if (!parsedDate) {
      return {
        daysOfWeek: [],
        repeatOption: 'once',
        specificDate: '',
        error: 'One-time tasks require a valid Specific Date (YYYY-MM-DD).',
      };
    }
    const dow = new Date(`${parsedDate}T12:00:00`).getDay();
    return {
      daysOfWeek: [dow],
      repeatOption: 'once',
      specificDate: parsedDate,
    };
  }

  // Preset schedule keywords
  const keywordSource = daysNorm || repeatNorm;
  if (
    keywordSource === 'daily' ||
    keywordSource === 'everyday' ||
    keywordSource === 'every day' ||
    keywordSource === 'all' ||
    repeatNorm === 'daily'
  ) {
    if (!daysNorm || keywordSource === 'daily' || keywordSource === 'everyday' || keywordSource === 'every day' || keywordSource === 'all') {
      return { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], repeatOption: 'daily', specificDate: '' };
    }
  }

  if (
    keywordSource === 'weekdays' ||
    keywordSource === 'weekday' ||
    keywordSource === 'mon-fri' ||
    keywordSource === 'mon - fri' ||
    keywordSource === 'm-f'
  ) {
    return { daysOfWeek: [1, 2, 3, 4, 5], repeatOption: 'weekdays', specificDate: '' };
  }

  if (
    keywordSource === 'weekends' ||
    keywordSource === 'weekend' ||
    keywordSource === 'sat-sun' ||
    keywordSource === 'sat & sun'
  ) {
    return { daysOfWeek: [0, 6], repeatOption: 'weekends', specificDate: '' };
  }

  // If neither days nor repeat nor date is provided, default to weekdays (Mon-Fri) for class/work schedules
  if (!daysNorm && !repeatNorm) {
    return { daysOfWeek: [1, 2, 3, 4, 5], repeatOption: 'weekdays', specificDate: '' };
  }

  // Handle day ranges like "Mon-Fri" or "Tue-Thu"
  const rangeMatch = daysNorm.match(/^([a-z]+)\s*[-–to]+\s*([a-z]+)$/);
  if (rangeMatch && DAY_TOKEN_MAP[rangeMatch[1]] !== undefined && DAY_TOKEN_MAP[rangeMatch[2]] !== undefined) {
    const startIdx = DAY_TOKEN_MAP[rangeMatch[1]];
    const endIdx = DAY_TOKEN_MAP[rangeMatch[2]];
    const collected: number[] = [];
    let cur = startIdx;
    for (let guard = 0; guard < 7; guard++) {
      collected.push(cur);
      if (cur === endIdx) break;
      cur = (cur + 1) % 7;
    }
    const sorted = Array.from(new Set(collected)).sort((a, b) => a - b);
    const repeatOption = inferRepeatOption(sorted);
    return { daysOfWeek: sorted, repeatOption, specificDate: '' };
  }

  // Split by comma, slash, semicolon, pipe, or whitespace
  const tokens = daysCleaned
    .split(/[,/;|&\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 1) {
    const compact = parseCompactDayCodes(tokens[0]);
    if (compact) {
      return {
        daysOfWeek: compact,
        repeatOption: inferRepeatOption(compact),
        specificDate: '',
      };
    }
  }

  const parsedDays = new Set<number>();
  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (DAY_TOKEN_MAP[lower] !== undefined) {
      parsedDays.add(DAY_TOKEN_MAP[lower]);
    } else {
      const compact = parseCompactDayCodes(tok);
      if (compact) {
        compact.forEach((d) => parsedDays.add(d));
      } else {
        return {
          daysOfWeek: [],
          repeatOption: 'custom',
          specificDate: '',
          error: `Unrecognized day "${tok}" in "${daysRaw}".`,
        };
      }
    }
  }

  const sorted = Array.from(parsedDays).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return {
      daysOfWeek: [],
      repeatOption: 'custom',
      specificDate: '',
      error: 'Select at least one valid day of the week.',
    };
  }

  return {
    daysOfWeek: sorted,
    repeatOption: inferRepeatOption(sorted),
    specificDate: '',
  };
}

function inferRepeatOption(daysOfWeek: number[]): RepeatOption {
  const key = daysOfWeek.join(',');
  if (key === '0,1,2,3,4,5,6') return 'daily';
  if (key === '1,2,3,4,5') return 'weekdays';
  if (key === '0,6') return 'weekends';
  return 'custom';
}

const CATEGORY_COLORS: Record<string, string> = {
  Study: '#6366F1',
  Work: '#3B82F6',
  Exercise: '#10B981',
  Personal: '#F59E0B',
  'Deep Work': '#3B82F6',
  Fitness: '#10B981',
  Reading: '#8B5CF6',
  Mindfulness: '#06B6D4',
  Health: '#10B981',
  Projects: '#F43F5E',
};

function normalizeCategory(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Study';

  const exact = TASK_CATEGORIES.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  if (/^(class|lecture|lab|seminar|course|school|homework|exam|studying)$/.test(lower)) {
    return 'Study';
  }
  if (/^(shift|job|office|meeting|coding|desk)$/.test(lower)) {
    return 'Work';
  }
  if (/^(gym|workout|run|sport|training)$/.test(lower)) {
    return 'Exercise';
  }
  if (/^(focus)$/.test(lower)) {
    return 'Deep Work';
  }
  if (/^(book|read|reading)$/.test(lower)) {
    return 'Reading';
  }
  if (/^(meditation|yoga|mindful)$/.test(lower)) {
    return 'Mindfulness';
  }
  if (/^(project|assignment|build)$/.test(lower)) {
    return 'Projects';
  }

  return trimmed.slice(0, 40);
}

function normalizeColor(raw: string, category: string): string {
  const trimmed = raw.trim();
  if (trimmed) {
    if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) {
      return trimmed.slice(0, 20);
    }
    const paletteHit = TASK_COLOR_PALETTE.find(
      (p) => p.label.toLowerCase() === trimmed.toLowerCase()
    );
    if (paletteHit) return paletteHit.value;
  }
  return CATEGORY_COLORS[category] || '#6366F1';
}

function parseBooleanFlag(raw: string, defaultValue = true): boolean {
  const lower = raw.trim().toLowerCase();
  if (!lower) return defaultValue;
  if (['false', 'no', 'n', '0', 'off', 'disabled'].includes(lower)) return false;
  if (['true', 'yes', 'y', '1', 'on', 'enabled'].includes(lower)) return true;
  return defaultValue;
}

function formatScheduleSummary(
  repeatOption: RepeatOption,
  daysOfWeek: number[],
  specificDate: string
): string {
  if (repeatOption === 'once') return `Once (${specificDate})`;
  if (repeatOption === 'daily') return 'Every day';
  if (repeatOption === 'weekdays') return 'Weekdays';
  if (repeatOption === 'weekends') return 'Weekends';
  return daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(', ');
}

export function buildCsvPreviewRows(
  rows: string[][],
  mapping: CsvColumnMapping,
  existingTasks: DisciplineTask[]
): CsvImportPreviewRow[] {
  // Keep a shadow list of existing tasks + accepted CSV tasks so intra-CSV conflicts are detected too.
  const simulatedSchedule: DisciplineTask[] = [...existingTasks];

  return rows.map((row, idx) => {
    const rowIndex = idx + 1;
    const rawTitle = mapping.title !== null ? (row[mapping.title] || '').trim() : '';
    const rawStart = mapping.startTime !== null ? (row[mapping.startTime] || '').trim() : '';
    const rawEnd = mapping.endTime !== null ? (row[mapping.endTime] || '').trim() : '';
    const rawDays = mapping.days !== null ? (row[mapping.days] || '').trim() : '';
    const rawRepeat = mapping.repeatOption !== null ? (row[mapping.repeatOption] || '').trim() : '';
    const rawDate = mapping.specificDate !== null ? (row[mapping.specificDate] || '').trim() : '';
    const rawCategory = mapping.category !== null ? (row[mapping.category] || '').trim() : '';
    const rawDesc = mapping.description !== null ? (row[mapping.description] || '').trim() : '';
    const rawReminder =
      mapping.reminderEnabled !== null ? (row[mapping.reminderEnabled] || '').trim() : '';
    const rawColor = mapping.color !== null ? (row[mapping.color] || '').trim() : '';
    const rawPriority =
      mapping.priority !== undefined && mapping.priority !== null
        ? (row[mapping.priority] || '').trim().toLowerCase()
        : '';

    const priority: TaskPriority =
      rawPriority === 'high' || rawPriority === 'urgent' || rawPriority === 'p1'
        ? 'high'
        : rawPriority === 'low' || rawPriority === 'p3'
          ? 'low'
          : 'medium';

    const category = normalizeCategory(rawCategory);
    const title = rawTitle.slice(0, 100);
    const startTime = parseFlexibleTime(rawStart);
    const endTime = parseFlexibleTime(rawEnd);

    const timePreview =
      startTime && endTime
        ? `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`
        : `${rawStart || '—'} – ${rawEnd || '—'}`;

    if (!title) {
      return {
        rowIndex,
        titlePreview: 'Untitled row',
        categoryPreview: category,
        timePreview,
        schedulePreview: rawDays || rawRepeat || rawDate || '—',
        taskInput: null,
        status: 'invalid',
        message: 'Missing task name.',
      };
    }

    if (!startTime || !endTime) {
      return {
        rowIndex,
        titlePreview: title,
        categoryPreview: category,
        timePreview,
        schedulePreview: rawDays || rawRepeat || rawDate || '—',
        taskInput: null,
        status: 'invalid',
        message: !startTime
          ? `Invalid start time "${rawStart || 'empty'}".`
          : `Invalid end time "${rawEnd || 'empty'}".`,
      };
    }

    if (timeToMinutes(endTime) <= timeToMinutes(startTime)) {
      return {
        rowIndex,
        titlePreview: title,
        categoryPreview: category,
        timePreview,
        schedulePreview: rawDays || rawRepeat || rawDate || '—',
        taskInput: null,
        status: 'invalid',
        message: 'End time must be later than start time.',
      };
    }

    const schedule = parseDaysAndRepeat(rawDays, rawRepeat, rawDate);
    if (schedule.error || schedule.daysOfWeek.length === 0) {
      return {
        rowIndex,
        titlePreview: title,
        categoryPreview: category,
        timePreview,
        schedulePreview: rawDays || rawRepeat || rawDate || '—',
        taskInput: null,
        status: 'invalid',
        message: schedule.error || 'No valid days selected.',
      };
    }

    const schedulePreview = formatScheduleSummary(
      schedule.repeatOption,
      schedule.daysOfWeek,
      schedule.specificDate
    );

    const taskInput: TaskInput = {
      title,
      description: rawDesc.slice(0, 400),
      category,
      priority,
      startTime,
      endTime,
      daysOfWeek: schedule.daysOfWeek,
      repeatOption: schedule.repeatOption,
      specificDate: schedule.specificDate,
      color: normalizeColor(rawColor, category),
      reminderEnabled: parseBooleanFlag(rawReminder, true),
    };

    const conflict = findTaskTimeConflict(
      {
        startTime: taskInput.startTime,
        endTime: taskInput.endTime,
        daysOfWeek: taskInput.daysOfWeek,
        repeatOption: taskInput.repeatOption,
        specificDate: taskInput.specificDate,
        paused: false,
      },
      simulatedSchedule
    );

    if (conflict) {
      return {
        rowIndex,
        titlePreview: title,
        categoryPreview: category,
        timePreview,
        schedulePreview,
        taskInput,
        status: 'conflict',
        message: `Overlaps "${conflict.title}" (${formatTime12h(conflict.startTime)} – ${formatTime12h(conflict.endTime)})`,
      };
    }

    // Reserve this slot in simulatedSchedule so subsequent CSV rows check against it
    simulatedSchedule.push({
      id: `csv_preview_${rowIndex}`,
      userId: 'preview',
      ...taskInput,
      paused: false,
    });

    return {
      rowIndex,
      titlePreview: title,
      categoryPreview: category,
      timePreview,
      schedulePreview,
      taskInput,
      status: 'ready',
      message: 'Ready to import',
    };
  });
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([`\uFEFF${csvContent}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
}

export function generateTasksCsvExport(tasks: DisciplineTask[]): string {
  const headers = [
    'name',
    'category',
    'priority',
    'startTime',
    'endTime',
    'days',
    'repeatOption',
    'specificDate',
    'description',
    'reminderEnabled',
    'paused',
  ];

  const rows = tasks.map((t) => {
    const daysText =
      t.repeatOption === 'once'
        ? t.specificDate
        : t.repeatOption === 'daily'
          ? 'daily'
          : t.repeatOption === 'weekdays'
            ? 'weekdays'
            : t.repeatOption === 'weekends'
              ? 'weekends'
              : t.daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(', ');

    return [
      t.title,
      t.category,
      getTaskPriority(t),
      t.startTime,
      t.endTime,
      daysText,
      t.repeatOption,
      t.specificDate || '',
      t.description || '',
      String(t.reminderEnabled),
      String(t.paused),
    ]
      .map((v) => escapeCsvCell(v))
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function downloadTasksCsvExport(
  tasks: DisciplineTask[],
  filename = 'disciplinex_timetable_export.csv'
): void {
  triggerCsvDownload(generateTasksCsvExport(tasks), filename);
}

