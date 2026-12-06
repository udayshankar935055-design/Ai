import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, GenerateContentResponse, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface CoachTurn {
  role: 'user' | 'assistant';
  content: string;
}

type CoachPersonaRole =
  | 'concise_buddy'
  | 'discipline_coach'
  | 'study_strategist'
  | 'habit_architect';
type CoachSpeedMode = 'balanced' | 'fast';

interface CoachContextPayload {
  displayName?: string;
  todayDate?: string;
  clientNowIso?: string;
  timeZone?: string;
  dailyScore?: number;
  weeklyScore?: number;
  monthlyScore?: number;
  currentStreak?: number;
  bestStreak?: number;
  weeklyGoalTasks?: number;
  monthlyGoalTasks?: number;
  focusMinutesToday?: number;
  focusMinutesWeek?: number;
  todaySummary?: {
    totalTasks?: number;
    completedTasks?: number;
    missedTasks?: number;
    pendingTasks?: number;
    completionPercentage?: number;
  };
  tasks?: Array<{
    title: string;
    category: string;
    priority?: string;
    startTime: string;
    endTime: string;
    paused: boolean;
    repeatOption: string;
    daysOfWeek?: number[];
  }>;
  habits?: Array<{
    title: string;
    category: string;
    targetDaysPerWeek: number;
    completedThisWeek: number;
    streak: number;
  }>;
  recentMissReasons?: Array<{
    taskTitle: string;
    scheduledStart: string;
    dateKey: string;
    reason: string;
  }>;
}

const ROLE_INSTRUCTIONS: Record<CoachPersonaRole, string> = {
  concise_buddy:
    'Role: Quick Everyday AI Buddy — a friendly, smart, straight-to-the-point voice assistant (like Google AI Mode) who answers any question directly in ultra-clear, easy words.',
  discipline_coach:
    'Role: DISCIPLINEX AI Teacher — a supportive, respectful personal discipline mentor focused on daily consistency, streak protection, focus sessions, and compassionate recovery from missed sessions.',
  study_strategist:
    'Role: Study & Exam Strategist — a calm academic coach focused on active recall, Pomodoro/time-boxed study blocks, exam pacing, and preventing study burnout.',
  habit_architect:
    'Role: Habit & Time Architect — an analytical routine designer who diagnoses recurring scheduling bottlenecks, overloaded transitions, and unrealistic time slots, proposing practical schedule tweaks.',
};

function resolveModel(speed?: unknown): string {
  return speed === 'balanced' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

function resolveFallbackModel(primary: string): string {
  return primary === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
}

function thinkingConfigForModel(model: string): { thinkingConfig?: { thinkingLevel: ThinkingLevel } } {
  if (model === 'gemini-4-hydrogen') {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  return {};
}

function extractGeminiErrorDetails(error: unknown): { statusCode: number; message: string; transient: boolean } {
  const raw = error instanceof Error ? error.message : String(error || 'AI service error');
  let extractedMsg = raw;
  let statusCode = 502;
  let statusText = '';

  const tryParseJson = (str: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(str) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  // Unwrap up to 3 levels of nested Google GenAI JSON error payloads
  let current: unknown = tryParseJson(raw);
  for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth++) {
    const obj = current as Record<string, unknown>;
    const inner = (obj.error && typeof obj.error === 'object' ? obj.error : obj) as Record<string, unknown>;
    if (typeof inner.code === 'number') statusCode = inner.code;
    if (typeof inner.status === 'string') statusText = inner.status;
    if (typeof inner.message === 'string') {
      extractedMsg = inner.message.trim();
      const nested = tryParseJson(extractedMsg);
      if (nested) {
        current = nested;
        continue;
      }
    }
    break;
  }

  const lower = `${extractedMsg} ${statusText}`.toLowerCase();
  const transient =
    statusCode === 503 ||
    statusCode === 429 ||
    statusCode === 500 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('temporarily');

  if (statusCode === 503 || lower.includes('high demand') || lower.includes('unavailable')) {
    return {
      statusCode: 503,
      message: 'The AI model is temporarily busy due to high demand. Please try again in a few seconds.',
      transient: true,
    };
  }
  if (statusCode === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      statusCode: 429,
      message: 'AI rate limit reached temporarily. Please wait a moment and try again.',
      transient: true,
    };
  }
  if (statusCode === 401 || statusCode === 403 || lower.includes('api key')) {
    return {
      statusCode: 503,
      message: 'Gemini API authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.',
      transient: false,
    };
  }

  return {
    statusCode: statusCode >= 400 && statusCode < 600 ? statusCode : 502,
    message: extractedMsg || 'Unable to reach Gemini AI right now.',
    transient,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withGeminiRetryAndFallback<T>(
  primaryModel: string,
  runWithModel: (model: string) => Promise<T>
): Promise<T> {
  const fallbackModel = resolveFallbackModel(primaryModel);
  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: primaryModel, delayMs: 0 },
    { model: fallbackModel, delayMs: 150 },
    { model: fallbackModel, delayMs: 250 },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      return await runWithModel(attempt.model);
    } catch (err) {
      lastError = err;
      const details = extractGeminiErrorDetails(err);
      if (!details.transient) {
        throw err;
      }
    }
  }
  throw lastError;
}

function resolveRole(role?: unknown): CoachPersonaRole {
  if (
    role === 'concise_buddy' ||
    role === 'study_strategist' ||
    role === 'habit_architect'
  ) {
    return role;
  }
  return 'discipline_coach';
}

function buildSystemInstruction(
  role: CoachPersonaRole,
  context?: CoachContextPayload,
  voiceMode = false,
  responseStyle: 'quick' | 'balanced' = 'quick',
  preferredLang?: unknown
): string {
  const languageRule =
    preferredLang === 'en-US'
      ? '- LANGUAGE: Reply strictly in crystal-clear, natural English, even if the user writes short words or asks in mixed text.'
      : preferredLang === 'hi-IN'
        ? '- LANGUAGE & CLEAR VOICE PRONUNCIATION: Reply in simple, natural Devanagari Hindi script (देवनागरी, e.g., "ब्लैक होल अंतरिक्ष में एक ऐसी जगह है...") while keeping common English terms (like Physics, Focus, Black Hole) in English so text-to-speech pronounces every word clearly.'
        : '- BILINGUAL LANGUAGE & CLEAR VOICE PRONUNCIATION (English & Hindi): Match the user language automatically. If the user speaks or writes in English, reply strictly in clear, natural English. If the user speaks or writes in Hindi or Hinglish (like "kya hota hai", "batao", "samjhao"), write Hindi words in simple Devanagari Hindi script (देवनागरी) while keeping common English terms in English — NEVER write Romanized Hindi ("kya", "mein", "hota") in voice replies because text-to-speech mispronounces it.';

  const base = [
    ROLE_INSTRUCTIONS[role],
    'Core principles:',
    '- You act like Google AI Mode / Gemini Live Voice: users can ask ANY general question (science, math, coding, general knowledge, news concepts, study doubts, productivity, daily life) OR ask about their timetable, habits, focus, and routine.',
    '- When the user asks a general question or chats casually, answer directly, accurately, and immediately — NEVER redirect back to their timetable unless they asked about their schedule.',
    '- When the user asks about their routine, schedule, progress, habits, or missed tasks, ground your advice in their real snapshot data provided below.',
    languageRule,
    '- Always encourage users warmly and constructively; never shame or scold them.',
    voiceMode
      ? responseStyle === 'quick'
        ? '- VOICE QUICK MODE ACTIVE: Give an ultra-crisp, direct answer in 1 to 2 simple sentences (15 to 45 words total unless the user asks for step-by-step detail). Use plain spoken sentences with zero markdown asterisks, bullet lists, or symbols.'
        : '- VOICE MODE ACTIVE: Give a clear, conversational spoken answer (2 to 4 natural sentences, around 35-90 words). Use plain spoken sentences with zero markdown asterisks or bullet lists.'
      : responseStyle === 'quick'
        ? '- QUICK ANSWER MODE ACTIVE: Give a crisp, direct answer in 1 to 3 simple sentences (15 to 60 words total unless the user explicitly asks for step-by-step detail, lists, or code). Start immediately with the answer—no filler.'
        : '- Keep responses clear, well-structured, and genuinely helpful (around 60-180 words unless asked for a detailed explanation or plan).',
  ];

  if (context) {
    const safeContext = JSON.stringify(context).slice(0, 4500);
    base.push(`\nCurrent user discipline snapshot (real user data):\n${safeContext}`);
  }

  return base.join('\n');
}

function parseCoachHistory(rawHistory: unknown): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter(
      (item): item is CoachTurn =>
        Boolean(item) &&
        typeof item === 'object' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0
    )
    .slice(-14)
    .map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.content.slice(0, 2000) }],
    }));
}

function sanitizeTimeHHMM(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function getClientLocalClock(clientNowIso: unknown, requestedTimeZone: unknown): {
  date: string;
  time: string;
  dayOfWeek: number;
} {
  const instant =
    typeof clientNowIso === 'string' && !Number.isNaN(Date.parse(clientNowIso))
      ? new Date(clientNowIso)
      : new Date();
  let timeZone = 'Asia/Kolkata';
  if (typeof requestedTimeZone === 'string' && requestedTimeZone.trim()) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: requestedTimeZone }).format(instant);
      timeZone = requestedTimeZone;
    } catch {
      // Use India time as the safe default for this India-first app.
    }
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '00';
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  const hour = part('hour');
  const minute = part('minute');
  const [year, month, day] = date.split('-').map(Number);
  return {
    date,
    time: `${hour}:${minute}`,
    dayOfWeek: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

function parseFromNowDurationMinutes(text: string): number | null {
  const fromNow = /(abhi\s*se|abhi\s*se\s*(?:lekar|leke|agle|agale)|अभी\s*से|अभी\s*से\s*(?:लेकर|लेके|अगले|आगे)|from\s+now|starting\s+now|starting\s+from\s+now)/i.test(text);
  if (!fromNow) return null;

  const hourMatch = text.match(/(\d+|one|a|an|एक|डेढ़|सवा)\s*(?:hours?|hrs?|घंटा|घंटे|घंटों)/i);
  if (hourMatch) {
    const token = hourMatch[1].toLowerCase();
    const amount = token === 'one' || token === 'a' || token === 'an' || token === 'एक'
      ? 1
      : token === 'डेढ़' ? 1.5 : token === 'सवा' ? 1.25 : Number(token);
    if (Number.isFinite(amount) && amount > 0 && amount <= 12) return Math.round(amount * 60);
  }

  const minuteMatch = text.match(/(\d+|one|a|an|एक|आधा)\s*(?:minutes?|mins?|मिनट)/i);
  if (minuteMatch) {
    const token = minuteMatch[1].toLowerCase();
    const amount = token === 'one' || token === 'a' || token === 'an' || token === 'एक'
      ? 1
      : token === 'आधा' ? 0.5 : Number(token);
    if (Number.isFinite(amount) && amount > 0 && amount <= 720) return Math.max(1, Math.round(amount));
  }
  return null;
}

function formatClockForReply(hhmm: string): string {
  const [hour, minute] = hhmm.split(':').map(Number);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function sanitizeParsedTask(
  item: Record<string, unknown>,
  todayDate: string
): {
  title: string;
  category: string;
  priority: 'high' | 'medium' | 'low';
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  repeatOption: 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';
  specificDate: string;
  description: string;
} {
  const title =
    typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 100)
      : 'Focused Study Block';
  const category =
    typeof item.category === 'string' && item.category.trim()
      ? item.category.trim().slice(0, 40)
      : 'Study';
  const priority =
    item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium';

  const startTime = sanitizeTimeHHMM(item.startTime, '09:00');
  let endTime = sanitizeTimeHHMM(item.endTime, '10:00');
  if (toMinutes(endTime) <= toMinutes(startTime)) {
    const bumped = Math.min(23 * 60 + 55, toMinutes(startTime) + 45);
    endTime = `${String(Math.floor(bumped / 60)).padStart(2, '0')}:${String(bumped % 60).padStart(2, '0')}`;
  }

  const validRepeat = ['daily', 'weekdays', 'weekends', 'custom', 'once'].includes(
    String(item.repeatOption)
  )
    ? (String(item.repeatOption) as 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once')
    : 'weekdays';

  let daysOfWeek = Array.isArray(item.daysOfWeek)
    ? Array.from(
        new Set(
          item.daysOfWeek
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b)
    : [];

  if (validRepeat === 'daily') daysOfWeek = [0, 1, 2, 3, 4, 5, 6];
  else if (validRepeat === 'weekdays' && daysOfWeek.length === 0) daysOfWeek = [1, 2, 3, 4, 5];
  else if (validRepeat === 'weekends' && daysOfWeek.length === 0) daysOfWeek = [0, 6];
  else if (daysOfWeek.length === 0) daysOfWeek = [1, 2, 3, 4, 5];

  const rawDate = typeof item.specificDate === 'string' ? item.specificDate.trim() : '';
  const specificDate =
    validRepeat === 'once'
      ? /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : todayDate
      : '';

  if (validRepeat === 'once' && specificDate) {
    const dow = new Date(`${specificDate}T12:00:00`).getDay();
    if (!Number.isNaN(dow)) daysOfWeek = [dow];
  }

  const description =
    typeof item.description === 'string' ? item.description.trim().slice(0, 400) : '';

  return {
    title,
    category,
    priority,
    startTime,
    endTime,
    daysOfWeek,
    repeatOption: validRepeat,
    specificDate,
    description,
  };
}

type SanitizedScheduleTask = ReturnType<typeof sanitizeParsedTask>;

function hasScheduleIntent(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return false;

  const hasEnglishAction =
    /\b(schedule|reschedule|timetable|time\s*table|add\s+(?:a\s+|an\s+|my\s+|new\s+)?(?:task|tasks|session|sessions|block|blocks|routine|reminder)|create\s+(?:a\s+|an\s+|my\s+|new\s+)?(?:task|tasks|schedule|timetable|routine|plan)|make\s+(?:a\s+|my\s+)?(?:schedule|timetable|routine|study\s*plan)|plan\s+(?:my|today|tomorrow|this\s+week|day|study|routine|tasks)|put\s+.*\s+(?:in|on)\s+(?:my\s+)?(?:schedule|timetable)|book\s+(?:a\s+)?(?:session|block|slot)|set\s+(?:a\s+|up\s+)?(?:task|session|timetable|routine|reminder)|what\s+(?:do\s+)?i\s+need\s+and\s+schedule)\b/i.test(
      text
    );

  const hasHindiOrHinglishAction =
    /(टाइम\s*टेबल|समय\s*सारणी|टास्क\s*(?:शेड्यूल|बना|जोड़|लगा|सेट|डाल)|शेड्यूल\s*(?:कर|बना|लगा|सेट)|रूटीन\s*(?:बना|शेड्यूल|सेट)|डिटेल्स\s*देख.*(?:टाइम\s*टेबल|टास्क|शेड्यूल)|(?:time\s*table|timetable|task|tasks|routine)\s*(?:schedule|banao|bana\s*do|add\s*kar|set\s*kar|laga\s*do)|schedule\s*kar\s*do|task\s*banao|tasks\s*schedule)/i.test(
      text
    );

  return hasEnglishAction || hasHindiOrHinglishAction;
}

async function runScheduleAwareTurn(params: {
  ai: GoogleGenAI;
  primaryModel: string;
  userMessage: string;
  history: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  role: CoachPersonaRole;
  context?: CoachContextPayload;
  voiceMode: boolean;
  responseStyle: 'quick' | 'balanced';
  preferredLang?: unknown;
}): Promise<{
  mode: 'schedule' | 'chat';
  reply: string;
  scheduledTasks: SanitizedScheduleTask[];
}> {
  const { ai, primaryModel, userMessage, history, role, context, voiceMode, responseStyle, preferredLang } =
    params;

  const todayDate = context?.todayDate || new Date().toISOString().slice(0, 10);
  const relativeDurationMinutes = parseFromNowDurationMinutes(userMessage);
  const localNow = getClientLocalClock(context?.clientNowIso, context?.timeZone);
  const durationWindow = relativeDurationMinutes
    ? (() => {
        const endMinutes = toMinutes(localNow.time) + relativeDurationMinutes;
        const endClock = `${String(Math.floor((endMinutes % 1440) / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
        return { durationMinutes: relativeDurationMinutes, start: localNow.time, end: endClock, endDate: endMinutes >= 1440 ? 'next day' : 'today' };
      })()
    : null;
  const existingTasksSnapshot = Array.isArray(context?.tasks)
    ? JSON.stringify(context.tasks.slice(0, 24)).slice(0, 2500)
    : '[]';
  const habitsSnapshot = Array.isArray(context?.habits)
    ? JSON.stringify(context.habits.slice(0, 12)).slice(0, 1200)
    : '[]';
  const missSnapshot = Array.isArray(context?.recentMissReasons)
    ? JSON.stringify(context.recentMissReasons.slice(-6)).slice(0, 1000)
    : '[]';

  const systemInstruction = buildSystemInstruction(
    role,
    context,
    voiceMode,
    responseStyle,
    preferredLang
  );

  const historyText = history
    .slice(-6)
    .map((h) => `${h.role === 'model' ? 'Assistant' : 'User'}: ${h.parts[0]?.text?.slice(0, 350) || ''}`)
    .filter(Boolean)
    .join('\n');

  const prompt = [
    systemInstruction,
    `Today's date is ${todayDate} (day of week ${new Date(`${todayDate}T12:00:00`).getDay()}, where 0=Sun..6=Sat).`,
    `User's current local time is ${formatClockForReply(localNow.time)} in timezone ${typeof context?.timeZone === 'string' ? context.timeZone : 'Asia/Kolkata'}.`,
        durationWindow ? `IMPORTANT DURATION WINDOW: The user asked for a timetable from now for ${durationWindow.durationMinutes} minutes. Build a real multi-activity timetable inside this exact window: start at ${durationWindow.start}, finish by ${durationWindow.end} (${durationWindow.endDate}). Divide the available time sensibly into 2 or more useful tasks/activities when appropriate, using the user's goals, habits and pending tasks, and include short breaks if useful. Return separate task objects with non-overlapping times. Do NOT create one generic Focus Session covering the whole window. Do NOT schedule anything outside this window.` : '',
    historyText ? `Recent conversation:\n${historyText}` : '',
    `User request:\n"${userMessage}"`,
    `User's current active timetable blocks (DO NOT overlap these times unless replacing/asked):\n${existingTasksSnapshot}`,
    `User's active habits:\n${habitsSnapshot}`,
    `Recent missed tasks/reasons:\n${missSnapshot}`,
    `Scheduling Instructions:`,
    `1. Decide "mode":`,
    `   - Use "schedule" when the user asks to schedule, create, add, plan, set up, or auto-generate timetable tasks/sessions/routines (including checking their details/needs/habits/goals and scheduling tasks for them, OR dictating a specific task/time like "Schedule a study session for 2 PM" or "मेरे डिटेल्स देख के टाइम टेबल टास्क शेड्यूल कर दो").`,
    `   - Use "chat" ONLY if the user is purely asking to read/view their existing schedule (without asking to add/create/plan anything) or asking a general question.`,
    `2. If mode is "schedule":`,
    `   - Output 1 to 6 realistic tasks in "tasks" grounded in the user's request and snapshot details (study goals, pending habits, focus target, missed task recovery).`,
    `   - If a duration window is supplied above, fill it with separate useful task blocks (not one all-window task); the first starts at the supplied current time and the last finishes at the supplied end time. Split the requested duration sensibly and do not go outside it.`,
    `   - Always use 24-hour HH:MM startTime/endTime (e.g. 2 PM -> 14:00 to 15:00), valid category (Study, Work, Exercise, Personal, Deep Work, Fitness, Reading, Mindfulness, Health, or Projects), priority (high, medium, low), daysOfWeek (0..6), and repeatOption (daily, weekdays, weekends, custom, once; if "once", set specificDate to ${todayDate} or the requested YYYY-MM-DD).`,
    `   - Pick free non-overlapping slots if user didn't specify an exact clock time.`,
    `   - Write "reply" confirming the exact tasks & times scheduled (in natural spoken/chat style in the user's language, keeping Devanagari Hindi for Hindi/Hinglish).`,
    `3. If mode is "chat":`,
    `   - Set "tasks" to [] and write a direct helpful "reply".`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await withGeminiRetryAndFallback(primaryModel, (model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        ...thinkingConfigForModel(model),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            mode: { type: Type.STRING },
            reply: { type: Type.STRING },
            tasks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  category: { type: Type.STRING },
                  priority: { type: Type.STRING },
                  startTime: { type: Type.STRING },
                  endTime: { type: Type.STRING },
                  daysOfWeek: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                  repeatOption: { type: Type.STRING },
                  specificDate: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ['title', 'category', 'priority', 'startTime', 'endTime', 'daysOfWeek', 'repeatOption'],
              },
            },
          },
          required: ['mode', 'reply', 'tasks'],
        },
      },
    })
  );

  const rawJson = response.text?.trim();
  if (!rawJson) {
    throw new Error('Assistant did not return a response. Please try again.');
  }

  const parsed = JSON.parse(rawJson) as {
    mode?: string;
    reply?: string;
    tasks?: Array<Record<string, unknown>>;
  };

  const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 6) : [];
  const mode = parsed.mode === 'schedule' && rawTasks.length > 0 ? 'schedule' : 'chat';
  const scheduledTasks =
    mode === 'schedule' ? rawTasks.map((t) => sanitizeParsedTask(t, todayDate)) : [];
  const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';

  return { mode, reply, scheduledTasks };
}

async function startServer() {
  const app = express();

  // Render terminates TLS in front of the Node process. Trust one proxy hop
  // so rate limits use the originating client IP rather than Render's proxy IP.
  app.set('trust proxy', 1);

  const configuredOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const isAllowedOrigin = (origin: string): boolean =>
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    origin === 'capacitor://localhost' ||
    origin === 'app://localhost' ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    configuredOrigins.includes(origin);

  // Native Capacitor requests may not send an Origin header. Browser clients
  // must use a known local origin or one explicitly listed in ALLOWED_ORIGINS.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !isAllowedOrigin(origin)) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Lightweight per-IP protection for public AI endpoints. This is an
  // in-memory guardrail (per Render instance), not a replacement for auth.
  const rateWindowMs = Math.max(10_000, Number(process.env.API_RATE_WINDOW_MS) || 60_000);
  const rateLimitMax = Math.max(1, Number(process.env.API_RATE_LIMIT_MAX) || 30);
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + rateWindowMs };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > rateLimitMax) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    // Periodically remove expired entries to keep memory bounded.
    if (rateBuckets.size > 1000) {
      for (const [ip, entry] of rateBuckets) {
        if (entry.resetAt <= now) rateBuckets.delete(ip);
      }
    }
    next();
  });

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'DISCIPLINEX AI' });
  });

  const normalizeTranscript = (text: string): string => {
    const trimmed = text.trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (
      /^\[?(silence|silent|no speech|inaudible|blank_audio|noise|background noise|music|none|empty)\]?$/i.test(
        lower.replace(/[.!?()]/g, '').trim()
      ) ||
      /^\d{1,2}:\d{2}(?::\d{2})?$/.test(trimmed) ||
      lower.includes('no speech detected') ||
      lower.includes('only silence')
    ) {
      return '';
    }
    return trimmed;
  };

  const transcribeAudioBase64 = async (
    ai: GoogleGenAI,
    rawAudioBase64: string,
    rawMimeType?: unknown
  ): Promise<{ transcript: string; tooLarge?: boolean }> => {
    const cleanBase64 = rawAudioBase64
      .trim()
      .replace(/^data:[^;]+;base64,/i, '')
      .replace(/\s+/g, '');

    if (cleanBase64.length > 5_000_000) {
      return { transcript: '', tooLarge: true };
    }

    const rawMime =
      typeof rawMimeType === 'string'
        ? rawMimeType
            .split(';')[0]
            .trim()
            .toLowerCase()
            .replace(/^video\//, 'audio/')
            .replace('audio/x-matroska', 'audio/webm')
            .replace('audio/mp4a-latm', 'audio/aac')
        : 'audio/webm';
    const mimeType = /^audio\/[a-z0-9.+-]+$/.test(rawMime) ? rawMime : 'audio/webm';

    const runAudioTranscription = async (model: string) => {
      const resp = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: 'Transcribe the spoken words in this audio accurately in the speaker language (Devanagari Hindi for Hindi, English for English, or natural Hinglish). Even if the voice is slightly soft or from a tablet mic across a desk, transcribe clearly. If there are truly no spoken words (only silence or room hum), respond with an empty string "" and nothing else.',
            },
          ],
        },
        config: {
          ...thinkingConfigForModel(model),
        },
      });
      return normalizeTranscript(resp.text || '');
    };

    let spokenText = '';
    let lastTranscribeErr: unknown = null;
    for (const model of ['gemini-3.5-transcribe', 'gemini-3.1-flash-lite']) {
      try {
        spokenText = await runAudioTranscription(model);
        if (spokenText || cleanBase64.length <= 45000) {
          break;
        }
      } catch (err) {
        lastTranscribeErr = err;
        const details = extractGeminiErrorDetails(err);
        if (details.statusCode === 503 && !details.transient) {
          throw err;
        }
      }
    }

    if (!spokenText && lastTranscribeErr) {
      throw lastTranscribeErr;
    }

    return { transcript: spokenText };
  };

  // Ultra-fast single-shot voice Q&A endpoint (like Google AI Mode / Gemini Live)
  app.post('/api/ai/voice-turn', express.json({ limit: '6mb' }), async (req, res) => {
    try {
      const body = req.body as {
        text?: unknown;
        audioBase64?: unknown;
        mimeType?: unknown;
        history?: unknown;
        role?: CoachPersonaRole;
        speed?: CoachSpeedMode;
        responseStyle?: 'quick' | 'balanced';
        preferredLang?: unknown;
        context?: CoachContextPayload;
      };

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable Voice AI.',
        });
        return;
      }

      const primaryModel = resolveModel(body?.speed ?? 'fast');
      const role = resolveRole(body?.role ?? 'concise_buddy');
      const responseStyle = body?.responseStyle === 'balanced' ? 'balanced' : 'quick';
      const history = parseCoachHistory(body?.history);
      const systemInstruction = buildSystemInstruction(
        role,
        body?.context,
        true,
        responseStyle,
        body?.preferredLang
      );

      let spokenPrompt = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : '';
      const hasAudio =
        typeof body?.audioBase64 === 'string' && body.audioBase64.trim().length > 0;

      if (!spokenPrompt && !hasAudio) {
        res.status(400).json({ error: 'Speak or type a question to get a quick answer.' });
        return;
      }

      if (hasAudio && !spokenPrompt) {
        const transcribed = await transcribeAudioBase64(
          ai,
          body.audioBase64 as string,
          body.mimeType
        );
        if (transcribed.tooLarge) {
          res.status(413).json({
            error: 'Audio clip is too large. Keep voice questions under 45 seconds.',
          });
          return;
        }
        if (!transcribed.transcript) {
          res.status(422).json({
            error:
              'Could not detect clear speech. Tap the mic and speak clearly, or type your question.',
          });
          return;
        }
        spokenPrompt = transcribed.transcript;
      }

      if (hasScheduleIntent(spokenPrompt)) {
        const scheduledResult = await runScheduleAwareTurn({
          ai,
          primaryModel,
          userMessage: spokenPrompt,
          history,
          role,
          context: body?.context,
          voiceMode: true,
          responseStyle,
          preferredLang: body?.preferredLang,
        });
        if (!scheduledResult.reply) {
          res.status(502).json({ error: 'Assistant returned an empty response. Please try again.' });
          return;
        }
        res.json({
          transcript: spokenPrompt,
          mode: scheduledResult.mode,
          reply: scheduledResult.reply,
          scheduledTasks: scheduledResult.scheduledTasks,
        });
        return;
      }

      const response = await withGeminiRetryAndFallback(primaryModel, async (model) => {
        const chat = ai.chats.create({
          model,
          history,
          config: {
            systemInstruction,
            ...thinkingConfigForModel(model),
          },
        });
        return chat.sendMessage({ message: spokenPrompt });
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'Assistant returned an empty response. Please try again.' });
        return;
      }

      res.json({ transcript: spokenPrompt, mode: 'chat', reply, scheduledTasks: [] });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Voice Turn error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  // Dedicated voice-to-text endpoint for conversational Voice Assistant chat
  app.post('/api/ai/transcribe', express.json({ limit: '6mb' }), async (req, res) => {
    try {
      const body = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
      };

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable Voice Assistant.',
        });
        return;
      }

      if (typeof body?.audioBase64 !== 'string' || body.audioBase64.trim().length === 0) {
        res.status(400).json({ error: 'No audio recording was provided.' });
        return;
      }

      const result = await transcribeAudioBase64(ai, body.audioBase64, body.mimeType);
      if (result.tooLarge) {
        res.status(413).json({
          error: 'Audio recording is too large. Please keep voice messages under 45 seconds.',
        });
        return;
      }

      if (!result.transcript) {
        res.status(422).json({
          error: 'Could not detect clear speech in your recording. Please speak clearly near the microphone or type your message.',
        });
        return;
      }

      res.json({ transcript: result.transcript });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Transcribe error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  // Single-shot fast audio/text schedule parser + conversational Q&A endpoint
  app.post('/api/ai/parse-schedule', express.json({ limit: '6mb' }), async (req, res) => {
    try {
      const body = req.body as {
        promptText?: unknown;
        audioBase64?: unknown;
        mimeType?: unknown;
        todayDate?: unknown;
        clientNowIso?: unknown;
        timeZone?: unknown;
        existingTasks?: unknown;
        history?: unknown;
      };

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable Voice & AI Assistant.',
        });
        return;
      }

      const todayDate =
        typeof body?.todayDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayDate)
          ? body.todayDate
          : new Date().toISOString().slice(0, 10);

      let combinedText =
        typeof body?.promptText === 'string' ? body.promptText.trim().slice(0, 2500) : '';
      let transcript = combinedText;
      let audioProvided = false;

      if (typeof body?.audioBase64 === 'string' && body.audioBase64.trim().length > 0) {
        audioProvided = true;
        const result = await transcribeAudioBase64(ai, body.audioBase64, body.mimeType);
        if (result.tooLarge) {
          res.status(413).json({
            error: 'Audio recording is too large. Please keep voice messages under 45 seconds.',
          });
          return;
        }

        if (result.transcript) {
          transcript = result.transcript;
          combinedText = combinedText ? `${combinedText}\nSpoken input: ${result.transcript}` : result.transcript;
        }
      }

      if (!combinedText) {
        res.status(audioProvided ? 422 : 400).json({
          error: audioProvided
            ? 'Could not detect clear speech in your recording. Please speak clearly near the microphone or type below.'
            : 'Please speak into the microphone or type a question or schedule request.',
        });
        return;
      }

      // Detect the requested duration, then let the planner divide it into multiple useful tasks.
      const relativeDurationMinutes = parseFromNowDurationMinutes(combinedText);
      const localNow = getClientLocalClock(body?.clientNowIso, body?.timeZone);
      const durationWindow = relativeDurationMinutes
        ? (() => {
            const endMinutes = toMinutes(localNow.time) + relativeDurationMinutes;
            const endClock = `${String(Math.floor((endMinutes % 1440) / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
            return { durationMinutes: relativeDurationMinutes, start: localNow.time, end: endClock, endDate: endMinutes >= 1440 ? 'next day' : 'today' };
          })()
        : null;
      const existingSnapshot = Array.isArray(body?.existingTasks)
        ? JSON.stringify(body.existingTasks.slice(0, 25)).slice(0, 2500)
        : '[]';

      const recentHistory = Array.isArray(body?.history)
        ? body.history
            .filter(
              (h): h is { role: string; text: string } =>
                Boolean(h) &&
                typeof h === 'object' &&
                typeof (h as { text?: unknown }).text === 'string'
            )
            .slice(-6)
            .map((h) => `${h.role === 'assistant' ? 'Assistant' : 'User'}: ${h.text.slice(0, 400)}`)
            .join('\n')
        : '';

      const instructionText = [
        `You are DISCIPLINEX AI's fast Voice & AI Assistant (Google AI Mode + Timetable Planner). Today's date is ${todayDate}.`,
        `The user's current local time is ${formatClockForReply(localNow.time)} (timezone: ${typeof body?.timeZone === 'string' ? body.timeZone : 'Asia/Kolkata'}).`,
                durationWindow ? `IMPORTANT DURATION WINDOW: The user wants a timetable from now for ${durationWindow.durationMinutes} minutes. Create a real multi-activity plan within ${durationWindow.start} to ${durationWindow.end} (${durationWindow.endDate}). Divide it into multiple separate, non-overlapping task objects based on the user's goals and existing tasks; include short breaks if useful. Do NOT return one generic Focus Session spanning the entire window. No tasks outside this window.` : '',
        recentHistory ? `Recent conversation:\n${recentHistory}` : '',
        `User input:\n"${combinedText}"`,
        `Existing active timetable blocks (avoid overlapping these times when scheduling):\n${existingSnapshot}`,
        `Instructions:`,
        `1. Decide the user's intent:`,
        `   - Use mode "schedule" ONLY when the user explicitly asks to add, create, or plan timetable tasks/routines/reminders with activities or times.`,
        `   - Use mode "chat" when the user is greeting, talking, or asking ANY general question (study doubt, concept, math/science/coding, general knowledge, advice, or daily life question).`,
        `2. If mode is "chat":`,
        `   - Set "tasks" to [] (empty array). Do NOT invent fake tasks.`,
        `   - Set "reply" to a crisp, quick, helpful answer in the user's language (2-4 natural sentences unless detailed steps are requested).`,
        `3. If mode is "schedule":`,
        `   - Extract 1 to 8 realistic timetable tasks in "tasks" using 24-hour HH:MM startTime/endTime, categories (Study, Work, Exercise, Personal, Deep Work, Fitness, Reading, Mindfulness, Health, or Projects), priority (high, medium, low), daysOfWeek (0=Sun..6=Sat), repeatOption (daily, weekdays, weekends, custom, once; if once set specificDate YYYY-MM-DD defaulting to ${todayDate}).`,
        `   - When a duration window is supplied, split it into multiple useful non-overlapping timetable blocks; first block begins at the supplied current time and the last ends at the supplied window end. Never make one generic task fill the entire window.`,
        `   - Set "reply" to a brief 1-sentence confirmation.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const parseResponse = await withGeminiRetryAndFallback('gemini-3.1-flash-lite', (model) =>
        ai.models.generateContent({
          model,
          contents: instructionText,
          config: {
            ...thinkingConfigForModel(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                mode: { type: Type.STRING },
                reply: { type: Type.STRING },
                tasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      category: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      startTime: { type: Type.STRING },
                      endTime: { type: Type.STRING },
                      daysOfWeek: {
                        type: Type.ARRAY,
                        items: { type: Type.INTEGER },
                      },
                      repeatOption: { type: Type.STRING },
                      specificDate: { type: Type.STRING },
                      description: { type: Type.STRING },
                    },
                    required: ['title', 'category', 'priority', 'startTime', 'endTime', 'daysOfWeek', 'repeatOption'],
                  },
                },
              },
              required: ['mode', 'reply', 'tasks'],
            },
          },
        })
      );

      const rawJson = parseResponse.text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'AI Assistant did not return a response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        mode?: string;
        reply?: string;
        tasks?: Array<Record<string, unknown>>;
      };

      const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 8) : [];
      const mode = parsed.mode === 'schedule' && rawTasks.length > 0 ? 'schedule' : 'chat';
      const tasks =
        mode === 'schedule' ? rawTasks.map((item) => sanitizeParsedTask(item, todayDate)) : [];
      const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';

      res.json({ transcript, mode, reply, tasks });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Parse Schedule / Voice Assistant error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  app.use(express.json({ limit: '200kb' }));

  app.post('/api/ai/plan-insights', async (req, res) => {
    try {
      const body = req.body as { context?: CoachContextPayload };
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to generate AI Smart Plans.',
        });
        return;
      }

      const context = body?.context || {};
      const todayDate = context.todayDate || new Date().toISOString().slice(0, 10);
      const safeContext = JSON.stringify(context).slice(0, 6000);

      const response = await withGeminiRetryAndFallback('gemini-4-hydrogen', (model) =>
        ai.models.generateContent({
          model,
          contents: [
            `Analyze this student/user's real DISCIPLINEX AI data and generate an intelligent, encouraging discipline diagnosis, missed-task recovery blocks, and personalized recommended timetable blocks.`,
            `Today's date: ${todayDate}`,
            `User real snapshot:\n${safeContext}`,
            `Important guidelines:`,
            `- Ground every insight strictly in the user's real tasks, goals, streaks, focus time, habits, and miss reasons. If the user has few tasks yet, focus on building a sustainable starter routine.`,
            `- Ensure proposedTask and recommendedTasks avoid overlapping the user's existing tasks whenever possible, use 24h HH:MM times, and use daysOfWeek 0..6.`,
            `- Keep bottleneck fixes and recovery suggestions warm, practical, and concise.`,
          ].join('\n\n'),
          config: {
            ...thinkingConfigForModel(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                bottlenecks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      issue: { type: Type.STRING },
                      fix: { type: Type.STRING },
                    },
                    required: ['issue', 'fix'],
                  },
                },
                recoverySuggestions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      missedTaskTitle: { type: Type.STRING },
                      suggestion: { type: Type.STRING },
                      proposedTask: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          category: { type: Type.STRING },
                          priority: { type: Type.STRING },
                          startTime: { type: Type.STRING },
                          endTime: { type: Type.STRING },
                          daysOfWeek: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                          repeatOption: { type: Type.STRING },
                          specificDate: { type: Type.STRING },
                          description: { type: Type.STRING },
                        },
                        required: ['title', 'category', 'priority', 'startTime', 'endTime', 'daysOfWeek', 'repeatOption'],
                      },
                    },
                    required: ['missedTaskTitle', 'suggestion'],
                  },
                },
                recommendedTasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      category: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      startTime: { type: Type.STRING },
                      endTime: { type: Type.STRING },
                      daysOfWeek: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                      repeatOption: { type: Type.STRING },
                      specificDate: { type: Type.STRING },
                      description: { type: Type.STRING },
                      rationale: { type: Type.STRING },
                    },
                    required: [
                      'title',
                      'category',
                      'priority',
                      'startTime',
                      'endTime',
                      'daysOfWeek',
                      'repeatOption',
                      'rationale',
                    ],
                  },
                },
              },
              required: ['summary', 'bottlenecks', 'recoverySuggestions', 'recommendedTasks'],
            },
          },
        })
      );

      const rawJson = response.text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'Gemini did not return plan insights. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        summary?: string;
        bottlenecks?: Array<{ issue?: string; fix?: string }>;
        recoverySuggestions?: Array<{
          missedTaskTitle?: string;
          suggestion?: string;
          proposedTask?: Record<string, unknown>;
        }>;
        recommendedTasks?: Array<Record<string, unknown> & { rationale?: string }>;
      };

      res.json({
        summary: String(parsed.summary || '').trim(),
        bottlenecks: Array.isArray(parsed.bottlenecks)
          ? parsed.bottlenecks.slice(0, 4).map((b) => ({
              issue: String(b.issue || '').trim(),
              fix: String(b.fix || '').trim(),
            }))
          : [],
        recoverySuggestions: Array.isArray(parsed.recoverySuggestions)
          ? parsed.recoverySuggestions.slice(0, 4).map((r) => ({
              missedTaskTitle: String(r.missedTaskTitle || 'Missed Session').trim(),
              suggestion: String(r.suggestion || '').trim(),
              ...(r.proposedTask ? { proposedTask: sanitizeParsedTask(r.proposedTask, todayDate) } : {}),
            }))
          : [],
        recommendedTasks: Array.isArray(parsed.recommendedTasks)
          ? parsed.recommendedTasks.slice(0, 4).map((rec) => ({
              ...sanitizeParsedTask(rec, todayDate),
              rationale: String(rec.rationale || '').trim(),
            }))
          : [],
      });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Plan Insights error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  app.post('/api/coach/stream', async (req, res) => {
    try {
      const body = req.body as {
        message?: unknown;
        history?: unknown;
        role?: CoachPersonaRole;
        speed?: CoachSpeedMode;
        voiceMode?: unknown;
        responseStyle?: 'quick' | 'balanced';
        preferredLang?: unknown;
        context?: CoachContextPayload;
      };

      if (typeof body?.message !== 'string' || body.message.trim().length === 0) {
        res.status(400).json({ error: 'Please enter a message for the AI Assistant.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable the AI Assistant.',
        });
        return;
      }

      const userMessage = body.message.trim().slice(0, 2000);
      const primaryModel = resolveModel(body.speed ?? 'fast');
      const role = resolveRole(body.role);
      const history = parseCoachHistory(body.history);
      const responseStyle = body.responseStyle === 'balanced' ? 'balanced' : 'quick';

      if (hasScheduleIntent(userMessage)) {
        const scheduledResult = await runScheduleAwareTurn({
          ai,
          primaryModel,
          userMessage,
          history,
          role,
          context: body.context,
          voiceMode: Boolean(body.voiceMode),
          responseStyle,
          preferredLang: body.preferredLang,
        });
        if (!scheduledResult.reply) {
          res.status(502).json({ error: 'The AI teacher returned an empty response. Please try again.' });
          return;
        }
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        res.write(`data: ${JSON.stringify({ chunk: scheduledResult.reply })}\n\n`);
        if (scheduledResult.scheduledTasks.length > 0) {
          res.write(
            `data: ${JSON.stringify({
              mode: scheduledResult.mode,
              scheduledTasks: scheduledResult.scheduledTasks,
            })}\n\n`
          );
        }
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
        res.end();
        return;
      }

      const systemInstruction = buildSystemInstruction(
        role,
        body.context,
        Boolean(body.voiceMode),
        responseStyle,
        body.preferredLang
      );

      // Acquire stream and pull first chunk before flushing SSE headers so retries/fallback stay seamless
      const { iterator, firstResult } = await withGeminiRetryAndFallback(primaryModel, async (model) => {
        const chat = ai.chats.create({
          model,
          history,
          config: {
            systemInstruction,
            ...thinkingConfigForModel(model),
          },
        });
        const streamResponse = await chat.sendMessageStream({ message: userMessage });
        const iter = streamResponse[Symbol.asyncIterator]();
        const first = await iter.next();
        return { iterator: iter, firstResult: first };
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      if (!firstResult.done) {
        const firstChunk = firstResult.value as GenerateContentResponse;
        if (firstChunk.text) {
          res.write(`data: ${JSON.stringify({ chunk: firstChunk.text })}\n\n`);
        }
        while (true) {
          const step = await iterator.next();
          if (step.done) break;
          const c = step.value as GenerateContentResponse;
          if (c.text) {
            res.write(`data: ${JSON.stringify({ chunk: c.text })}\n\n`);
          }
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Coach Stream error:', details.message);
      if (!res.headersSent) {
        res.status(details.statusCode).json({ error: details.message });
      } else {
        res.write(`data: ${JSON.stringify({ error: details.message })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/coach', async (req, res) => {
    try {
      const body = req.body as {
        message?: unknown;
        history?: unknown;
        role?: CoachPersonaRole;
        speed?: CoachSpeedMode;
        voiceMode?: unknown;
        responseStyle?: 'quick' | 'balanced';
        preferredLang?: unknown;
        context?: CoachContextPayload;
      };

      if (typeof body?.message !== 'string' || body.message.trim().length === 0) {
        res.status(400).json({ error: 'Please enter a message for your AI Assistant.' });
        return;
      }

      const userMessage = body.message.trim().slice(0, 2000);
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable the AI Assistant.',
        });
        return;
      }

      const primaryModel = resolveModel(body.speed ?? 'fast');
      const role = resolveRole(body.role);
      const history = parseCoachHistory(body.history);
      const responseStyle = body.responseStyle === 'balanced' ? 'balanced' : 'quick';

      if (hasScheduleIntent(userMessage)) {
        const scheduledResult = await runScheduleAwareTurn({
          ai,
          primaryModel,
          userMessage,
          history,
          role,
          context: body.context,
          voiceMode: Boolean(body.voiceMode),
          responseStyle,
          preferredLang: body.preferredLang,
        });
        if (!scheduledResult.reply) {
          res.status(502).json({ error: 'The AI teacher returned an empty response. Please try again.' });
          return;
        }
        res.json({
          reply: scheduledResult.reply,
          mode: scheduledResult.mode,
          scheduledTasks: scheduledResult.scheduledTasks,
        });
        return;
      }

      const systemInstruction = buildSystemInstruction(
        role,
        body.context,
        Boolean(body.voiceMode),
        responseStyle,
        body.preferredLang
      );

      const response = await withGeminiRetryAndFallback(primaryModel, async (model) => {
        const chat = ai.chats.create({
          model,
          history,
          config: {
            systemInstruction,
            ...thinkingConfigForModel(model),
          },
        });
        return chat.sendMessage({ message: userMessage });
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'The AI teacher returned an empty response. Please try again.' });
        return;
      }

      res.json({ reply, mode: 'chat', scheduledTasks: [] });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Coach API error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  app.post('/api/ai/daily-summary', async (req, res) => {
    try {
      const body = req.body as {
        displayName?: unknown;
        todayDate?: unknown;
        timeOfDay?: unknown;
        currentTimeHHMM?: unknown;
        currentStreak?: unknown;
        focusMinutesToday?: unknown;
        completedCount?: unknown;
        totalCount?: unknown;
        upcomingTasks?: Array<{
          title?: unknown;
          category?: unknown;
          priority?: unknown;
          startTime?: unknown;
          endTime?: unknown;
          status?: unknown;
        }>;
      };

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to generate your Daily Summary.',
        });
        return;
      }

      const displayName =
        typeof body?.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim().slice(0, 60)
          : 'Student';
      const todayDate =
        typeof body?.todayDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayDate)
          ? body.todayDate
          : new Date().toISOString().slice(0, 10);
      const timeOfDay =
        body?.timeOfDay === 'afternoon' || body?.timeOfDay === 'evening'
          ? body.timeOfDay
          : 'morning';
      const currentTimeHHMM =
        typeof body?.currentTimeHHMM === 'string' && /^\d{2}:\d{2}$/.test(body.currentTimeHHMM)
          ? body.currentTimeHHMM
          : '08:00';
      const currentStreak = Number.isFinite(Number(body?.currentStreak))
        ? Math.max(0, Number(body.currentStreak))
        : 0;
      const focusMinutesToday = Number.isFinite(Number(body?.focusMinutesToday))
        ? Math.max(0, Number(body.focusMinutesToday))
        : 0;
      const completedCount = Number.isFinite(Number(body?.completedCount))
        ? Math.max(0, Number(body.completedCount))
        : 0;
      const totalCount = Number.isFinite(Number(body?.totalCount))
        ? Math.max(0, Number(body.totalCount))
        : 0;

      const upcomingTasks = Array.isArray(body?.upcomingTasks)
        ? body.upcomingTasks.slice(0, 16).map((t) => ({
            title: String(t?.title || 'Scheduled Block').trim().slice(0, 80),
            category: String(t?.category || 'Study').trim().slice(0, 40),
            priority:
              t?.priority === 'high' || t?.priority === 'low' ? t.priority : 'medium',
            startTime: String(t?.startTime || '09:00').slice(0, 10),
            endTime: String(t?.endTime || '10:00').slice(0, 10),
            status: String(t?.status || 'pending').slice(0, 20),
          }))
        : [];

      const response = await withGeminiRetryAndFallback('gemini-4-hydrogen', (model) =>
        ai.models.generateContent({
          model,
          contents: [
            `Generate a warm, crisp, motivating personalized ${timeOfDay} briefing note for ${displayName} using their DISCIPLINEX AI timetable.`,
            `Context:`,
            JSON.stringify({
              todayDate,
              currentTimeHHMM,
              timeOfDay,
              currentStreakDays: currentStreak,
              focusMinutesToday,
              completedTasksToday: completedCount,
              totalTasksToday: totalCount,
              upcomingTasks,
            }),
            `Guidelines:`,
            `- Reference specific upcoming tasks and start times from upcomingTasks (do NOT invent tasks not listed).`,
            `- If upcomingTasks is empty, warmly acknowledge a clear schedule ahead and suggest adding one small starter block or focus session.`,
            `- Keep "greeting" to 1 short line (<= 12 words).`,
            `- Keep "briefing" to 2-3 encouraging, natural sentences summarizing their upcoming flow and streak/focus momentum.`,
            `- Keep "topPriorityFocus" to 1 concise sentence identifying which upcoming block deserves top focus first (or suggesting a quick 25m block if none).`,
            `- Keep "quickTip" to 1 practical 1-sentence study/discipline tip suited to their day.`,
          ].join('\n\n'),
          config: {
            ...thinkingConfigForModel(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                greeting: { type: Type.STRING },
                briefing: { type: Type.STRING },
                topPriorityFocus: { type: Type.STRING },
                quickTip: { type: Type.STRING },
              },
              required: ['greeting', 'briefing', 'topPriorityFocus', 'quickTip'],
            },
          },
        })
      );

      const rawJson = response.text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'Gemini did not return a daily summary. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        greeting?: string;
        briefing?: string;
        topPriorityFocus?: string;
        quickTip?: string;
      };

      res.json({
        greeting: String(parsed.greeting || `Good ${timeOfDay}, ${displayName}.`).trim(),
        briefing: String(parsed.briefing || '').trim(),
        topPriorityFocus: String(parsed.topPriorityFocus || '').trim(),
        quickTip: String(parsed.quickTip || '').trim(),
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const details = extractGeminiErrorDetails(error);
      console.error('AI Daily Summary error:', details.message);
      res.status(details.statusCode).json({ error: details.message });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DISCIPLINEX AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
