import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Mic,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { useLiveSpeech } from '../hooks/useLiveSpeech';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { apiUrl, isNativeBackendUnconfigured } from '../lib/api';
import { TaskInput, useDiscipline } from '../context/DisciplineContext';
import { DisciplineTask, RepeatOption, TaskPriority } from '../types/discipline';
import {
  DAY_NAMES_SHORT,
  TASK_COLOR_PALETTE,
  findTaskTimeConflict,
  formatTime12h,
  toDateKey,
} from '../utils/disciplineEngine';
import {
  isSpeechSynthesisSupported,
  speakAssistantText,
  stopAssistantSpeech,
  unlockVoiceAudio,
} from '../utils/speechUtils';
import { useVoiceSettings } from '../utils/voiceSettings';

interface VoiceAiTaskModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (count: number) => void;
}

interface ParsedAiTaskDraft {
  title: string;
  category: string;
  priority: TaskPriority;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  repeatOption: RepeatOption;
  specificDate: string;
  description: string;
}

const EXAMPLE_PROMPTS = [
  'Explain Pomodoro technique and how it helps study focus.',
  'Add Calculus Study from 9am to 10:30am on Mon Wed Fri, and Gym from 6pm to 7pm daily.',
  'Create high priority Exam Revision from 4pm to 5:30pm today.',
];

const CATEGORY_COLOR_MAP: Record<string, string> = {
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

export const VoiceAiTaskModal: React.FC<VoiceAiTaskModalProps> = ({
  open,
  onClose,
  onCreated,
}) => {
  const { tasks, bulkAddTasks } = useDiscipline();
  const { settings: voiceSettings } = useVoiceSettings();

  const [promptText, setPromptText] = useState('');
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [lastTranscript, setLastTranscript] = useState('');
  const [assistantReply, setAssistantReply] = useState('');
  const [chatHistory, setChatHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [speaking, setSpeaking] = useState(false);
  const [copiedReply, setCopiedReply] = useState(false);
  const [drafts, setDrafts] = useState<ParsedAiTaskDraft[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());

  const historyRef = useRef(chatHistory);
  historyRef.current = chatHistory;
  const openRef = useRef(open);
  openRef.current = open;
  const abortControllerRef = useRef<AbortController | null>(null);

  const callParseEndpoint = async (
    payload: {
      promptText?: string;
      audioBase64?: string;
      mimeType?: string;
    },
    viaVoice = false
  ) => {
    if (isNativeBackendUnconfigured()) {
      setError(
        'Voice & AI Assistant needs a hosted backend URL in the Android APK. Set VITE_API_BASE_URL in .env.local before running npm run cap:sync, or add tasks manually.'
      );
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    stopAssistantSpeech();
    setSpeaking(false);
    setError('');
    setProcessing(true);

    try {
      const res = await fetch(apiUrl('/api/ai/parse-schedule'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...payload,
          todayDate: toDateKey(new Date()),
          clientNowIso: new Date().toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
          history: historyRef.current.slice(-6),
          existingTasks: tasks.slice(0, 25).map((t) => ({
            title: t.title,
            startTime: t.startTime,
            endTime: t.endTime,
            daysOfWeek: t.daysOfWeek,
            repeatOption: t.repeatOption,
            paused: t.paused,
          })),
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'AI backend server is unreachable from this build. Verify VITE_API_BASE_URL or your internet connection.'
        );
      }

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        transcript?: string;
        mode?: 'schedule' | 'chat';
        reply?: string;
        tasks?: ParsedAiTaskDraft[];
      };

      if (controller.signal.aborted || !openRef.current) return;

      if (!res.ok) {
        throw new Error(data.error || 'Could not process your voice or text request.');
      }

      const heardText = (data.transcript || payload.promptText || '').trim();
      if (data.transcript) {
        setLastTranscript(data.transcript);
        setPromptText(data.transcript);
      }

      const generated = Array.isArray(data.tasks) ? data.tasks : [];
      const replyText = typeof data.reply === 'string' ? data.reply.trim() : '';

      if (generated.length === 0) {
        setDrafts([]);
        setSelectedIndices(new Set());

        if (replyText) {
          setAssistantReply(replyText);
          if (heardText) {
            setChatHistory((prev) => [
              ...prev.slice(-6),
              { role: 'user', text: heardText },
              { role: 'assistant', text: replyText },
            ]);
          }
          if (viaVoice && isSpeechSynthesisSupported() && openRef.current) {
            speakAssistantText(replyText, {
              rate: voiceSettings.speechRate,
              lang: voiceSettings.speechLang,
              onStart: () => setSpeaking(true),
              onEnd: () => setSpeaking(false),
              onError: () => setSpeaking(false),
            });
          }
          return;
        }

        setError('Could not understand that request. Try asking a question or describing tasks with times.');
        return;
      }

      setAssistantReply(replyText);
      setDrafts(generated);
      const sim: DisciplineTask[] = [...tasks];
      const autoSelected = new Set<number>();
      generated.forEach((d, idx) => {
        const conflict = findTaskTimeConflict(
          {
            startTime: d.startTime,
            endTime: d.endTime,
            daysOfWeek: d.daysOfWeek,
            repeatOption: d.repeatOption,
            specificDate: d.specificDate,
            paused: false,
          },
          sim
        );
        if (!conflict) {
          autoSelected.add(idx);
          sim.push({
            id: `sel_${idx}`,
            userId: 'preview',
            ...d,
            color: '#6366F1',
            reminderEnabled: true,
            paused: false,
          });
        }
      });
      setSelectedIndices(autoSelected);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!openRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to reach Voice & AI Assistant.');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setProcessing(false);
    }
  };

  const {
    supported: recorderSupported,
    recording,
    recordingSeconds,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useVoiceRecorder({
    maxSeconds: 45,
    autoStopOnSilence: true,
    silenceDurationMs: 1400,
    noSpeechTimeoutMs: 7500,
    onAudioReady: (audioBase64, mimeType) =>
      callParseEndpoint(
        {
          audioBase64,
          mimeType,
        },
        true
      ),
    onNoSpeech: () => setError('No speech heard — tap the mic and speak clearly or type below.'),
    onError: (msg) => setError(msg),
  });

  const liveSpeech = useLiveSpeech({
    lang: voiceSettings.speechLang,
    onFinalTranscript: (transcript) => {
      setPromptText(transcript);
      return callParseEndpoint({ promptText: transcript }, true);
    },
    onError: (msg) => setError(msg),
  });

  useEffect(() => {
    if (!open) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      liveSpeech.abortListening();
      cancelRecording();
      stopAssistantSpeech();
      setProcessing(false);
      setSpeaking(false);
      return;
    }
    setError('');
    setLastTranscript('');
    setAssistantReply('');
    setChatHistory([]);
    setCopiedReply(false);
    setDrafts([]);
    setSelectedIndices(new Set());
  }, [cancelRecording, liveSpeech.abortListening, open]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopAssistantSpeech();
    };
  }, []);

  const evaluatedDrafts = useMemo(() => {
    const simulated: DisciplineTask[] = [...tasks];
    return drafts.map((d, idx) => {
      const conflict = findTaskTimeConflict(
        {
          startTime: d.startTime,
          endTime: d.endTime,
          daysOfWeek: d.daysOfWeek,
          repeatOption: d.repeatOption,
          specificDate: d.specificDate,
          paused: false,
        },
        simulated
      );

      if (!conflict) {
        simulated.push({
          id: `ai_draft_${idx}`,
          userId: 'preview',
          title: d.title,
          description: d.description,
          category: d.category,
          priority: d.priority,
          startTime: d.startTime,
          endTime: d.endTime,
          daysOfWeek: d.daysOfWeek,
          repeatOption: d.repeatOption,
          specificDate: d.specificDate,
          color: CATEGORY_COLOR_MAP[d.category] || TASK_COLOR_PALETTE[0].value,
          reminderEnabled: true,
          paused: false,
        });
      }

      return { draft: d, idx, conflict };
    });
  }, [drafts, tasks]);

  if (!open) return null;

  const handleToggleSpeak = () => {
    if (!assistantReply) return;
    if (speaking) {
      stopAssistantSpeech();
      setSpeaking(false);
      return;
    }
    speakAssistantText(assistantReply, {
      rate: voiceSettings.speechRate,
      lang: voiceSettings.speechLang,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const handleCopyReply = async () => {
    if (!assistantReply) return;
    try {
      await navigator.clipboard.writeText(assistantReply);
      setCopiedReply(true);
      window.setTimeout(() => setCopiedReply(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const toggleDraftSelection = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleAddSelected = async () => {
    const inputs: TaskInput[] = evaluatedDrafts
      .filter((item) => selectedIndices.has(item.idx) && !item.conflict)
      .map(({ draft }) => ({
        title: draft.title,
        description: draft.description,
        category: draft.category,
        priority: draft.priority,
        startTime: draft.startTime,
        endTime: draft.endTime,
        daysOfWeek: draft.daysOfWeek,
        repeatOption: draft.repeatOption,
        specificDate: draft.specificDate,
        color: CATEGORY_COLOR_MAP[draft.category] || '#6366F1',
        reminderEnabled: true,
      }));

    if (inputs.length === 0) {
      setError('Select at least one non-conflicting task to add.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const count = await bulkAddTasks(inputs);
      onCreated(count);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save generated tasks.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-ai-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="voice-ai-modal-title"
                className="text-lg font-bold font-display text-slate-900 dark:text-white"
              >
                Voice &amp; AI Assistant
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Talk, ask any question, or speak tasks to add to your timetable
              </p>
            </div>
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

        {/* Voice Recorder + Prompt Box */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                {liveSpeech.listening
                  ? 'Listening... speak naturally'
                  : recording
                    ? `Listening... ${recordingSeconds}s`
                    : processing
                      ? 'Answering quickly...'
                      : 'Talk or Give Voice Command'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {liveSpeech.interimTranscript
                  ? `"${liveSpeech.interimTranscript}"`
                  : lastTranscript
                    ? `Heard: "${lastTranscript}"`
                    : 'Ask questions in English, Hindi, or Hinglish — or describe tasks to schedule'}
              </p>
            </div>
            {recording || liveSpeech.listening ? (
              <button
                type="button"
                onClick={() => {
                  if (recording) stopRecording();
                  else liveSpeech.stopListening();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer animate-pulse"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop &amp; Send
              </button>
            ) : (
              <button
                type="button"
                disabled={processing}
                onClick={() => {
                  unlockVoiceAudio();
                  setError('');
                  setLastTranscript('');
                  stopAssistantSpeech();
                  setSpeaking(false);
                  if (recorderSupported) {
                    void startRecording();
                  } else if (liveSpeech.supported) {
                    liveSpeech.startListening();
                  }
                }}
                className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                Start Voice Input
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Or Type Any Question or Schedule Request
            </label>
            <textarea
              rows={3}
              maxLength={2500}
              value={liveSpeech.listening && liveSpeech.interimTranscript ? liveSpeech.interimTranscript : promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="Ask anything (e.g., 'How do I focus better?', 'Explain photosynthesis') or describe a schedule (e.g., 'Study Physics 9am to 10:30am Mon Wed Fri')"
              className="w-full rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {EXAMPLE_PROMPTS.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setPromptText(example)}
                className="text-left text-[11px] px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-500/50 cursor-pointer"
              >
                {example}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={processing || recording || liveSpeech.listening || !promptText.trim()}
            onClick={() => void callParseEndpoint({ promptText: promptText.trim() }, false)}
            className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-45 cursor-pointer"
          >
            <Wand2 className="w-4 h-4" />
            {processing ? 'Answering quickly...' : 'Ask or Generate Schedule'}
          </button>
        </div>

        {/* Conversational Reply Card */}
        {assistantReply && evaluatedDrafts.length === 0 && (
          <div className="rounded-2xl bg-indigo-500/10 border border-indigo-500/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                Assistant Reply
              </span>
              <div className="flex items-center gap-2">
                {isSpeechSynthesisSupported() && (
                  <button
                    type="button"
                    onClick={handleToggleSpeak}
                    className="min-h-[30px] px-2.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-indigo-500/25 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {speaking ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        Stop
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        Listen
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopyReply()}
                  className="min-h-[30px] px-2.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedReply ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>
            <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
              {assistantReply}
            </p>
          </div>
        )}

        {/* Preview Generated Tasks */}
        {evaluatedDrafts.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                Generated Tasks ({evaluatedDrafts.length})
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {selectedIndices.size} selected
              </span>
            </div>

            {assistantReply && (
              <p className="text-xs text-slate-600 dark:text-slate-300">{assistantReply}</p>
            )}

            <div className="space-y-2.5">
              {evaluatedDrafts.map(({ draft, idx, conflict }) => {
                const checked = selectedIndices.has(idx) && !conflict;
                const daysSummary =
                  draft.repeatOption === 'once'
                    ? `Once (${draft.specificDate})`
                    : draft.daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(', ');

                return (
                  <label
                    key={`${draft.title}_${idx}`}
                    className={`block rounded-xl border p-3.5 transition-colors ${
                      conflict
                        ? 'bg-rose-500/5 border-rose-500/30 opacity-80'
                        : checked
                          ? 'bg-indigo-500/10 border-indigo-500/40 cursor-pointer'
                          : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        disabled={Boolean(conflict)}
                        checked={checked}
                        onChange={() => toggleDraftSelection(idx)}
                        className="mt-1 w-4 h-4 accent-indigo-600 rounded"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            {draft.title}
                          </p>
                          <span className="text-xs font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                            {formatTime12h(draft.startTime)} – {formatTime12h(draft.endTime)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {draft.category} · {draft.priority} priority · {daysSummary}
                        </p>
                        {conflict && (
                          <p className="text-[11px] text-rose-500 inline-flex items-center gap-1 pt-0.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            Conflicts with &ldquo;{conflict.title}&rdquo; (
                            {formatTime12h(conflict.startTime)} – {formatTime12h(conflict.endTime)})
                          </p>
                        )}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || selectedIndices.size === 0}
                onClick={() => void handleAddSelected()}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {saving
                  ? 'Saving to Timetable...'
                  : `Add ${selectedIndices.size} ${selectedIndices.size === 1 ? 'Task' : 'Tasks'} to Timetable`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
