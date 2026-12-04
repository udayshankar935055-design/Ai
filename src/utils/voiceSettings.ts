import { useCallback, useEffect, useState } from 'react';

export type VoicePersonality =
  | 'concise_buddy'
  | 'discipline_coach'
  | 'study_strategist'
  | 'habit_architect';

export type AutoListenTrigger = 'manual' | 'after_reply' | 'on_open';

export type VoiceResponseStyle = 'quick' | 'balanced';

export interface VoiceAssistantSettings {
  personality: VoicePersonality;
  speechRate: number;
  speechLang: 'en-IN' | 'hi-IN' | 'en-US';
  autoListenTrigger: AutoListenTrigger;
  autoSpeakReplies: boolean;
  responseStyle: VoiceResponseStyle;
}

export const VOICE_SETTINGS_STORAGE_KEY = 'disciplinex_voice_settings_v1';
const VOICE_SETTINGS_EVENT = 'disciplinex:voice-settings-updated';

export const DEFAULT_VOICE_SETTINGS: VoiceAssistantSettings = {
  personality: 'concise_buddy',
  speechRate: 1.15,
  speechLang: 'en-IN',
  autoListenTrigger: 'manual',
  autoSpeakReplies: true,
  responseStyle: 'quick',
};

export function loadVoiceSettings(): VoiceAssistantSettings {
  if (typeof localStorage === 'undefined') return DEFAULT_VOICE_SETTINGS;
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VoiceAssistantSettings>;
    const personality: VoicePersonality =
      parsed.personality === 'discipline_coach' ||
      parsed.personality === 'study_strategist' ||
      parsed.personality === 'habit_architect' ||
      parsed.personality === 'concise_buddy'
        ? parsed.personality
        : DEFAULT_VOICE_SETTINGS.personality;

    const rawRate = Number(parsed.speechRate);
    const speechRate =
      Number.isFinite(rawRate) && rawRate >= 0.75 && rawRate <= 1.6
        ? Math.round(rawRate * 100) / 100
        : DEFAULT_VOICE_SETTINGS.speechRate;

    const speechLang: 'en-IN' | 'hi-IN' | 'en-US' =
      parsed.speechLang === 'hi-IN' || parsed.speechLang === 'en-US' || parsed.speechLang === 'en-IN'
        ? parsed.speechLang
        : DEFAULT_VOICE_SETTINGS.speechLang;

    let autoListenTrigger: AutoListenTrigger =
      parsed.autoListenTrigger === 'manual' ||
      parsed.autoListenTrigger === 'after_reply' ||
      parsed.autoListenTrigger === 'on_open'
        ? parsed.autoListenTrigger
        : DEFAULT_VOICE_SETTINGS.autoListenTrigger;

    // v3 migration: existing installs start in manual mode to prevent phantom captures.
    // Users may explicitly re-enable hands-free listening in Voice settings.
    const migratedKey = 'disciplinex_voice_v3_manual_default';
    if (localStorage.getItem(migratedKey) !== '1') {
      autoListenTrigger = 'manual';
      try {
        localStorage.setItem(migratedKey, '1');
        localStorage.setItem(
          VOICE_SETTINGS_STORAGE_KEY,
          JSON.stringify({ ...parsed, autoListenTrigger: 'manual' })
        );
      } catch {
        // Ignore storage write failures; the in-memory default remains manual.
      }
    }

    const responseStyle: VoiceResponseStyle =
      parsed.responseStyle === 'balanced' || parsed.responseStyle === 'quick'
        ? parsed.responseStyle
        : DEFAULT_VOICE_SETTINGS.responseStyle;

    return {
      personality,
      speechRate,
      speechLang,
      autoListenTrigger,
      autoSpeakReplies:
        typeof parsed.autoSpeakReplies === 'boolean'
          ? parsed.autoSpeakReplies
          : DEFAULT_VOICE_SETTINGS.autoSpeakReplies,
      responseStyle,
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(next: VoiceAssistantSettings): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    const emit = () => {
      window.dispatchEvent(
        new CustomEvent<VoiceAssistantSettings>(VOICE_SETTINGS_EVENT, { detail: next })
      );
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(emit);
    } else {
      window.setTimeout(emit, 0);
    }
  }
}

export function useVoiceSettings() {
  const [settings, setSettings] = useState<VoiceAssistantSettings>(() => loadVoiceSettings());

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<VoiceAssistantSettings>).detail;
      if (detail) {
        setSettings(detail);
      } else {
        setSettings(loadVoiceSettings());
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === VOICE_SETTINGS_STORAGE_KEY) {
        setSettings(loadVoiceSettings());
      }
    };
    window.addEventListener(VOICE_SETTINGS_EVENT, onUpdate);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VOICE_SETTINGS_EVENT, onUpdate);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<VoiceAssistantSettings>) => {
    const current = loadVoiceSettings();
    const next = { ...current, ...patch };
    saveVoiceSettings(next);
    setSettings(next);
  }, []);

  return { settings, updateSettings };
}
