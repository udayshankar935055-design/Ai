import { useCallback, useEffect, useState } from 'react';
import { VoicePersonality } from './voiceSettings';

export type AiSessionSource = 'voice' | 'chat';

export interface AiScheduledTaskSummary {
  title: string;
  category: string;
  priority: 'high' | 'medium' | 'low';
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  repeatOption: 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';
  specificDate: string;
  adjustedFrom?: string;
}

export interface AiHistoryTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  latencyMs?: number;
  scheduledTasks?: AiScheduledTaskSummary[];
}

export interface AiConversationSession {
  id: string;
  source: AiSessionSource;
  title: string;
  personality: VoicePersonality;
  createdAt: string;
  updatedAt: string;
  messages: AiHistoryTurn[];
}

interface AiHistoryStoreState {
  activeVoiceSessionId: string | null;
  activeChatSessionId: string | null;
  sessions: AiConversationSession[];
}

const HISTORY_KEY_PREFIX = 'disciplinex_ai_history_v1_';
const HISTORY_UPDATED_EVENT = 'disciplinex:ai-history-updated';
const MAX_STORED_SESSIONS = 60;
const MAX_TURNS_PER_SESSION = 80;

function storageKey(scopeId: string): string {
  const safeScope = (scopeId || 'guest_local').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${HISTORY_KEY_PREFIX}${safeScope}`;
}

function emptyStore(): AiHistoryStoreState {
  return {
    activeVoiceSessionId: null,
    activeChatSessionId: null,
    sessions: [],
  };
}

export function deriveSessionTitle(messages: AiHistoryTurn[], source: AiSessionSource): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (firstUser) {
    const clean = firstUser.content.replace(/\s+/g, ' ').trim();
    return clean.length > 58 ? `${clean.slice(0, 58)}…` : clean;
  }
  const firstAny = messages.find((m) => m.content.trim().length > 0);
  if (firstAny) {
    const clean = firstAny.content.replace(/\s+/g, ' ').trim();
    return clean.length > 58 ? `${clean.slice(0, 58)}…` : clean;
  }
  return source === 'voice' ? 'Voice Conversation' : 'AI Chat Conversation';
}

export function loadAiHistoryStore(scopeId: string): AiHistoryStoreState {
  if (typeof localStorage === 'undefined') return emptyStore();
  try {
    const raw = localStorage.getItem(storageKey(scopeId));
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<AiHistoryStoreState>;
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions
          .filter(
            (s): s is AiConversationSession =>
              Boolean(s) &&
              typeof s.id === 'string' &&
              (s.source === 'voice' || s.source === 'chat') &&
              Array.isArray(s.messages)
          )
          .slice(0, MAX_STORED_SESSIONS)
      : [];

    return {
      activeVoiceSessionId:
        typeof parsed.activeVoiceSessionId === 'string' ? parsed.activeVoiceSessionId : null,
      activeChatSessionId:
        typeof parsed.activeChatSessionId === 'string' ? parsed.activeChatSessionId : null,
      sessions,
    };
  } catch {
    return emptyStore();
  }
}

export function saveAiHistoryStore(scopeId: string, state: AiHistoryStoreState): void {
  const trimmed: AiHistoryStoreState = {
    ...state,
    sessions: state.sessions
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, MAX_STORED_SESSIONS),
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(storageKey(scopeId), JSON.stringify(trimmed));
    } catch {
      // If quota is full, trim oldest sessions and retry once
      try {
        localStorage.setItem(
          storageKey(scopeId),
          JSON.stringify({
            ...trimmed,
            sessions: trimmed.sessions.slice(0, 20),
          })
        );
      } catch {
        // Ignore storage errors
      }
    }
  }

  if (typeof window !== 'undefined') {
    const emit = () => {
      window.dispatchEvent(
        new CustomEvent<{ scopeId: string; state: AiHistoryStoreState }>(HISTORY_UPDATED_EVENT, {
          detail: { scopeId, state: trimmed },
        })
      );
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(emit);
    } else {
      window.setTimeout(emit, 0);
    }
  }
}

export function formatHistoryTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  const timePart = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) return `Today, ${timePart}`;
  if (isYesterday) return `Yesterday, ${timePart}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timePart}`;
}

export function useAiHistory(scopeId: string) {
  const [store, setStore] = useState<AiHistoryStoreState>(() => loadAiHistoryStore(scopeId));

  useEffect(() => {
    setStore(loadAiHistoryStore(scopeId));
  }, [scopeId]);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ scopeId: string; state: AiHistoryStoreState }>).detail;
      if (detail && detail.scopeId === scopeId) {
        setStore(detail.state);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey(scopeId)) {
        setStore(loadAiHistoryStore(scopeId));
      }
    };
    window.addEventListener(HISTORY_UPDATED_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(HISTORY_UPDATED_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, [scopeId]);

  const upsertSession = useCallback(
    (params: {
      sessionId?: string | null;
      source: AiSessionSource;
      messages: AiHistoryTurn[];
      personality: VoicePersonality;
      setAsActive?: boolean;
    }): string => {
      const current = loadAiHistoryStore(scopeId);
      const nowIso = new Date().toISOString();
      const cleanMessages = params.messages.slice(-MAX_TURNS_PER_SESSION);
      const targetId =
        params.sessionId ||
        `${params.source}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const existingIdx = current.sessions.findIndex((s) => s.id === targetId);
      const updatedSession: AiConversationSession =
        existingIdx >= 0
          ? {
              ...current.sessions[existingIdx],
              title: deriveSessionTitle(cleanMessages, params.source),
              personality: params.personality,
              updatedAt: nowIso,
              messages: cleanMessages,
            }
          : {
              id: targetId,
              source: params.source,
              title: deriveSessionTitle(cleanMessages, params.source),
              personality: params.personality,
              createdAt: nowIso,
              updatedAt: nowIso,
              messages: cleanMessages,
            };

      const nextSessions =
        existingIdx >= 0
          ? current.sessions.map((s) => (s.id === targetId ? updatedSession : s))
          : [updatedSession, ...current.sessions];

      const nextState: AiHistoryStoreState = {
        ...current,
        sessions: nextSessions,
        ...(params.setAsActive !== false
          ? params.source === 'voice'
            ? { activeVoiceSessionId: targetId }
            : { activeChatSessionId: targetId }
          : {}),
      };

      saveAiHistoryStore(scopeId, nextState);
      return targetId;
    },
    [scopeId]
  );

  const setActiveSessionId = useCallback(
    (source: AiSessionSource, sessionId: string | null) => {
      const current = loadAiHistoryStore(scopeId);
      saveAiHistoryStore(scopeId, {
        ...current,
        ...(source === 'voice'
          ? { activeVoiceSessionId: sessionId }
          : { activeChatSessionId: sessionId }),
      });
    },
    [scopeId]
  );

  const deleteSession = useCallback(
    (sessionId: string) => {
      const current = loadAiHistoryStore(scopeId);
      saveAiHistoryStore(scopeId, {
        activeVoiceSessionId:
          current.activeVoiceSessionId === sessionId ? null : current.activeVoiceSessionId,
        activeChatSessionId:
          current.activeChatSessionId === sessionId ? null : current.activeChatSessionId,
        sessions: current.sessions.filter((s) => s.id !== sessionId),
      });
    },
    [scopeId]
  );

  const clearSessionsBySource = useCallback(
    (source?: AiSessionSource) => {
      const current = loadAiHistoryStore(scopeId);
      if (!source) {
        saveAiHistoryStore(scopeId, emptyStore());
        return;
      }
      saveAiHistoryStore(scopeId, {
        activeVoiceSessionId: source === 'voice' ? null : current.activeVoiceSessionId,
        activeChatSessionId: source === 'chat' ? null : current.activeChatSessionId,
        sessions: current.sessions.filter((s) => s.source !== source),
      });
    },
    [scopeId]
  );

  const activeVoiceSession =
    store.sessions.find((s) => s.id === store.activeVoiceSessionId && s.source === 'voice') || null;
  const activeChatSession =
    store.sessions.find((s) => s.id === store.activeChatSessionId && s.source === 'chat') || null;

  return {
    sessions: store.sessions,
    activeVoiceSessionId: store.activeVoiceSessionId,
    activeChatSessionId: store.activeChatSessionId,
    activeVoiceSession,
    activeChatSession,
    upsertSession,
    setActiveSessionId,
    deleteSession,
    clearSessionsBySource,
  };
}
