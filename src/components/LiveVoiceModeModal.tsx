import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  CalendarPlus,
  History,
  MessageSquareText,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useLiveSpeech } from '../hooks/useLiveSpeech';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { apiUrl, isNativeBackendUnconfigured } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useDiscipline } from '../context/DisciplineContext';
import {
  AiConversationSession,
  AiHistoryTurn,
  AiScheduledTaskSummary,
  formatHistoryTimestamp,
  useAiHistory,
} from '../utils/aiHistory';
import { RawAiScheduledTask, formatTime12h } from '../utils/disciplineEngine';
import {
  isSpeechSynthesisSupported,
  speakAssistantText,
  stopAssistantSpeech,
  unlockVoiceAudio,
} from '../utils/speechUtils';
import { useVoiceSettings, VoicePersonality } from '../utils/voiceSettings';

interface LiveVoiceModeModalProps {
  open: boolean;
  onClose: () => void;
  onOpenFullChat?: () => void;
}

const STARTER_QUESTIONS = [
  'Schedule a study session for 2 PM',
  'मेरे डिटेल्स देख के मेरे लिए टाइम टेबल टास्क शेड्यूल कर दो',
  'ब्लैक होल क्या होता है, आसान शब्दों में बताओ',
  'Explain quantum tunneling in simple words',
];

const SPEECH_LANG_OPTIONS: Array<{ id: 'en-IN' | 'hi-IN' | 'en-US'; label: string }> = [
  { id: 'en-IN', label: 'EN + HI Auto' },
  { id: 'en-US', label: 'English' },
  { id: 'hi-IN', label: 'हिन्दी (Hindi)' },
];

const PERSONALITY_LABELS: Record<VoicePersonality, string> = {
  concise_buddy: 'Quick Buddy',
  discipline_coach: 'Discipline Teacher',
  study_strategist: 'Study Strategist',
  habit_architect: 'Habit Architect',
};

type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

export const LiveVoiceModeModal: React.FC<LiveVoiceModeModalProps> = ({
  open,
  onClose,
  onOpenFullChat,
}) => {
  const { user, isGuest } = useAuth();
  const { buildAiContextPayload, autoScheduleAiTasks } = useDiscipline();
  const { settings, updateSettings } = useVoiceSettings();
  const scopeId = isGuest ? 'guest_local' : user?.uid || 'guest_local';
  const {
    sessions,
    activeVoiceSessionId,
    upsertSession,
    setActiveSessionId,
    deleteSession,
    clearSessionsBySource,
  } = useAiHistory(scopeId);

  const [turns, setTurns] = useState<AiHistoryTurn[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'voice' | 'all'>('voice');
  const [historyQuery, setHistoryQuery] = useState('');
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const [textInput, setTextInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');
  const [softHint, setSoftHint] = useState('');

  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const currentSessionIdRef = useRef(currentSessionId);
  currentSessionIdRef.current = currentSessionId;
  const openRef = useRef(open);
  openRef.current = open;
  const wasOpenRef = useRef(false);
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const speakingRef = useRef(speaking);
  speakingRef.current = speaking;
  const showHistoryRef = useRef(showHistory);
  showHistoryRef.current = showHistory;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const autoOpeningRef = useRef(false);
  const lastCaptureHadVoiceRef = useRef(false);
  const listenDelayTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const startSpeechRef = useRef<() => boolean>(() => false);
  const startRecorderRef = useRef<() => Promise<void>>(async () => {});
  const recorderSupportedRef = useRef(false);
  const liveSpeechSupportedRef = useRef(false);

  const speechSynthSupported = isSpeechSynthesisSupported();
  void activeVoiceSessionId;

  const clearScheduledListen = useCallback(() => {
    if (listenDelayTimerRef.current !== null) {
      window.clearTimeout(listenDelayTimerRef.current);
      listenDelayTimerRef.current = null;
    }
  }, []);

  const beginListening = useCallback(async (isAutoTrigger: boolean) => {
    if (!openRef.current || thinkingRef.current || showHistoryRef.current) return;
    if (recorderSupportedRef.current) {
      const promptedKey = 'disciplinex_mic_prompted_once_v1';
      let grantedOnce = false;
      let deniedOnce = false;
      try {
        grantedOnce = localStorage.getItem('disciplinex_mic_granted_once_v1') === '1';
        deniedOnce = localStorage.getItem('disciplinex_mic_denied_once_v1') === '1';
      } catch {
        // Ignore storage errors
      }
      if (isAutoTrigger && typeof navigator !== 'undefined' && navigator.permissions?.query) {
        try {
          const status = await navigator.permissions.query({
            name: 'microphone' as PermissionName,
          });
          if (!openRef.current || thinkingRef.current || showHistoryRef.current) return;
          if (status.state === 'denied') return;
          if (status.state === 'prompt' && !grantedOnce && deniedOnce) {
            return;
          }
        } catch {
          if (deniedOnce && !grantedOnce) return;
        }
      } else if (isAutoTrigger && deniedOnce && !grantedOnce) {
        return;
      }
      try {
        localStorage.setItem(promptedKey, '1');
      } catch {
        // Ignore storage errors
      }
      autoOpeningRef.current = isAutoTrigger;
      // Use MediaRecorder as the primary capture path. Android's Web Speech
      // recognition service can play system start/stop tones; MediaRecorder
      // keeps the microphone interaction silent. SpeechRecognition remains
      // the fallback only on devices without MediaRecorder support.
      if (recorderSupportedRef.current) {
        void startRecorderRef.current();
      } else if (liveSpeechSupportedRef.current) {
        const started = startSpeechRef.current();
        if (!started) {
          autoOpeningRef.current = false;
          setError('Voice recognition could not start. Please type your message.');
        }
      } else {
        autoOpeningRef.current = false;
        setError('Voice recognition is unavailable on this device. Please type your message.');
      }
    }
  }, []);

  const scheduleListening = useCallback(
    (delayMs: number, isAutoTrigger: boolean) => {
      clearScheduledListen();
      listenDelayTimerRef.current = window.setTimeout(() => {
        listenDelayTimerRef.current = null;
        if (
          !openRef.current ||
          thinkingRef.current ||
          speakingRef.current ||
          showHistoryRef.current
        ) {
          return;
        }
        void beginListening(isAutoTrigger);
      }, delayMs);
    },
    [beginListening, clearScheduledListen]
  );

  const triggerNextListenIfEnabled = useCallback(() => {
    const trigger = settingsRef.current.autoListenTrigger;
    if (!openRef.current || trigger === 'manual' || showHistoryRef.current) return;
    scheduleListening(360, true);
  }, [scheduleListening]);

  const speakTextWithSettings = useCallback(
    (text: string, chainAutoListen: boolean) => {
      if (!speechSynthSupported) {
        if (chainAutoListen) triggerNextListenIfEnabled();
        return;
      }
      const cur = settingsRef.current;
      const started = speakAssistantText(text, {
        rate: cur.speechRate,
        lang: cur.speechLang,
        onStart: () => setSpeaking(true),
        onEnd: () => {
          setSpeaking(false);
          if (chainAutoListen) triggerNextListenIfEnabled();
        },
        onError: () => {
          setSpeaking(false);
          if (chainAutoListen) triggerNextListenIfEnabled();
        },
      });
      if (!started) {
        setSpeaking(false);
        if (chainAutoListen) triggerNextListenIfEnabled();
      }
    },
    [speechSynthSupported, triggerNextListenIfEnabled]
  );

  const submitVoiceTurn = useCallback(
    async (payload: { text?: string; audioBase64?: string; mimeType?: string }) => {
      // Prevent duplicate microphone callbacks from aborting and re-sending the same turn.
      if (thinkingRef.current) return;
      if (isNativeBackendUnconfigured()) {
        setError(
          'Voice AI needs a hosted backend URL in the Android APK. Set VITE_API_BASE_URL in .env.local before building.'
        );
        return;
      }

      clearScheduledListen();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const fetchTimeoutId = window.setTimeout(() => controller.abort(), 35000);

      stopAssistantSpeech();
      setSpeaking(false);
      setError('');
      setSoftHint('');
      setShowHistory(false);
      thinkingRef.current = true;
      setThinking(true);
      const startedAt = performance.now();
      const cur = settingsRef.current;

      try {
        const res = await fetch(apiUrl('/api/ai/voice-turn'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            ...payload,
            speed: 'fast',
            role: cur.personality,
            responseStyle: cur.responseStyle,
            preferredLang: cur.speechLang,
            history: turnsRef.current.slice(-10).map((t) => ({
              role: t.role,
              content: t.content,
            })),
            context: buildAiContextPayload(),
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error(
            'The Voice AI backend returned an unexpected response. Please try again; if it repeats, check the backend deployment.'
          );
        }

        const data = (await res.json().catch(() => ({}))) as {
          transcript?: string;
          reply?: string;
          scheduledTasks?: RawAiScheduledTask[];
          error?: string;
        };

        if (!res.ok) {
          if (
            res.status === 422 &&
            payload.audioBase64 &&
            cur.autoListenTrigger !== 'manual' &&
            openRef.current
          ) {
            if (lastCaptureHadVoiceRef.current) {
              setSoftHint(
                'Heard sound, but words were unclear — speak a bit louder or closer. Still listening...'
              );
            }
            lastCaptureHadVoiceRef.current = false;
            thinkingRef.current = false;
            setThinking(false);
            triggerNextListenIfEnabled();
            return;
          }
          throw new Error(data.error || 'Could not get a quick answer right now.');
        }

        lastCaptureHadVoiceRef.current = false;
        if (controller.signal.aborted || !openRef.current) return;

        const userText = (data.transcript || payload.text || '').trim();
        const replyText = (data.reply || '').trim();
        const latencyMs = Math.round(performance.now() - startedAt);

        if (!replyText) {
          throw new Error('Assistant returned an empty reply. Please ask again.');
        }

        let resolvedScheduled: AiScheduledTaskSummary[] = [];
        if (Array.isArray(data.scheduledTasks) && data.scheduledTasks.length > 0) {
          try {
            const added = await autoScheduleAiTasks(data.scheduledTasks);
            resolvedScheduled = added.map((item) => ({
              title: item.title,
              category: item.category,
              priority: item.priority,
              startTime: item.startTime,
              endTime: item.endTime,
              daysOfWeek: item.daysOfWeek,
              repeatOption: item.repeatOption,
              specificDate: item.specificDate,
              ...(item.adjustedFrom ? { adjustedFrom: item.adjustedFrom } : {}),
            }));
          } catch (schedErr) {
            console.error('Voice mode auto-schedule failed:', schedErr);
          }
        }

        if (controller.signal.aborted || !openRef.current) return;

        const nowSeed = Date.now();
        const nowIso = new Date().toISOString();
        const appended: AiHistoryTurn[] = [
          ...turnsRef.current,
          ...(userText
            ? [
                {
                  id: `vu_${nowSeed}`,
                  role: 'user' as const,
                  content: userText,
                  timestamp: nowIso,
                },
              ]
            : []),
          {
            id: `va_${nowSeed + 1}`,
            role: 'assistant' as const,
            content: replyText,
            timestamp: nowIso,
            latencyMs,
            ...(resolvedScheduled.length > 0 ? { scheduledTasks: resolvedScheduled } : {}),
          },
        ];

        setTurns(appended);

        const savedId = upsertSession({
          sessionId: currentSessionIdRef.current,
          source: 'voice',
          messages: appended,
          personality: cur.personality,
          setAsActive: true,
        });
        setCurrentSessionId(savedId);

        thinkingRef.current = false;
        setThinking(false);

        if (speechSynthSupported) {
          // Always speak Voice AI replies; the voice-chat experience should not
          // silently fall back to text because an old saved setting was muted.
          speakTextWithSettings(replyText, true);
        } else {
          setError('Your Android WebView does not provide text-to-speech. Enable Google Speech Services or update Android System WebView.');
          triggerNextListenIfEnabled();
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (openRef.current && abortControllerRef.current === controller) {
            setError('Voice AI is taking longer than expected to respond. Please try again in a moment.');
          }
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to reach Voice AI.');
      } finally {
        window.clearTimeout(fetchTimeoutId);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        thinkingRef.current = false;
        setThinking(false);
      }
    },
    [
      autoScheduleAiTasks,
      buildAiContextPayload,
      clearScheduledListen,
      speakTextWithSettings,
      speechSynthSupported,
      triggerNextListenIfEnabled,
      upsertSession,
    ]
  );

  // Silent MediaRecorder + WebAudio AnalyserNode VAD is primary (zero Android mic beep)
  const recorder = useVoiceRecorder({
    maxSeconds: 35,
    autoStopOnSilence: true,
    silenceDurationMs: 950,
    noSpeechTimeoutMs: 7500,
    continuousHandsFree: settings.autoListenTrigger !== 'manual',
    onAudioReady: (audioBase64, mimeType) => {
      autoOpeningRef.current = false;
      return submitVoiceTurn({ audioBase64, mimeType });
    },
    onNoSpeech: () => {
      autoOpeningRef.current = false;
      lastCaptureHadVoiceRef.current = false;
      if (settingsRef.current.autoListenTrigger === 'manual' && openRef.current) {
        setSoftHint('No speech heard — tap the orb and speak clearly near the mic.');
      }
    },
    onError: (msg, code) => {
      const wasAuto = autoOpeningRef.current;
      autoOpeningRef.current = false;
      if (
        wasAuto &&
        (code === 'not-found' || code === 'unsupported' || code === 'insecure-context')
      ) {
        return;
      }
      if (code === 'empty-audio') {
        if (settingsRef.current.autoListenTrigger !== 'manual' && openRef.current) {
          triggerNextListenIfEnabled();
          return;
        }
        setError('Could not hear speech clearly — tap the orb to speak again or type below.');
        return;
      }
      setError(msg);
    },
  });

  // Fallback only if MediaRecorder/getUserMedia is completely unavailable
  const liveSpeech = useLiveSpeech({
    lang: settings.speechLang,
    onFinalTranscript: (transcript) => submitVoiceTurn({ text: transcript }),
    onFallbackNeeded: (reason) => {
      // If native speech recognition cannot start or its service is unavailable,
      // fall back to the existing on-device microphone recorder + server transcription.
      if (recorderSupportedRef.current) {
        autoOpeningRef.current = false;
        void startRecorderRef.current();
      } else {
        setError(`Voice recognition unavailable (${reason}). Please type your message.`);
      }
    },
    onError: (msg) => {
      const wasAuto = autoOpeningRef.current;
      autoOpeningRef.current = false;
      if (!wasAuto) setError(msg);
    },
  });

  recorderSupportedRef.current = recorder.supported;
  liveSpeechSupportedRef.current = liveSpeech.supported;
  startSpeechRef.current = liveSpeech.startListening;
  startRecorderRef.current = recorder.startRecording;
  if (recorder.voiceActive) {
    lastCaptureHadVoiceRef.current = true;
  }

  useEffect(() => {
    if (recorder.voiceActive && softHint) {
      setSoftHint('');
    }
  }, [recorder.voiceActive, softHint]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns.length, thinking, liveSpeech.interimTranscript, showHistory]);

  useEffect(() => {
    if (!open) {
      clearScheduledListen();
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      autoOpeningRef.current = false;
      liveSpeech.abortListening();
      recorder.cancelRecording();
      stopAssistantSpeech();
      setSpeaking(false);
      setThinking(false);
      setError('');
      setSoftHint('');
      setShowHistory(false);
      setConfirmClearHistory(false);

      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        if (turnsRef.current.length > 0) {
          upsertSession({
            sessionId: currentSessionIdRef.current,
            source: 'voice',
            messages: turnsRef.current,
            personality: settingsRef.current.personality,
            setAsActive: false,
          });
        }
        setActiveSessionId('voice', null);
        setCurrentSessionId(null);
        setTurns([]);
      }
      return;
    }

    wasOpenRef.current = true;
    const trigger = settingsRef.current.autoListenTrigger;
    if (trigger !== 'manual') {
      scheduleListening(180, true);
    }

    return () => {
      clearScheduledListen();
    };
  }, [
    clearScheduledListen,
    liveSpeech.abortListening,
    open,
    recorder.cancelRecording,
    scheduleListening,
    setActiveSessionId,
    upsertSession,
  ]);

  useEffect(() => {
    return () => {
      clearScheduledListen();
      abortControllerRef.current?.abort();
      stopAssistantSpeech();
    };
  }, [clearScheduledListen]);

  const filteredSessions = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (historyFilter === 'voice' && s.source !== 'voice') return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.messages.some((m) => m.content.toLowerCase().includes(q))
      );
    });
  }, [historyFilter, historyQuery, sessions]);

  const voiceSessionCount = useMemo(
    () => sessions.filter((s) => s.source === 'voice').length,
    [sessions]
  );

  if (!open) return null;

  const isListening = recorder.recording || liveSpeech.listening;
  const voiceState: VoiceState = isListening
    ? 'listening'
    : thinking
      ? 'thinking'
      : speaking
        ? 'speaking'
        : 'idle';

  const orbAudioScale =
    voiceState === 'listening' && recorder.recording
      ? 1 + Math.min(0.32, recorder.audioLevel / 210)
      : 1;

  const handleOrbPress = () => {
    unlockVoiceAudio();
    setError('');
    setShowHistory(false);
    clearScheduledListen();

    if (speaking) {
      stopAssistantSpeech();
      setSpeaking(false);
      // Small settling delay so speaker hardware releases cleanly before silent mic starts
      scheduleListening(180, false);
      return;
    }

    if (recorder.recording) {
      autoOpeningRef.current = false;
      recorder.stopRecording();
      return;
    }

    if (liveSpeech.listening) {
      autoOpeningRef.current = false;
      liveSpeech.stopListening();
      return;
    }

    if (thinking) return;

    void beginListening(false);
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    unlockVoiceAudio();
    const clean = textInput.trim();
    if (!clean || thinking) return;
    clearScheduledListen();
    liveSpeech.abortListening();
    recorder.cancelRecording();
    setTextInput('');
    void submitVoiceTurn({ text: clean });
  };

  const handleStartNewVoiceChat = () => {
    clearScheduledListen();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    liveSpeech.abortListening();
    recorder.cancelRecording();
    stopAssistantSpeech();
    setSpeaking(false);
    thinkingRef.current = false;
    setThinking(false);
    setError('');
    if (turns.length > 0) {
      upsertSession({
        sessionId: currentSessionId,
        source: 'voice',
        messages: turns,
        personality: settings.personality,
        setAsActive: false,
      });
    }
    setActiveSessionId('voice', null);
    setCurrentSessionId(null);
    setTurns([]);
    setShowHistory(false);
    if (settingsRef.current.autoListenTrigger !== 'manual') {
      scheduleListening(220, true);
    }
  };

  const handleDeleteCurrentVoiceChat = () => {
    clearScheduledListen();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    liveSpeech.abortListening();
    recorder.cancelRecording();
    stopAssistantSpeech();
    setSpeaking(false);
    setThinking(false);
    setError('');
    if (currentSessionId) {
      deleteSession(currentSessionId);
    }
    setActiveSessionId('voice', null);
    setCurrentSessionId(null);
    setTurns([]);
    setShowHistory(false);
  };

  const handleLoadSession = (session: AiConversationSession) => {
    clearScheduledListen();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    liveSpeech.abortListening();
    recorder.cancelRecording();
    stopAssistantSpeech();
    setSpeaking(false);
    setThinking(false);
    setError('');
    setTurns(session.messages);
    if (session.source === 'voice') {
      setCurrentSessionId(session.id);
      setActiveSessionId('voice', session.id);
    } else {
      setCurrentSessionId(null);
    }
    setShowHistory(false);
  };

  const latestReply = [...turns].reverse().find((t) => t.role === 'assistant');
  const handsFreeEnabled = settings.autoListenTrigger !== 'manual';

  return (
    <div
      onPointerDown={() => unlockVoiceAudio()}
      className="fixed inset-0 z-50 bg-[#050814]/90 backdrop-blur-xl flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-voice-title"
    >
      <div className="w-full max-w-2xl md:max-w-3xl h-full sm:h-[min(90vh,820px)] sm:rounded-3xl bg-white dark:bg-[#0B1122] border border-slate-200 dark:border-slate-800/90 flex flex-col overflow-hidden shadow-2xl">
        {/* Top Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-blue-500 text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="live-voice-title"
                className="text-sm sm:text-base font-bold font-display text-slate-900 dark:text-white truncate"
              >
                AI Live Voice &amp; Quick Search
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {PERSONALITY_LABELS[settings.personality]} · {settings.speechRate.toFixed(2).replace(/0$/, '')}x speed ·{' '}
                {settings.responseStyle === 'quick' ? 'Quick Mode' : 'Detailed'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                clearScheduledListen();
                if (!showHistory && isListening) {
                  liveSpeech.abortListening();
                  recorder.cancelRecording();
                }
                setConfirmClearHistory(false);
                setShowHistory((prev) => !prev);
              }}
              className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                showHistory
                  ? 'bg-indigo-600 border-indigo-500 text-white'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500/40'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">History</span>
              {voiceSessionCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                    showHistory
                      ? 'bg-white/20 text-white'
                      : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                  }`}
                >
                  {voiceSessionCount}
                </span>
              )}
            </button>

            {turns.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleStartNewVoiceChat}
                  title="Save current talk to History & start a fresh voice chat"
                  className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500/40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">New</span>
                </button>
                <button
                  type="button"
                  onClick={handleDeleteCurrentVoiceChat}
                  title="Delete current voice talk"
                  aria-label="Delete current voice talk"
                  className="min-h-[36px] px-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-rose-500 hover:border-rose-500/40 inline-flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {onOpenFullChat && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullChat();
                }}
                className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500/40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Full Chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Live Voice Mode"
              className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Controls Bar */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200/80 dark:border-slate-800/70 flex items-center justify-between gap-2 flex-wrap shrink-0 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="flex items-center gap-1 p-0.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {SPEECH_LANG_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateSettings({ speechLang: opt.id })}
                className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  settings.speechLang === opt.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {speechSynthSupported && (
              <button
                type="button"
                onClick={() => {
                  if (settings.autoSpeakReplies) {
                    stopAssistantSpeech();
                    setSpeaking(false);
                  }
                  updateSettings({ autoSpeakReplies: !settings.autoSpeakReplies });
                }}
                className={`min-h-[30px] px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  settings.autoSpeakReplies
                    ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-600 dark:text-indigo-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                {settings.autoSpeakReplies ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                {settings.autoSpeakReplies ? 'Speak On' : 'Muted'}
              </button>
            )}

            {(recorder.supported || liveSpeech.supported) && (
              <button
                type="button"
                onClick={() => {
                  unlockVoiceAudio();
                  const nextTrigger = handsFreeEnabled ? 'manual' : 'on_open';
                  updateSettings({ autoListenTrigger: nextTrigger });
                  if (nextTrigger === 'on_open' && voiceState === 'idle' && !showHistory) {
                    scheduleListening(150, true);
                  }
                }}
                className={`min-h-[30px] px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  handsFreeEnabled
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <AudioLines className="w-3.5 h-3.5" />
                {handsFreeEnabled ? 'Auto-Listen' : 'Tap Mode'}
              </button>
            )}
          </div>
        </div>

        {/* Main Content: Either Voice History Drawer OR Live Orb + Q&A Stream */}
        {showHistory ? (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Saved Voice &amp; AI History
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Every voice conversation is automatically saved so you can resume or replay anytime.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('voice')}
                    className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                      historyFilter === 'voice'
                        ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Live Voice
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('all')}
                    className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                      historyFilter === 'all'
                        ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    All History
                  </button>
                </div>

                {sessions.some((s) => historyFilter === 'all' || s.source === 'voice') &&
                  (confirmClearHistory ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          clearSessionsBySource(historyFilter === 'voice' ? 'voice' : undefined);
                          if (historyFilter === 'voice' || currentSessionId) {
                            setTurns([]);
                            setCurrentSessionId(null);
                          }
                          setConfirmClearHistory(false);
                        }}
                        className="min-h-[28px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Confirm Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearHistory(false)}
                        className="min-h-[28px] px-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(true)}
                      className="min-h-[28px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-rose-500 hover:border-rose-500/40 cursor-pointer"
                    >
                      Clear
                    </button>
                  ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Search past questions or answers..."
                className="w-full min-h-[38px] pl-9 pr-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {filteredSessions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  No saved voice conversations yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Start speaking or ask a quick question—your conversations will appear here automatically.
                </p>
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="mt-2 min-h-[36px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Back to Live Voice
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredSessions.map((session) => {
                  const isCurrent = session.id === currentSessionId;
                  const lastReply = [...session.messages]
                    .reverse()
                    .find((m) => m.role === 'assistant');
                  return (
                    <div
                      key={session.id}
                      className={`rounded-2xl border p-3.5 transition-colors ${
                        isCurrent
                          ? 'bg-indigo-500/8 border-indigo-500/40'
                          : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-indigo-500/30'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleLoadSession(session)}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                                session.source === 'voice'
                                  ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300'
                                  : 'bg-blue-500/15 text-blue-600 dark:text-blue-300'
                              }`}
                            >
                              {session.source === 'voice' ? 'Live Voice' : 'Voice & AI Chat'}
                            </span>
                            <span className="text-[10px] text-slate-400 tabular-nums">
                              {formatHistoryTimestamp(session.updatedAt)} · {session.messages.length} msgs
                            </span>
                            {isCurrent && (
                              <span className="text-[10px] font-semibold text-emerald-500">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-bold text-slate-900 dark:text-white mt-1.5 truncate">
                            {session.title}
                          </p>
                          {lastReply && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                              {lastReply.content}
                            </p>
                          )}
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          {speechSynthSupported && lastReply && (
                            <button
                              type="button"
                              onClick={() => {
                                unlockVoiceAudio();
                                speakTextWithSettings(lastReply.content, false);
                              }}
                              title="Play last answer aloud"
                              className="min-h-[30px] min-w-[30px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-indigo-500 flex items-center justify-center cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              deleteSession(session.id);
                              if (session.id === currentSessionId) {
                                setCurrentSessionId(null);
                                setTurns([]);
                              }
                            }}
                            title="Delete saved conversation"
                            className="min-h-[30px] min-w-[30px] rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
            {/* Interactive Voice Orb */}
            <div className="flex flex-col items-center justify-center text-center pt-1 pb-2 space-y-3">
              <div className="relative flex items-center justify-center">
                {voiceState === 'listening' && (
                  <>
                    <span
                      className="absolute w-32 h-32 rounded-full bg-indigo-500/20 transition-transform duration-100"
                      style={{ transform: `scale(${orbAudioScale})` }}
                    />
                    <span
                      className="absolute w-28 h-28 rounded-full bg-blue-500/25 transition-transform duration-75"
                      style={{ transform: `scale(${1 + (orbAudioScale - 1) * 0.7})` }}
                    />
                  </>
                )}
                {voiceState === 'speaking' && (
                  <span className="absolute w-28 h-28 rounded-full bg-emerald-500/20 animate-pulse" />
                )}
                {voiceState === 'thinking' && (
                  <span className="absolute w-28 h-28 rounded-full border-2 border-indigo-500/50 border-t-transparent animate-spin" />
                )}

                <button
                  type="button"
                  onClick={handleOrbPress}
                  disabled={thinking}
                  aria-label={
                    voiceState === 'listening'
                      ? 'Send voice message now'
                      : voiceState === 'speaking'
                        ? 'Interrupt and speak next question'
                        : 'Tap to speak'
                  }
                  className={`relative w-24 h-24 rounded-full flex items-center justify-center text-white shadow-xl transition-transform active:scale-95 cursor-pointer disabled:cursor-wait ${
                    voiceState === 'listening'
                      ? 'bg-gradient-to-br from-rose-500 via-indigo-600 to-blue-600 shadow-indigo-500/40'
                      : voiceState === 'speaking'
                        ? 'bg-gradient-to-br from-emerald-500 via-teal-600 to-indigo-600 shadow-emerald-500/35'
                        : voiceState === 'thinking'
                          ? 'bg-gradient-to-br from-indigo-700 to-violet-700'
                          : 'bg-gradient-to-br from-indigo-600 via-violet-600 to-blue-600 shadow-indigo-500/35 hover:scale-105'
                  }`}
                >
                  {voiceState === 'listening' ? (
                    <AudioLines className="w-9 h-9 animate-pulse" />
                  ) : voiceState === 'thinking' ? (
                    <RefreshCw className="w-8 h-8 animate-spin" />
                  ) : voiceState === 'speaking' ? (
                    <Volume2 className="w-9 h-9 animate-pulse" />
                  ) : (
                    <Mic className="w-9 h-9" />
                  )}
                </button>
              </div>

              <div className="space-y-1 max-w-md">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {voiceState === 'listening'
                    ? recorder.voiceActive
                      ? `Hearing you...${recorder.recordingSeconds >= 8 ? ` (${recorder.recordingSeconds}s)` : ''}`
                      : handsFreeEnabled
                        ? 'Gemini Live — Listening, speak anytime'
                        : recorder.recording
                          ? `Listening (${recorder.recordingSeconds}s) — tap orb to send`
                          : 'Listening... speak naturally'
                    : voiceState === 'thinking'
                      ? 'Thinking & answering...'
                      : voiceState === 'speaking'
                        ? 'Speaking — wait or tap orb to interrupt'
                        : 'Tap the mic orb & ask anything'}
                </p>

                {liveSpeech.interimTranscript ? (
                  <p className="text-sm font-medium text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 rounded-xl px-3.5 py-2">
                    &ldquo;{liveSpeech.interimTranscript}&rdquo;
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {voiceState === 'listening'
                      ? recorder.voiceActive
                        ? 'Keep speaking — pauses send automatically right away.'
                        : !recorder.signalAlive && handsFreeEnabled
                          ? 'Auto-capturing in quick 5s clips — speak clearly or tap orb anytime to send now.'
                          : handsFreeEnabled
                            ? 'Speak in Hindi or English — AI listens continuously and replies when you pause.'
                            : 'Auto-sends when you pause, or tap the orb to send immediately.'
                      : voiceState === 'idle' && turns.length === 0
                        ? 'Ask anything in English, Hindi, or Hinglish — history saves automatically.'
                        : voiceState === 'speaking' && latestReply?.latencyMs
                          ? `Answered in ${(latestReply.latencyMs / 1000).toFixed(1)}s`
                          : null}
                  </p>
                )}

                {voiceState === 'listening' && recorder.recording && (
                  <div
                    className="flex items-center justify-center gap-1 pt-1"
                    aria-hidden="true"
                  >
                    {[0.35, 0.7, 1, 0.7, 0.35].map((weight, barIdx) => {
                      const barHeight = Math.max(
                        4,
                        Math.min(20, Math.round(4 + recorder.audioLevel * 0.24 * weight))
                      );
                      return (
                        <span
                          key={barIdx}
                          style={{ height: `${barHeight}px` }}
                          className={`w-1 rounded-full transition-all duration-75 ${
                            recorder.voiceActive ? 'bg-emerald-500' : 'bg-indigo-500'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {voiceState === 'listening' && (
                <button
                  type="button"
                  onClick={() => {
                    clearScheduledListen();
                    autoOpeningRef.current = false;
                    liveSpeech.abortListening();
                    recorder.cancelRecording();
                  }}
                  className="min-h-[30px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Pause Listening
                </button>
              )}

              {voiceState === 'speaking' && (
                <button
                  type="button"
                  onClick={() => {
                    stopAssistantSpeech();
                    setSpeaking(false);
                  }}
                  className="min-h-[32px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  Stop Voice
                </button>
              )}
            </div>

            {softHint && !error && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2 text-xs text-amber-700 dark:text-amber-300 text-center">
                {softHint}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300 text-center">
                {error}
              </div>
            )}

            {/* Conversation Cards / Starter Questions */}
            {turns.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={thinking}
                    onClick={() => {
                      liveSpeech.abortListening();
                      recorder.cancelRecording();
                      void submitVoiceTurn({ text: q });
                    }}
                    className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/40 p-3 text-left text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {turns.map((item) => (
                  <div
                    key={item.id}
                    className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        item.role === 'user'
                          ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      <p>{item.content}</p>
                      {item.role === 'assistant' &&
                        item.scheduledTasks &&
                        item.scheduledTasks.length > 0 && (
                          <div className="mt-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 space-y-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Scheduled {item.scheduledTasks.length} Task
                                {item.scheduledTasks.length > 1 ? 's' : ''} to Timetable
                              </span>
                            </div>
                            {item.scheduledTasks.map((st, idx) => (
                              <div
                                key={`${item.id}_vst_${idx}`}
                                className="rounded-lg bg-white/80 dark:bg-slate-950/60 border border-emerald-500/20 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="font-semibold text-slate-900 dark:text-white truncate">
                                  {st.title}
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 shrink-0 tabular-nums">
                                  {formatTime12h(st.startTime)}–{formatTime12h(st.endTime)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      {item.role === 'assistant' && (
                        <div className="mt-1.5 flex items-center gap-3">
                          {item.latencyMs && (
                            <span className="text-[10px] text-slate-400 tabular-nums">
                              {(item.latencyMs / 1000).toFixed(1)}s
                            </span>
                          )}
                          {speechSynthSupported && (
                            <button
                              type="button"
                              onClick={() => {
                                unlockVoiceAudio();
                                speakTextWithSettings(item.content, false);
                              }}
                              className="text-[11px] text-indigo-500 hover:text-indigo-400 font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Volume2 className="w-3 h-3" />
                              Listen
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
            )}
          </div>
        )}

        {/* Google AI Mode Quick Ask Text Bar */}
        <form
          onSubmit={handleTextSubmit}
          className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center gap-2 shrink-0 bg-white dark:bg-[#0B1122]"
        >
          <input
            type="text"
            maxLength={2000}
            value={textInput}
            disabled={thinking}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Or type any question for an instant quick answer..."
            className="flex-1 min-w-0 min-h-[42px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={thinking || !textInput.trim()}
            aria-label="Send quick question"
            className="min-h-[42px] min-w-[42px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
};
