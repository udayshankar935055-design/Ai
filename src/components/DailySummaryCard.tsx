import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Sparkles, Sun, Sunrise, Sunset, Target } from 'lucide-react';
import { apiUrl, getApiAuthHeaders, isNativeBackendUnconfigured } from '../lib/api';
import { CompletionRecord, DisciplineTask } from '../types/discipline';
import { getTaskPriority, timeToMinutes } from '../utils/disciplineEngine';

interface DailySummaryData {
  greeting: string;
  briefing: string;
  topPriorityFocus: string;
  quickTip: string;
  generatedAt: string;
  signature: string;
}

interface DailySummaryCardProps {
  userId: string;
  displayName: string;
  todayKey: string;
  hourOfDay: number;
  currentMinutes: number;
  todayTasks: DisciplineTask[];
  completions: CompletionRecord[];
  currentStreak: number;
  focusMinutesToday: number;
}

export const DailySummaryCard: React.FC<DailySummaryCardProps> = ({
  userId,
  displayName,
  todayKey,
  hourOfDay,
  currentMinutes,
  todayTasks,
  completions,
  currentStreak,
  focusMinutesToday,
}) => {
  const timeOfDay: 'morning' | 'afternoon' | 'evening' =
    hourOfDay < 12 ? 'morning' : hourOfDay < 17 ? 'afternoon' : 'evening';

  const { upcomingTasks, completedCount, totalCount, signature } = useMemo(() => {
    const completionByTask = new Map<string, CompletionRecord>();
    for (const c of completions) {
      if (c.dateKey === todayKey) {
        completionByTask.set(c.taskId, c);
      }
    }

    let completed = 0;
    const upcoming: Array<{
      title: string;
      category: string;
      priority: string;
      startTime: string;
      endTime: string;
      status: 'pending' | 'completed' | 'missed';
    }> = [];

    for (const task of todayTasks) {
      const rec = completionByTask.get(task.id);
      if (rec?.status === 'completed') completed += 1;

      const endMin = timeToMinutes(task.endTime);
      const isUpcoming = !rec && endMin >= currentMinutes - 5;
      if (isUpcoming) {
        upcoming.push({
          title: task.title,
          category: task.category,
          priority: getTaskPriority(task),
          startTime: task.startTime,
          endTime: task.endTime,
          status: 'pending',
        });
      }
    }

    const sig = `${todayKey}|${timeOfDay}|${upcoming
      .map((t) => `${t.title}:${t.startTime}-${t.endTime}:${t.priority}`)
      .join(';')}`;

    return {
      upcomingTasks: upcoming,
      completedCount: completed,
      totalCount: todayTasks.length,
      signature: sig,
    };
  }, [completions, currentMinutes, timeOfDay, todayKey, todayTasks]);

  const storageKey = `disciplinex_daily_summary_v1_${userId || 'guest'}_${todayKey}`;

  const [summary, setSummary] = useState<DailySummaryData | null>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DailySummaryData;
      return parsed && parsed.briefing ? parsed : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const requestedSignatureRef = useRef<string>('');
  const inFlightRef = useRef<boolean>(false);

  const fetchSummary = useCallback(
    async (force = false) => {
      if (inFlightRef.current && !force) return;
      if (!force && requestedSignatureRef.current === signature) return;
      requestedSignatureRef.current = signature;

      if (isNativeBackendUnconfigured()) {
        const nextUp = upcomingTasks[0];
        const localData: DailySummaryData = {
          greeting: `Good ${timeOfDay}, ${displayName}.`,
          briefing:
            totalCount === 0
              ? 'No blocks are scheduled for today yet. Add a focused task block to lock in your momentum.'
              : `${completedCount} of ${totalCount} scheduled blocks completed today with ${focusMinutesToday} focus minutes logged on a ${currentStreak}-day streak.`,
          topPriorityFocus: nextUp
            ? `${nextUp.title} (${nextUp.startTime}–${nextUp.endTime})`
            : 'Review tomorrow’s plan or log a 25-minute deep work sprint.',
          quickTip:
            currentStreak > 0
              ? 'Protect your streak by finishing your highest-priority block before taking a long break.'
              : 'Start with a single 25-minute focus sprint to build unstoppable consistency.',
          generatedAt: new Date().toISOString(),
          signature,
        };
        setSummary(localData);
        setErrorMsg('');
        try {
          localStorage.setItem(storageKey, JSON.stringify(localData));
        } catch {
          // Ignore storage quota issues
        }
        return;
      }

      inFlightRef.current = true;
      setLoading(true);
      setErrorMsg('');

      const nowSnapshot = new Date();
      const requestHHMM = `${String(nowSnapshot.getHours()).padStart(2, '0')}:${String(
        nowSnapshot.getMinutes()
      ).padStart(2, '0')}`;

      try {
        const res = await fetch(apiUrl('/api/ai/daily-summary'), {
          method: 'POST',
          headers: await getApiAuthHeaders(),
          body: JSON.stringify({
            displayName,
            todayDate: todayKey,
            timeOfDay,
            currentTimeHHMM: requestHHMM,
            currentStreak,
            focusMinutesToday,
            completedCount,
            totalCount,
            upcomingTasks,
          }),
        });

        const json = (await res.json().catch(() => ({}))) as {
          greeting?: string;
          briefing?: string;
          topPriorityFocus?: string;
          quickTip?: string;
          generatedAt?: string;
          error?: string;
        };

        if (!res.ok || !json.briefing) {
          throw new Error(json.error || 'Could not generate daily briefing right now.');
        }

        const nextData: DailySummaryData = {
          greeting: json.greeting || `Good ${timeOfDay}, ${displayName}.`,
          briefing: json.briefing,
          topPriorityFocus: json.topPriorityFocus || '',
          quickTip: json.quickTip || '',
          generatedAt: json.generatedAt || new Date().toISOString(),
          signature,
        };

        setSummary(nextData);
        try {
          localStorage.setItem(storageKey, JSON.stringify(nextData));
        } catch {
          // Ignore storage quota issues
        }
      } catch (err) {
        requestedSignatureRef.current = '';
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to load AI morning briefing right now.'
        );
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [
      completedCount,
      currentStreak,
      displayName,
      focusMinutesToday,
      signature,
      storageKey,
      timeOfDay,
      todayKey,
      totalCount,
      upcomingTasks,
    ]
  );

  // Sync cached state when userId or day changes
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as DailySummaryData;
        if (parsed && parsed.briefing) {
          setSummary(parsed);
          if (parsed.signature === signature) {
            requestedSignatureRef.current = signature;
            return;
          }
        }
      }
    } catch {
      // Ignore cache read error
    }
    void fetchSummary(false);
  }, [fetchSummary, signature, storageKey]);

  const TimeIcon =
    timeOfDay === 'morning' ? Sunrise : timeOfDay === 'afternoon' ? Sun : Sunset;

  return (
    <div className="rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-5 sm:p-6 space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600/20 to-violet-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <TimeIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold font-display text-slate-900 dark:text-white">
                Daily Summary
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                <Sparkles className="w-3 h-3" />
                AI Briefing
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {summary?.greeting ||
                `Personalized ${timeOfDay} briefing from ${upcomingTasks.length} upcoming block${
                  upcomingTasks.length === 1 ? '' : 's'
                }`}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchSummary(true)}
          className="min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-indigo-500 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Updating...' : 'Refresh'}
        </button>
      </div>

      {loading && !summary ? (
        <div className="space-y-2 animate-pulse pt-1">
          <div className="h-3.5 w-11/12 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-3.5 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
      ) : errorMsg && !summary ? (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-300">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void fetchSummary(true)}
            className="font-semibold underline shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : summary ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
            {summary.briefing}
          </p>

          {(summary.topPriorityFocus || summary.quickTip) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {summary.topPriorityFocus && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-start gap-2.5">
                  <Target className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-white">Next Priority: </span>
                    {summary.topPriorityFocus}
                  </p>
                </div>
              )}
              {summary.quickTip && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-white">Daily Tip: </span>
                    {summary.quickTip}
                  </p>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Showing cached briefing ({errorMsg})
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
};
