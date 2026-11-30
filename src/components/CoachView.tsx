import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  CalendarPlus,
  Check,
  Copy,
  History,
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
  Zap,
} from 'lucide-react';
import { useLiveSpeech } from '../hooks/useLiveSpeech';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { LiveVoiceModeModal } from './LiveVoiceModeModal';
import { VoiceDiagnosticPanel } from './VoiceDiagnosticPanel';
import { apiUrl, isNativeBackendUnconfigured } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { CoachRole, CoachSpeed, useDiscipline } from '../context/DisciplineContext';
import { AiPlanInsights, RepeatOption, TaskPriority } from '../types/discipline';
import {
  AiConversationSession,
  AiHistoryTurn,
  AiScheduledTaskSummary,
  formatHistoryTimestamp,
  useAiHistory,
} from '../utils/aiHistory';
import {
  DAY_NAMES_SHORT,
  RawAiScheduledTask,
  findTaskTimeConflict,
  formatTime12h,
} from '../utils/disciplineEngine';
import {
  isSpeechSynthesisSupported,
  speakAssistantText,
  stopAssistantSpeech,
  unlockVoiceAudio,
} from '../utils/speechUtils';
import { useVoiceSettings } from '../utils/voiceSettings';
import aiCoachEmblem from '../assets/images/ai_coach_emblem_1795364228243.jpg';

const QUICK_PROMPTS = [
  'Schedule a focused study session for 2 PM today.',
  'मेरे डिटेल्स देख के मेरे लिए आज के टाइम टेबल टास्क शेड्यूल कर दो।',
  'ब्लैक होल क्या होता है, आसान शब्दों में बताओ।',
  'Explain active recall in simple words.',
];

const ROLE_OPTIONS: Array<{ id: CoachRole; label: string }> = [
  { id: 'concise_buddy', label: 'Quick AI Buddy' },
  { id: 'discipline_coach', label: 'Discipline Teacher' },
  { id: 'study_strategist', label: 'Study Strategist' },
  { id: 'habit_architect', label: 'Habit Architect' },
];

type CoachMode = 'chat' | 'history' | 'diagnostic' | 'insights';

function formatCoachError(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Could not reach AI Discipline Teacher. Please try again.';
  if (trimmed.startsWith('{') || trimmed.includes('"UNAVAILABLE"') || trimmed.includes('"code":503')) {
    if (trimmed.toLowerCase().includes('high demand') || trimmed.includes('503') || trimmed.includes('UNAVAILABLE')) {
      return 'The AI model is temporarily busy due to high demand. Please tap Retry in a few seconds.';
    }
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string };
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
        return parsed.error.message;
      }
      if (typeof parsed.message === 'string') return parsed.message;
    } catch {
      // Fall through to clean message
    }
  }
  return trimmed;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b_${keyIdx++}`} className="font-semibold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`i_${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

const FormattedCoachContent: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        const bulletMatch = trimmed.match(/^(?:\*|-|•)\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-indigo-400 mt-1 text-xs shrink-0" aria-hidden="true">
                •
              </span>
              <span className="flex-1">{renderInlineFormatting(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineFormatting(line)}</p>;
      })}
    </div>
  );
};

export const CoachView: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { user, isGuest } = useAuth();
  const {
    tasks,
    coachMessages,
    streamingCoachReply,
    autoScheduleAiTasks,
    sendCoachMessage,
    clearCoachHistory,
    buildAiContextPayload,
    addTask,
  } = useDiscipline();

  const { settings: voiceSettings, updateSettings: updateVoiceSettings } = useVoiceSettings();
  const scopeId = isGuest ? 'guest_local' : user?.uid || 'guest_local';
  const {
    sessions: historySessions,
    activeChatSessionId,
    upsertSession,
    setActiveSessionId,
    deleteSession,
    clearSessionsBySource,
  } = useAiHistory(scopeId);

  const [mode, setMode] = useState<CoachMode>('chat');
  const [role, setRole] = useState<CoachRole>(() => voiceSettings.personality || 'concise_buddy');
  const [speed, setSpeed] = useState<CoachSpeed>('fast');

  useEffect(() => {
    if (voiceSettings.personality) {
      setRole(voiceSettings.personality);
    }
  }, [voiceSettings.personality]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [autoSpeakVoiceReplies, setAutoSpeakVoiceReplies] = useState(true);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);

  const [resumedSessionId, setResumedSessionId] = useState<string | null>(null);
  const [resumedStreamingReply, setResumedStreamingReply] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'chat' | 'voice'>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const [insights, setInsights] = useState<AiPlanInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set());
  const [actionNotice, setActionNotice] = useState('');

  const [scheduledTasksByMsgId, setScheduledTasksByMsgId] = useState<
    Record<string, AiScheduledTaskSummary[]>
  >({});

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pendingVoiceReplyRef = useRef(false);
  const prevMsgCountRef = useRef(coachMessages.length);
  const lastMirroredSigRef = useRef('');
  const isArchivingChatRef = useRef(false);
  const explicitlyDeletedChatRef = useRef(false);
  const speechSupported = isSpeechSynthesisSupported();

  const coachMessagesRef = useRef(coachMessages);
  coachMessagesRef.current = coachMessages;
  const activeChatSessionIdRef = useRef(activeChatSessionId);
  activeChatSessionIdRef.current = activeChatSessionId;
  const roleRef = useRef(role);
  roleRef.current = role;
  const scheduledMapRef = useRef(scheduledTasksByMsgId);
  scheduledMapRef.current = scheduledTasksByMsgId;
  const upsertSessionRef = useRef(upsertSession);
  upsertSessionRef.current = upsertSession;
  const setActiveSessionIdRef = useRef(setActiveSessionId);
  setActiveSessionIdRef.current = setActiveSessionId;
  const clearCoachHistoryRef = useRef(clearCoachHistory);
  clearCoachHistoryRef.current = clearCoachHistory;

  const resumedSession = resumedSessionId
    ? historySessions.find((s) => s.id === resumedSessionId) || null
    : null;

  const displayedMessages = resumedSession
    ? resumedSession.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        latencyMs: m.latencyMs,
        scheduledTasks: m.scheduledTasks,
      }))
    : coachMessages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        latencyMs: undefined as number | undefined,
        scheduledTasks: scheduledTasksByMsgId[m.id],
      }));

  const activeStreamingReply = resumedSession ? resumedStreamingReply : streamingCoachReply;

  // Automatically mirror active Voice Chat thread into persistent AI History
  useEffect(() => {
    if (coachMessages.length === 0) {
      lastMirroredSigRef.current = '';
      isArchivingChatRef.current = false;
      explicitlyDeletedChatRef.current = false;
      return;
    }
    if (isArchivingChatRef.current || explicitlyDeletedChatRef.current) return;
    const last = coachMessages[coachMessages.length - 1];
    const schedCount = Object.keys(scheduledTasksByMsgId).length;
    const sig = `${scopeId}:${coachMessages.length}:${last?.id}:${last?.content.length}:${schedCount}`;
    if (sig === lastMirroredSigRef.current) return;
    lastMirroredSigRef.current = sig;

    const turns: AiHistoryTurn[] = coachMessages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.localTimestamp || new Date().toISOString(),
      ...(scheduledTasksByMsgId[m.id]?.length
        ? { scheduledTasks: scheduledTasksByMsgId[m.id] }
        : {}),
    }));
    upsertSession({
      sessionId: activeChatSessionId,
      source: 'chat',
      messages: turns,
      personality: role,
      setAsActive: true,
    });
  }, [activeChatSessionId, coachMessages, role, scheduledTasksByMsgId, scopeId, upsertSession]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [displayedMessages.length, activeStreamingReply, sending, mode]);

  useEffect(() => {
    if (!resumedSession && coachMessages.length > prevMsgCountRef.current) {
      const latest = coachMessages[coachMessages.length - 1];
      if (
        latest?.role === 'assistant' &&
        pendingVoiceReplyRef.current &&
        autoSpeakVoiceReplies &&
        speechSupported
      ) {
        pendingVoiceReplyRef.current = false;
        speakAssistantText(latest.content, {
          rate: voiceSettings.speechRate,
          lang: voiceSettings.speechLang,
          onStart: () => setSpeakingMsgId(latest.id),
          onEnd: () => setSpeakingMsgId((prev) => (prev === latest.id ? null : prev)),
          onError: () => setSpeakingMsgId((prev) => (prev === latest.id ? null : prev)),
        });
      }
    }
    prevMsgCountRef.current = coachMessages.length;
  }, [
    autoSpeakVoiceReplies,
    coachMessages,
    resumedSession,
    speechSupported,
    voiceSettings.speechLang,
    voiceSettings.speechRate,
  ]);

  // On leaving Voice & AI tab (unmount), archive any active chat cleanly into History and reset active view
  useEffect(() => {
    return () => {
      cancelRecordingRef.current();
      stopAssistantSpeech();
      const pendingMsgs = coachMessagesRef.current;
      if (!explicitlyDeletedChatRef.current && pendingMsgs.length > 0) {
        isArchivingChatRef.current = true;
        const turns: AiHistoryTurn[] = pendingMsgs.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          timestamp: m.localTimestamp || new Date().toISOString(),
          ...(scheduledMapRef.current[m.id]?.length
            ? { scheduledTasks: scheduledMapRef.current[m.id] }
            : {}),
        }));
        upsertSessionRef.current({
          sessionId: activeChatSessionIdRef.current,
          source: 'chat',
          messages: turns,
          personality: roleRef.current,
          setAsActive: false,
        });
        setActiveSessionIdRef.current('chat', null);
        void clearCoachHistoryRef.current();
      }
    };
  }, []);

  const sendResumedSessionTurn = async (
    targetSession: AiConversationSession,
    cleanText: string,
    viaVoice: boolean
  ) => {
    const priorHistory = targetSession.messages.slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const contextPayload = buildAiContextPayload();
    const startedAt = performance.now();
    let assembledReply = '';
    let rawScheduledTasks: RawAiScheduledTask[] = [];

    const fetchFallback = async (): Promise<{
      reply: string;
      scheduledTasks: RawAiScheduledTask[];
    }> => {
      const res = await fetch(apiUrl('/api/coach'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanText,
          history: priorHistory,
          role,
          speed,
          preferredLang: voiceSettings.speechLang,
          voiceMode: viaVoice,
          responseStyle: voiceSettings.responseStyle,
          context: contextPayload,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        scheduledTasks?: RawAiScheduledTask[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Unable to get a quick answer right now.');
      return {
        reply: (data.reply || '').trim(),
        scheduledTasks: Array.isArray(data.scheduledTasks) ? data.scheduledTasks : [],
      };
    };

    try {
      const res = await fetch(apiUrl('/api/coach/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanText,
          history: priorHistory,
          role,
          speed,
          preferredLang: voiceSettings.speechLang,
          voiceMode: viaVoice,
          responseStyle: voiceSettings.responseStyle,
          context: contextPayload,
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Unable to reach AI Assistant.');
      }
      const reader = res.headers.get('content-type')?.includes('text/event-stream')
        ? res.body?.getReader()
        : undefined;
      if (!reader) {
        const fb = await fetchFallback();
        assembledReply = fb.reply;
        rawScheduledTasks = fb.scheduledTasks;
      } else {
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            const parsed = JSON.parse(dataLine.slice(6)) as {
              chunk?: string;
              scheduledTasks?: RawAiScheduledTask[];
              error?: string;
            };
            if (parsed.error) throw new Error(parsed.error);
            if (parsed.chunk) {
              assembledReply += parsed.chunk;
              setResumedStreamingReply(assembledReply);
            }
            if (Array.isArray(parsed.scheduledTasks) && parsed.scheduledTasks.length > 0) {
              rawScheduledTasks = parsed.scheduledTasks;
            }
          }
        }
        if (!assembledReply.trim()) {
          const fb = await fetchFallback();
          assembledReply = fb.reply;
          if (fb.scheduledTasks.length > 0) {
            rawScheduledTasks = fb.scheduledTasks;
          }
        }
      }
    } catch (streamErr) {
      if (!assembledReply.trim()) {
        const fb = await fetchFallback().catch(() => {
          throw streamErr;
        });
        assembledReply = fb.reply;
        rawScheduledTasks = fb.scheduledTasks;
      }
    } finally {
      setResumedStreamingReply('');
    }

    const finalReply = assembledReply.trim();
    if (!finalReply) throw new Error('Assistant returned an empty reply. Please try again.');

    let resolvedScheduled: AiScheduledTaskSummary[] = [];
    if (rawScheduledTasks.length > 0) {
      try {
        const added = await autoScheduleAiTasks(rawScheduledTasks);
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
        console.error('Resumed session auto-schedule failed:', schedErr);
      }
    }

    const nowSeed = Date.now();
    const nowIso = new Date().toISOString();
    const latencyMs = Math.round(performance.now() - startedAt);
    const aiTurnId = `ha_${nowSeed + 1}`;
    const updatedTurns: AiHistoryTurn[] = [
      ...targetSession.messages,
      { id: `hu_${nowSeed}`, role: 'user', content: cleanText, timestamp: nowIso },
      {
        id: aiTurnId,
        role: 'assistant',
        content: finalReply,
        timestamp: nowIso,
        latencyMs,
        ...(resolvedScheduled.length > 0 ? { scheduledTasks: resolvedScheduled } : {}),
      },
    ];
    upsertSession({
      sessionId: targetSession.id,
      source: targetSession.source,
      messages: updatedTurns,
      personality: role,
      setAsActive: false,
    });

    if (viaVoice && autoSpeakVoiceReplies && speechSupported) {
      speakAssistantText(finalReply, {
        rate: voiceSettings.speechRate,
        lang: voiceSettings.speechLang,
        onStart: () => setSpeakingMsgId(aiTurnId),
        onEnd: () => setSpeakingMsgId((prev) => (prev === aiTurnId ? null : prev)),
        onError: () => setSpeakingMsgId((prev) => (prev === aiTurnId ? null : prev)),
      });
    }
  };

  const handleSend = async (
    messageText: string,
    skipSaveUserMessage = false,
    viaVoice = false
  ) => {
    const trimmed = messageText.trim();
    if (!trimmed || sending) return;
    stopAssistantSpeech();
    setSpeakingMsgId(null);
    pendingVoiceReplyRef.current = viaVoice;
    explicitlyDeletedChatRef.current = false;
    setError('');
    setLastFailedPrompt('');
    if (!skipSaveUserMessage) {
      setInput('');
    }
    setSending(true);
    try {
      if (resumedSession) {
        await sendResumedSessionTurn(resumedSession, trimmed, viaVoice);
      } else {
        const result = await sendCoachMessage(trimmed, {
          role,
          speed,
          skipSaveUserMessage,
          preferredLang: voiceSettings.speechLang,
          voiceMode: viaVoice,
          responseStyle: voiceSettings.responseStyle,
        });
        if (result && result.scheduledTasks.length > 0) {
          setScheduledTasksByMsgId((prev) => ({
            ...prev,
            [result.assistantMessageId]: result.scheduledTasks.map((item) => ({
              title: item.title,
              category: item.category,
              priority: item.priority,
              startTime: item.startTime,
              endTime: item.endTime,
              daysOfWeek: item.daysOfWeek,
              repeatOption: item.repeatOption,
              specificDate: item.specificDate,
              ...(item.adjustedFrom ? { adjustedFrom: item.adjustedFrom } : {}),
            })),
          }));
        }
      }
    } catch (err) {
      pendingVoiceReplyRef.current = false;
      const rawMsg = err instanceof Error ? err.message : 'Could not reach AI Assistant.';
      setError(formatCoachError(rawMsg));
      setLastFailedPrompt(trimmed);
    } finally {
      setSending(false);
    }
  };

  const handleNewChat = async () => {
    stopAssistantSpeech();
    setSpeakingMsgId(null);
    setError('');
    setResumedSessionId(null);
    if (coachMessages.length > 0) {
      isArchivingChatRef.current = true;
      try {
        upsertSession({
          sessionId: activeChatSessionId,
          source: 'chat',
          messages: coachMessages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            timestamp: m.localTimestamp || new Date().toISOString(),
            ...(scheduledTasksByMsgId[m.id]?.length
              ? { scheduledTasks: scheduledTasksByMsgId[m.id] }
              : {}),
          })),
          personality: role,
          setAsActive: false,
        });
        setActiveSessionId('chat', null);
        setScheduledTasksByMsgId({});
        await clearCoachHistory();
      } finally {
        isArchivingChatRef.current = false;
      }
    }
    setMode('chat');
  };

  const handleDeleteCurrentChat = async () => {
    stopAssistantSpeech();
    setSpeakingMsgId(null);
    setError('');
    if (resumedSession) {
      deleteSession(resumedSession.id);
      setResumedSessionId(null);
      setMode('chat');
      return;
    }
    explicitlyDeletedChatRef.current = true;
    if (activeChatSessionId) {
      deleteSession(activeChatSessionId);
      setActiveSessionId('chat', null);
    }
    setScheduledTasksByMsgId({});
    await clearCoachHistory();
    setMode('chat');
  };

  const handleVoiceAudioReady = async (audioBase64: string, mimeType: string) => {
    if (isNativeBackendUnconfigured()) {
      setError(
        'Voice input needs a hosted backend URL in the Android APK. Set VITE_API_BASE_URL in .env.local before running npm run cap:sync.'
      );
      return;
    }

    setError('');
    setTranscribing(true);
    try {
      const res = await fetch(apiUrl('/api/ai/transcribe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'AI backend server is unreachable from this build. Verify VITE_API_BASE_URL or your internet connection.'
        );
      }

      const data = (await res.json().catch(() => ({}))) as {
        transcript?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Could not transcribe voice input.');
      }

      const transcript = (data.transcript || '').trim();
      if (!transcript) {
        setError('Could not detect clear speech. Please speak clearly near the microphone or type below.');
        return;
      }

      setTranscribing(false);
      await handleSend(transcript, false, true);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Could not transcribe voice input.';
      setError(formatCoachError(rawMsg));
    } finally {
      setTranscribing(false);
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
    onAudioReady: handleVoiceAudioReady,
    onNoSpeech: () => setError(''),
    onError: (msg) => setError(msg),
  });

  const cancelRecordingRef = useRef(cancelRecording);
  cancelRecordingRef.current = cancelRecording;

  const liveSpeech = useLiveSpeech({
    lang: voiceSettings.speechLang,
    onFinalTranscript: (transcript) => handleSend(transcript, false, true),
    onError: (msg) => setError(msg),
  });

  const handleToggleSpeakMessage = (msgId: string, content: string) => {
    if (speakingMsgId === msgId) {
      stopAssistantSpeech();
      setSpeakingMsgId(null);
      return;
    }
    speakAssistantText(content, {
      rate: voiceSettings.speechRate,
      lang: voiceSettings.speechLang,
      onStart: () => setSpeakingMsgId(msgId),
      onEnd: () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev)),
      onError: () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev)),
    });
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSend(input);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const fetchPlanInsights = async () => {
    if (isNativeBackendUnconfigured()) {
      setError(
        'Smart Plan Insights needs a hosted backend URL in the Android APK. Set VITE_API_BASE_URL in .env.local before building.'
      );
      return;
    }

    setError('');
    setActionNotice('');
    setLoadingInsights(true);
    try {
      const res = await fetch(apiUrl('/api/ai/plan-insights'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: buildAiContextPayload() }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'AI backend server is unreachable from this build. Verify VITE_API_BASE_URL or your internet connection.'
        );
      }
      const data = (await res.json().catch(() => ({}))) as AiPlanInsights & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate smart plan insights.');
      }
      setInsights(data);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to analyze schedule.';
      setError(formatCoachError(rawMsg));
    } finally {
      setLoadingInsights(false);
    }
  };

  const handleAddProposedTask = async (
    key: string,
    proposed: {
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
  ) => {
    setError('');
    setActionNotice('');
    const conflict = findTaskTimeConflict(
      {
        startTime: proposed.startTime,
        endTime: proposed.endTime,
        daysOfWeek: proposed.daysOfWeek,
        repeatOption: proposed.repeatOption,
        specificDate: proposed.specificDate,
        paused: false,
      },
      tasks
    );

    if (conflict) {
      setError(
        `Cannot add "${proposed.title}" — overlaps "${conflict.title}" (${formatTime12h(conflict.startTime)} – ${formatTime12h(conflict.endTime)}). Edit or adjust times first.`
      );
      return;
    }

    await addTask({
      title: proposed.title,
      description: proposed.description || 'Added from DISCIPLINEX AI Smart Plan',
      category: proposed.category || 'Study',
      priority: proposed.priority || 'medium',
      startTime: proposed.startTime,
      endTime: proposed.endTime,
      daysOfWeek: proposed.daysOfWeek,
      repeatOption: proposed.repeatOption,
      specificDate: proposed.specificDate,
      color: '#6366F1',
      reminderEnabled: true,
    });
    setAddedKeys((prev) => new Set([...prev, key]));
    setActionNotice(`Added "${proposed.title}" to your timetable.`);
  };

  return (
    <div
      className={`flex flex-col ${
        compact ? 'h-full' : 'h-[calc(100dvh-11.5rem)] min-h-[420px] lg:h-[calc(100vh-7rem)]'
      } rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 overflow-hidden`}
    >
      {/* Header */}
      <div className="p-3.5 sm:p-5 border-b border-slate-200 dark:border-slate-800/90 space-y-2.5 sm:space-y-3 shrink-0">
        <div className={`flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 sm:gap-3 ${compact ? 'pr-12' : ''}`}>
          <div className="flex items-center gap-3 min-w-0">
            {!imgError ? (
              <img
                src={aiCoachEmblem}
                alt="Gemini Discipline Chatbot emblem"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover border border-indigo-500/30 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-bold font-display text-slate-900 dark:text-white truncate">
                Voice &amp; AI Assistant
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                Talk, ask any question, or review your timetable &amp; habits
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 max-w-full flex-wrap">
            {mode === 'chat' && (
              <button
                type="button"
                onClick={() => {
                  unlockVoiceAudio();
                  liveSpeech.abortListening();
                  cancelRecording();
                  stopAssistantSpeech();
                  setLiveVoiceOpen(true);
                }}
                className="min-h-[34px] px-3 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm hover:opacity-95 shrink-0 cursor-pointer"
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>Live Voice</span>
              </button>
            )}

            {compact && (
              <button
                type="button"
                onClick={() => setMode((prev) => (prev === 'history' ? 'chat' : 'history'))}
                className={`min-h-[34px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  mode === 'history'
                    ? 'bg-indigo-600 border-indigo-500 text-white'
                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>History</span>
                {historySessions.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-[10px] font-mono tabular-nums">
                    {historySessions.length}
                  </span>
                )}
              </button>
            )}

            {!compact && (
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setMode('chat')}
                  className={`min-h-[32px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    mode === 'chat'
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Voice Chat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    liveSpeech.abortListening();
                    cancelRecording();
                    setConfirmClearHistory(false);
                    setMode('history');
                  }}
                  className={`min-h-[32px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    mode === 'history'
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>History</span>
                  {historySessions.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-200 text-[10px] font-mono tabular-nums">
                      {historySessions.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    liveSpeech.abortListening();
                    cancelRecording();
                    stopAssistantSpeech();
                    setMode('diagnostic');
                  }}
                  className={`min-h-[32px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    mode === 'diagnostic'
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Mic Test
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('insights');
                    if (!insights && !loadingInsights) void fetchPlanInsights();
                  }}
                  className={`min-h-[32px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    mode === 'insights'
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Smart Plan
                </button>
              </div>
            )}

            {mode === 'chat' && (displayedMessages.length > 0 || resumedSession) && (
              <>
                <button
                  type="button"
                  onClick={() => void handleNewChat()}
                  title="Save this chat in History and start a new chat"
                  className="min-h-[34px] px-2.5 sm:px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500/40 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Chat
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrentChat()}
                  title="Delete this active chat permanently"
                  aria-label="Delete current chat"
                  className="min-h-[34px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-rose-500 hover:border-rose-500/40 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Delete</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Role, Quick Answer Style & Speed Controls (in Chat mode) */}
        {mode === 'chat' && (
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 min-w-0 max-w-full overflow-x-auto">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRole(opt.id);
                    updateVoiceSettings({ personality: opt.id });
                  }}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    role === opt.id
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
              {speechSupported && (
                <button
                  type="button"
                  onClick={() => {
                    if (autoSpeakVoiceReplies) {
                      stopAssistantSpeech();
                      setSpeakingMsgId(null);
                    }
                    setAutoSpeakVoiceReplies((prev) => !prev);
                  }}
                  title={
                    autoSpeakVoiceReplies
                      ? 'Auto-speak voice replies is ON'
                      : 'Auto-speak voice replies is OFF'
                  }
                  className={`min-h-[34px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                    autoSpeakVoiceReplies
                      ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-600 dark:text-indigo-300'
                      : 'bg-slate-100 dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {autoSpeakVoiceReplies ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {autoSpeakVoiceReplies ? 'Voice On' : 'Voice Muted'}
                  </span>
                </button>
              )}

              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setSpeed('fast');
                    updateVoiceSettings({ responseStyle: 'quick' });
                  }}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    voiceSettings.responseStyle === 'quick'
                      ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Zap className="w-3 h-3" />
                  Quick Answer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSpeed('balanced');
                    updateVoiceSettings({ responseStyle: 'balanced' });
                  }}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    voiceSettings.responseStyle === 'balanced'
                      ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Detailed
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* CHAT THREAD, HISTORY, DIAGNOSTIC, OR SMART PLAN */}
      {mode === 'chat' ? (
        <>
          {resumedSession && (
            <div className="px-4 sm:px-6 py-2 bg-indigo-500/10 border-b border-indigo-500/20 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-200 truncate">
                  Saved History: {resumedSession.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setResumedSessionId(null);
                  setError('');
                }}
                className="min-h-[28px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-500/30 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
                Current Chat
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {displayedMessages.length === 0 && !activeStreamingReply ? (
              <div className="max-w-xl mx-auto py-6 text-center space-y-5">
                <div className="space-y-2">
                  <h2 className="text-lg font-bold font-display text-slate-900 dark:text-white">
                    Talk or Ask Anything — Quick Answers
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                    Tap the mic or type in English, Hindi, or Hinglish for instant answers. Every conversation saves automatically to History.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSend(prompt)}
                      className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 p-3.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {displayedMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`group relative max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                          isUser
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white whitespace-pre-wrap'
                            : 'bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {isUser ? msg.content : <FormattedCoachContent content={msg.content} />}
                        {!isUser && msg.scheduledTasks && msg.scheduledTasks.length > 0 && (
                          <div className="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 space-y-2">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Added {msg.scheduledTasks.length} Task
                                {msg.scheduledTasks.length > 1 ? 's' : ''} to Timetable
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {msg.scheduledTasks.map((st, idx) => (
                                <div
                                  key={`${msg.id}_st_${idx}`}
                                  className="rounded-lg bg-white/80 dark:bg-slate-950/60 border border-emerald-500/20 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                                      {st.title}
                                    </p>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {st.category} · {st.priority} ·{' '}
                                      {st.repeatOption === 'once'
                                        ? st.specificDate || 'Today'
                                        : st.repeatOption}
                                      {st.adjustedFrom ? ` (shifted from ${formatTime12h(st.adjustedFrom)})` : ''}
                                    </p>
                                  </div>
                                  <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 shrink-0 tabular-nums">
                                    {formatTime12h(st.startTime)}–{formatTime12h(st.endTime)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {!isUser && (
                          <div className="mt-2 flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => void handleCopy(msg.id, msg.content)}
                              aria-label="Copy response"
                              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-indigo-400 cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                            {speechSupported && (
                              <button
                                type="button"
                                onClick={() => handleToggleSpeakMessage(msg.id, msg.content)}
                                aria-label={
                                  speakingMsgId === msg.id ? 'Stop speaking' : 'Listen to response'
                                }
                                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-indigo-400 cursor-pointer"
                              >
                                {speakingMsgId === msg.id ? (
                                  <>
                                    <VolumeX className="w-3 h-3 text-indigo-400" />
                                    Stop
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="w-3 h-3" />
                                    Listen
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {activeStreamingReply ? (
                  <div className="flex justify-start">
                    <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed bg-slate-100 dark:bg-slate-900/90 border border-indigo-500/40 text-slate-800 dark:text-slate-100">
                      <FormattedCoachContent content={activeStreamingReply} />
                    </div>
                  </div>
                ) : (
                  sending && (
                    <div className="flex justify-start">
                      <div className="rounded-2xl px-4 py-3 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                        Answering quickly...
                      </div>
                    </div>
                  )
                )}
                <div ref={bottomRef} />
              </>
            )}
          </div>

          {error && (
            <div className="mx-4 mb-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-3">
              <span className="leading-relaxed">{error}</span>
              {lastFailedPrompt && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend(lastFailedPrompt, true)}
                  className="min-h-[32px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-700 dark:text-rose-200 font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          )}

          <form
            onSubmit={handleFormSubmit}
            className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800/90 flex items-center gap-2"
          >
            {recording || liveSpeech.listening ? (
              <button
                type="button"
                onClick={() => {
                  if (recording) stopRecording();
                  else liveSpeech.stopListening();
                }}
                aria-label="Stop listening and send"
                className="min-h-[44px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer animate-pulse"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{recording ? `${recordingSeconds}s` : 'Listening'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={sending || transcribing}
                onClick={() => {
                  unlockVoiceAudio();
                  setError('');
                  stopAssistantSpeech();
                  setSpeakingMsgId(null);
                  if (recorderSupported) {
                    void startRecording();
                  } else {
                    liveSpeech.startListening();
                  }
                }}
                aria-label="Speak to AI Assistant"
                title="Tap to talk"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-indigo-600 dark:text-indigo-400 hover:border-indigo-500/50 flex items-center justify-center shrink-0 disabled:opacity-45 cursor-pointer"
              >
                {transcribing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>
            )}
            <input
              type="text"
              maxLength={2000}
              value={liveSpeech.listening ? liveSpeech.interimTranscript : input}
              disabled={recording || liveSpeech.listening || transcribing}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                liveSpeech.listening
                  ? 'Listening... speak naturally'
                  : recording
                    ? 'Recording... tap stop when done'
                    : transcribing
                      ? 'Processing voice...'
                      : 'Ask anything for a quick answer...'
              }
              className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 sm:px-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 disabled:opacity-70"
            />
            <button
              type="submit"
              disabled={sending || transcribing || recording || liveSpeech.listening || !input.trim()}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </>
      ) : mode === 'history' ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Conversation History (Voice &amp; AI Chat)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Browse, listen to, or continue any past Voice Chat or Live Voice conversation.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'chat', label: 'Voice Chat' },
                    { id: 'voice', label: 'Live Voice' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHistoryFilter(tab.id)}
                    className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      historyFilter === tab.id
                        ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {historySessions.length > 0 &&
                (confirmClearHistory ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        clearSessionsBySource(historyFilter === 'all' ? undefined : historyFilter);
                        setResumedSessionId(null);
                        setConfirmClearHistory(false);
                      }}
                      className="min-h-[32px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Confirm Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(false)}
                      className="min-h-[32px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(true)}
                    className="min-h-[32px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-rose-500 hover:border-rose-500/40 cursor-pointer"
                  >
                    Clear History
                  </button>
                ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search past questions, topics, or answers..."
              className="w-full min-h-[40px] pl-10 pr-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {(() => {
            const q = historySearch.trim().toLowerCase();
            const list = historySessions.filter((s) => {
              if (historyFilter !== 'all' && s.source !== historyFilter) return false;
              if (!q) return true;
              return (
                s.title.toLowerCase().includes(q) ||
                s.messages.some((m) => m.content.toLowerCase().includes(q))
              );
            });

            if (list.length === 0) {
              return (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-8 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    No matching saved conversations
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ask a question in Voice Chat or Live Voice Mode—your conversations are saved automatically.
                  </p>
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {list.map((session) => {
                  const lastReply = [...session.messages]
                    .reverse()
                    .find((m) => m.role === 'assistant');
                  const isActiveChat = session.id === activeChatSessionId;
                  return (
                    <div
                      key={session.id}
                      className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                        resumedSessionId === session.id || isActiveChat
                          ? 'bg-indigo-500/8 border-indigo-500/40'
                          : 'bg-slate-50 dark:bg-slate-900/75 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                              session.source === 'voice'
                                ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300'
                                : 'bg-blue-500/15 text-blue-600 dark:text-blue-300'
                            }`}
                          >
                            {session.source === 'voice' ? 'Live Voice' : 'Voice Chat'}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {formatHistoryTimestamp(session.updatedAt)} · {session.messages.length} msgs
                          </span>
                        </div>

                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {session.title}
                        </p>

                        {lastReply && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                            {lastReply.content}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            stopAssistantSpeech();
                            setSpeakingMsgId(null);
                            if (session.id === activeChatSessionId) {
                              setResumedSessionId(null);
                            } else {
                              setResumedSessionId(session.id);
                            }
                            setMode('chat');
                          }}
                          className="min-h-[34px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          {session.id === activeChatSessionId ? 'Open Active' : 'Open & Continue'}
                        </button>

                        <div className="flex items-center gap-1.5">
                          {speechSupported && lastReply && (
                            <button
                              type="button"
                              onClick={() => handleToggleSpeakMessage(session.id, lastReply.content)}
                              className="min-h-[34px] min-w-[34px] rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-indigo-500 flex items-center justify-center cursor-pointer"
                              title="Listen to last answer"
                            >
                              {speakingMsgId === session.id ? (
                                <VolumeX className="w-3.5 h-3.5" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              deleteSession(session.id);
                              if (resumedSessionId === session.id) {
                                setResumedSessionId(null);
                              }
                            }}
                            className="min-h-[34px] min-w-[34px] rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                            title="Delete conversation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      ) : mode === 'diagnostic' ? (
        <VoiceDiagnosticPanel />
      ) : (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold font-display text-slate-900 dark:text-white">
                Personalized Smart Plan, Bottlenecks &amp; Missed-Task Recovery
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generated directly from your live tasks, goals, habits, focus sessions, and miss reasons
              </p>
            </div>
            <button
              type="button"
              disabled={loadingInsights}
              onClick={() => void fetchPlanInsights()}
              className="min-h-[40px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingInsights ? 'animate-spin' : ''}`} />
              {loadingInsights ? 'Analyzing Routine...' : 'Refresh AI Plan'}
            </button>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          {actionNotice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-600 dark:text-emerald-300">
              {actionNotice}
            </div>
          )}

          {loadingInsights && !insights ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-24 rounded-2xl bg-slate-100 dark:bg-slate-900" />
              <div className="h-40 rounded-2xl bg-slate-100 dark:bg-slate-900" />
            </div>
          ) : insights ? (
            <div className="space-y-6">
              {insights.summary && (
                <div className="rounded-2xl bg-indigo-500/10 border border-indigo-500/30 p-5">
                  <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 mb-1">
                    Discipline Assessment
                  </p>
                  <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                    {insights.summary}
                  </p>
                </div>
              )}

              {/* Bottlenecks */}
              {insights.bottlenecks.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                    Detected Routine Bottlenecks
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {insights.bottlenecks.map((b, i) => (
                      <div
                        key={i}
                        className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5"
                      >
                        <p className="text-xs font-bold text-slate-900 dark:text-white">{b.issue}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {b.fix}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Missed Task Recovery */}
              {insights.recoverySuggestions.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                    Missed-Task Recovery Suggestions
                  </h3>
                  <div className="space-y-3">
                    {insights.recoverySuggestions.map((rec, i) => {
                      const addKey = `rec_${i}`;
                      const alreadyAdded = addedKeys.has(addKey);
                      return (
                        <div
                          key={i}
                          className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">
                              {rec.missedTaskTitle}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {rec.suggestion}
                            </p>
                            {rec.proposedTask && (
                              <p className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                                Proposed: {rec.proposedTask.title} · {formatTime12h(rec.proposedTask.startTime)} –{' '}
                                {formatTime12h(rec.proposedTask.endTime)}
                              </p>
                            )}
                          </div>
                          {rec.proposedTask && (
                            <button
                              type="button"
                              disabled={alreadyAdded}
                              onClick={() => void handleAddProposedTask(addKey, rec.proposedTask!)}
                              className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                              {alreadyAdded ? 'Added' : 'Add Recovery Block'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Recommended Tasks */}
              {insights.recommendedTasks.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold font-display text-slate-900 dark:text-white">
                    Recommended Timetable Additions
                  </h3>
                  <div className="space-y-3">
                    {insights.recommendedTasks.map((task, i) => {
                      const addKey = `sug_${i}`;
                      const alreadyAdded = addedKeys.has(addKey);
                      const daysStr =
                        task.repeatOption === 'once'
                          ? `Once (${task.specificDate})`
                          : task.daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(', ');
                      return (
                        <div
                          key={i}
                          className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-bold text-slate-900 dark:text-white">
                                {task.title}
                              </p>
                              <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                                {formatTime12h(task.startTime)} – {formatTime12h(task.endTime)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {task.category} · {task.priority} priority · {daysStr}
                            </p>
                            {task.rationale && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                {task.rationale}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={alreadyAdded}
                            onClick={() => void handleAddProposedTask(addKey, task)}
                            className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                            {alreadyAdded ? 'Added' : 'Add to Timetable'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Click &ldquo;Refresh AI Plan&rdquo; to inspect bottlenecks and personalized block suggestions.
              </p>
            </div>
          )}
        </div>
      )}

      <LiveVoiceModeModal
        open={liveVoiceOpen}
        onClose={() => setLiveVoiceOpen(false)}
      />
    </div>
  );
};
