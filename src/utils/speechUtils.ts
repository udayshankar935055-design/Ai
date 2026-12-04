import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { loadVoiceSettings } from './voiceSettings';

let cachedVoices: SpeechSynthesisVoice[] = [];
let activeSpeechSessionId = 0;
let pendingStartTimer: number | null = null;
let speechWatchdogTimer: number | null = null;
let sharedAudioContext: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    try {
      sharedAudioContext = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioContext;
}

/**
 * Call synchronously inside user click/tap handlers (Voice AI button, orb, mic button)
 * so Chrome/Android/Tablet WebViews keep AudioContext + SpeechSynthesis unlocked across async turns.
 */
export function unlockVoiceAudio(): void {
  const ctx = getSharedAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.resume?.();
    } catch {
      // Ignore WebView resume errors
    }
  }
}

function clearWatchdogTimer(): void {
  if (speechWatchdogTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(speechWatchdogTimer);
    speechWatchdogTimer = null;
  }
}

function refreshVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) {
      cachedVoices = list;
    }
  } catch {
    // Ignore getVoices failure on restricted WebViews
  }
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoices();
  try {
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
  } catch {
    // Ignore listener failure
  }
}

export function isSpeechSynthesisSupported(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function stripSpeechMarkdown(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[_~|<>]/g, ' ')
    .replace(/\n+/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSpeechLanguage(
  cleanedText: string,
  preferredLang?: 'en-IN' | 'hi-IN' | 'en-US'
): string {
  if (/[\u0900-\u097F]/.test(cleanedText)) {
    return 'hi-IN';
  }
  if (
    /\b(kya|hai|hain|nahi|nhi|mein|aur|aap|kaise|karo|hota|hoti|kyunki|toh|bhi|samjhao|batao|iska|matlab|chahiye|padhai|waqt|samay|accha|theek|sahi|karna)\b/i.test(
      cleanedText
    )
  ) {
    return preferredLang === 'hi-IN' ? 'hi-IN' : 'en-IN';
  }
  return preferredLang || 'en-IN';
}

function selectClearVoice(targetLang: string): SpeechSynthesisVoice | null {
  refreshVoices();
  if (cachedVoices.length === 0) return null;

  const lowerTarget = targetLang.toLowerCase();
  const langPrefix = lowerTarget.split('-')[0];

  const filterClean = (list: SpeechSynthesisVoice[]) =>
    list.filter((v) => !/espeak|eloquence/i.test(v.name));

  const exactMatches = filterClean(
    cachedVoices.filter((v) => v.lang.toLowerCase() === lowerTarget)
  );
  const prefixMatches = filterClean(
    cachedVoices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix))
  );
  const indianFallback =
    langPrefix === 'hi'
      ? filterClean(cachedVoices.filter((v) => v.lang.toLowerCase() === 'en-in'))
      : [];

  const pool =
    exactMatches.length > 0
      ? exactMatches
      : prefixMatches.length > 0
        ? prefixMatches
        : indianFallback;

  if (pool.length === 0) return null;

  // Prefer reliable local voices first so Android tablets do not hang on flaky network TTS voices
  const preferred =
    pool.find((v) => v.localService && /google|samsung|india|hindi|natural/i.test(v.name)) ||
    pool.find((v) => v.localService) ||
    pool.find((v) => /google|natural|neural/i.test(v.name)) ||
    pool[0];
  return preferred || null;
}

function splitSpeechChunks(text: string, maxLen = 210): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.match(/[^.!?।\n]+[.!?।]?/g) || [text];
  const chunks: string[] = [];
  let current = '';

  for (const rawPart of sentences) {
    const part = rawPart.trim();
    if (!part) continue;
    if (!current) {
      current = part;
    } else if (current.length + 1 + part.length <= maxLen) {
      current = `${current} ${part}`;
    } else {
      chunks.push(current);
      current = part;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

export function stopAssistantSpeech(): void {
  activeSpeechSessionId += 1;
  clearWatchdogTimer();
  if (pendingStartTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingStartTimer);
    pendingStartTimer = null;
  }
  if (Capacitor.isNativePlatform()) {
    void TextToSpeech.stop().catch(() => {});
    return;
  }
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore WebView synthesis cancel failures
  }
}

export function speakAssistantText(
  text: string,
  options?: {
    rate?: number;
    lang?: 'en-IN' | 'hi-IN' | 'en-US';
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  const cleaned = stripSpeechMarkdown(text);
  if (!cleaned) return false;

  // Android/iOS use the native operating-system TTS engine. This avoids relying
  // on the WebView's often-missing window.speechSynthesis implementation.
  if (Capacitor.isNativePlatform()) {
    const savedNative = loadVoiceSettings();
    const rateNative =
      typeof options?.rate === 'number' && Number.isFinite(options.rate)
        ? Math.min(1.6, Math.max(0.75, options.rate))
        : savedNative.speechRate;
    const langNative = detectSpeechLanguage(cleaned, options?.lang || savedNative.speechLang);
    const sessionNative = ++activeSpeechSessionId;
    clearWatchdogTimer();
    if (pendingStartTimer !== null) {
      window.clearTimeout(pendingStartTimer);
      pendingStartTimer = null;
    }
    void (async () => {
      try {
        const chunksNative = splitSpeechChunks(cleaned);
        for (const chunk of chunksNative) {
          if (sessionNative !== activeSpeechSessionId) return;
          options?.onStart?.();
          await TextToSpeech.speak({
            text: chunk,
            lang: langNative,
            rate: rateNative,
            pitch: 1.0,
            volume: 1.0,
            queueStrategy: 0,
          });
        }
        if (sessionNative === activeSpeechSessionId) options?.onEnd?.();
      } catch {
        if (sessionNative === activeSpeechSessionId) options?.onError?.();
      }
    })();
    return true;
  }

  const saved = loadVoiceSettings();
  const rate =
    typeof options?.rate === 'number' && Number.isFinite(options.rate)
      ? Math.min(1.6, Math.max(0.75, options.rate))
      : saved.speechRate;
  const targetLang = detectSpeechLanguage(cleaned, options?.lang || saved.speechLang);
  const selectedVoice = selectClearVoice(targetLang);
  const chunks = splitSpeechChunks(cleaned);

  try {
    stopAssistantSpeech();
    const sessionId = activeSpeechSessionId;
    let finished = false;
    let startedAt = 0;
    let utteranceStarted = false;
    let idlePollCount = 0;
    let usedVoiceFallback = false;

    const finishOnce = () => {
      if (finished || sessionId !== activeSpeechSessionId) return;
      finished = true;
      clearWatchdogTimer();
      options?.onEnd?.();
    };

    const failOnce = () => {
      if (finished || sessionId !== activeSpeechSessionId) return;
      finished = true;
      clearWatchdogTimer();
      options?.onError?.();
    };

    const speakChunkIndex = (idx: number, allowCustomVoice = true) => {
      if (finished || sessionId !== activeSpeechSessionId) return;
      if (idx >= chunks.length) {
        finishOnce();
        return;
      }

      try {
        const utterance = new window.SpeechSynthesisUtterance(chunks[idx]);
        utterance.lang =
          allowCustomVoice && selectedVoice ? selectedVoice.lang || targetLang : targetLang;
        if (allowCustomVoice && selectedVoice) {
          try {
            utterance.voice = selectedVoice;
          } catch {
            // Fallback to lang-only if WebView rejects custom voice handle
          }
        }
        utterance.rate = rate;
        utterance.pitch = 1.0;

        utterance.onstart = () => {
          if (sessionId === activeSpeechSessionId && !finished) {
            idlePollCount = 0;
            if (!utteranceStarted) {
              utteranceStarted = true;
              startedAt = Date.now();
              options?.onStart?.();
            }
          }
        };

        utterance.onend = () => {
          if (sessionId !== activeSpeechSessionId || finished) return;
          idlePollCount = 0;
          if (idx + 1 < chunks.length) {
            speakChunkIndex(idx + 1, allowCustomVoice);
          } else {
            finishOnce();
          }
        };

        utterance.onerror = () => {
          if (sessionId !== activeSpeechSessionId || finished) return;
          // If custom voice failed (common with Google network voices on tablet), retry once using OS default engine
          if (allowCustomVoice && selectedVoice && !usedVoiceFallback) {
            usedVoiceFallback = true;
            try {
              window.speechSynthesis.cancel();
            } catch {
              // Ignore cancel failure
            }
            window.setTimeout(() => {
              speakChunkIndex(idx, false);
            }, 50);
            return;
          }
          failOnce();
        };

        try {
          window.speechSynthesis.resume?.();
        } catch {
          // Ignore resume failure
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        failOnce();
      }
    };

    // Short delay after cancel() prevents Chrome/Android WebView from dropping the next utterance
    pendingStartTimer = window.setTimeout(() => {
      pendingStartTimer = null;
      if (sessionId !== activeSpeechSessionId || finished) return;
      try {
        startedAt = Date.now();
        speakChunkIndex(0, true);

        const maxExpectedMs = Math.max(9000, Math.round((cleaned.length * 145) / rate) + 4500);
        speechWatchdogTimer = window.setInterval(() => {
          if (finished || sessionId !== activeSpeechSessionId) {
            clearWatchdogTimer();
            return;
          }
          const elapsed = Date.now() - startedAt;
          if (elapsed > maxExpectedMs) {
            finishOnce();
            return;
          }
          try {
            const isBusy =
              Boolean(window.speechSynthesis.speaking) || Boolean(window.speechSynthesis.pending);
            if (isBusy) {
              idlePollCount = 0;
              return;
            }
            // Wait long enough on slow Android TTS engines, and require 2 consecutive idle checks
            const minQuietDelay = utteranceStarted ? 1500 : 3200;
            if (elapsed > minQuietDelay) {
              idlePollCount += 1;
              if (idlePollCount >= 2) {
                finishOnce();
              }
            }
          } catch {
            // Ignore status query errors
          }
        }, 450);
      } catch {
        failOnce();
      }
    }, 65);

    return true;
  } catch {
    clearWatchdogTimer();
    options?.onError?.();
    return false;
  }
}
