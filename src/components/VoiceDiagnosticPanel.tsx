import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  CheckCircle2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useLiveSpeech } from '../hooks/useLiveSpeech';
import { apiUrl, isNativeBackendUnconfigured } from '../lib/api';
import {
  isSpeechSynthesisSupported,
  speakAssistantText,
  stopAssistantSpeech,
  unlockVoiceAudio,
} from '../utils/speechUtils';
import { useVoiceSettings, VoicePersonality } from '../utils/voiceSettings';

interface RecordedClip {
  url: string;
  base64: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  peakLevel: number;
}

const PERSONALITY_SAMPLES: Record<
  VoicePersonality,
  { label: string; en: string; hi: string }
> = {
  concise_buddy: {
    label: 'Quick Everyday Buddy',
    en: 'Hey! I am your Quick Everyday Buddy. Ask me anything and I will answer in one clear step.',
    hi: 'नमस्ते! मैं आपका क्विक एवरीडे बडी हूँ। कोई भी सवाल पूछें, मैं तुरंत साफ़ जवाब दूँगा।',
  },
  discipline_coach: {
    label: 'Discipline Teacher',
    en: 'Good focus starts with one honest step today. Let us protect your streak and finish strong.',
    hi: 'अच्छी आदत आज के एक छोटे कदम से शुरू होती है। चलिए फोकस के साथ अपना लक्ष्य पूरा करें।',
  },
  study_strategist: {
    label: 'Study Strategist',
    en: 'Use twenty-five minute active recall blocks followed by a five-minute break for maximum retention.',
    hi: 'बेहतर याद रखने के लिए पच्चीस मिनट ध्यान से पढ़ें और फिर पाँच मिनट का छोटा ब्रेक लें।',
  },
  habit_architect: {
    label: 'Habit Architect',
    en: 'Stack your hardest habit right after a daily anchor routine so consistency becomes automatic.',
    hi: 'अपनी सबसे ज़रूरी आदत को रोज़ के किसी तय समय से जोड़ें ताकि नियमित रहना आसान हो जाए।',
  },
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio clip.'));
    reader.readAsDataURL(blob);
  });
}

export const VoiceDiagnosticPanel: React.FC = () => {
  const { settings, updateSettings } = useVoiceSettings();
  const { supported: liveSpeechSupported } = useLiveSpeech({
    onFinalTranscript: () => {},
  });
  const ttsSupported = isSpeechSynthesisSupported();
  const micApiSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [liveLevel, setLiveLevel] = useState(0);
  const [clip, setClip] = useState<RecordedClip | null>(null);
  const [playingClip, setPlayingClip] = useState(false);

  const [testingAi, setTestingAi] = useState(false);
  const [aiResult, setAiResult] = useState<{
    transcript: string;
    reply: string;
    latencyMs: number;
  } | null>(null);
  const [speakingSample, setSpeakingSample] = useState<'en' | 'hi' | 'ai' | null>(null);
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const peakLevelRef = useRef(0);
  const startTimeRef = useRef(0);
  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const clipUrlRef = useRef<string | null>(null);

  const cleanupRecordingHandles = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLiveLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      cleanupRecordingHandles();
      stopAssistantSpeech();
      if (clipUrlRef.current) {
        URL.revokeObjectURL(clipUrlRef.current);
        clipUrlRef.current = null;
      }
    };
  }, [cleanupRecordingHandles]);

  const startDiagnosticRecording = async () => {
    unlockVoiceAudio();
    setError('');
    setAiResult(null);
    stopAssistantSpeech();
    setSpeakingSample(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setError('Microphone recording requires HTTPS or the installed Android app.');
      return;
    }
    if (!micApiSupported) {
      setError('Microphone recording is not supported in this browser or WebView.');
      return;
    }

    if (clipUrlRef.current) {
      URL.revokeObjectURL(clipUrlRef.current);
      clipUrlRef.current = null;
    }
    setClip(null);
    setPlayingClip(false);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      peakLevelRef.current = 0;

      // Setup live audio level metering
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);

          const tickLevel = () => {
            if (!streamRef.current) return;
            analyser.getByteTimeDomainData(data);
            let maxDev = 0;
            for (let i = 0; i < data.length; i++) {
              const dev = Math.abs(data[i] - 128) / 128;
              if (dev > maxDev) maxDev = dev;
            }
            const pct = Math.min(100, Math.round(maxDev * 180));
            if (pct > peakLevelRef.current) peakLevelRef.current = pct;
            setLiveLevel(pct);
            rafRef.current = window.requestAnimationFrame(tickLevel);
          };
          rafRef.current = window.requestAnimationFrame(tickLevel);
        } catch {
          // AudioContext optional; recording still proceeds
        }
      }

      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const preferredMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onerror = () => {
        cleanupRecordingHandles();
        setRecording(false);
        setError('Microphone recording error occurred. Please check device permissions.');
      };

      recorder.onstop = () => {
        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - startTimeRef.current) / 1000)
        );
        const peak = peakLevelRef.current;
        cleanupRecordingHandles();
        setRecording(false);

        const rawMime = recorder.mimeType || preferredMime || 'audio/webm';
        const mimeType =
          rawMime.split(';')[0].trim().replace(/^video\//i, 'audio/') || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 200) {
          setError('Recorded audio was empty. Speak for at least 1–2 seconds and try again.');
          return;
        }

        const url = URL.createObjectURL(blob);
        clipUrlRef.current = url;
        void blobToBase64(blob)
          .then((base64) => {
            setClip({
              url,
              base64,
              mimeType,
              sizeBytes: blob.size,
              durationSec: elapsedSec,
              peakLevel: peak,
            });
          })
          .catch((err) => {
            setError(err instanceof Error ? err.message : 'Unable to prepare audio clip.');
          });
      };

      startTimeRef.current = Date.now();
      recorder.start(250);
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s >= 14 && recorder.state !== 'inactive') {
            recorder.stop();
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      cleanupRecordingHandles();
      setRecording(false);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          'Microphone permission denied. Allow Microphone access in browser/app settings and retry.'
        );
      } else {
        setError(
          err instanceof Error
            ? `Could not access microphone: ${err.message}`
            : 'Could not access microphone.'
        );
      }
    }
  };

  const stopDiagnosticRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const togglePlayClip = () => {
    const audio = audioElemRef.current;
    if (!audio) return;
    if (playingClip) {
      audio.pause();
      setPlayingClip(false);
    } else {
      void audio
        .play()
        .then(() => setPlayingClip(true))
        .catch(() => setError('Could not play back recorded audio clip on this device.'));
    }
  };

  const handleTestClipWithAi = async () => {
    if (!clip || testingAi) return;
    if (isNativeBackendUnconfigured()) {
      setError('Backend URL is not configured in this build for server voice verification.');
      return;
    }
    stopAssistantSpeech();
    setSpeakingSample(null);
    setError('');
    setTestingAi(true);
    const t0 = performance.now();

    try {
      const res = await fetch(apiUrl('/api/ai/voice-turn'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: clip.base64,
          mimeType: clip.mimeType,
          speed: 'fast',
          role: settings.personality,
          responseStyle: settings.responseStyle,
          preferredLang: settings.speechLang,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        transcript?: string;
        reply?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not process recorded audio clip.');
      }
      const transcript = (data.transcript || '').trim();
      const reply = (data.reply || '').trim();
      const latencyMs = Math.round(performance.now() - t0);
      setAiResult({ transcript, reply, latencyMs });

      if (reply && ttsSupported) {
        speakAssistantText(reply, {
          rate: settings.speechRate,
          lang: settings.speechLang,
          onStart: () => setSpeakingSample('ai'),
          onEnd: () => setSpeakingSample(null),
          onError: () => setSpeakingSample(null),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to test AI response on this clip.');
    } finally {
      setTestingAi(false);
    }
  };

  const playPersonalitySample = (lang: 'en' | 'hi') => {
    if (speakingSample === lang) {
      stopAssistantSpeech();
      setSpeakingSample(null);
      return;
    }
    const sample = PERSONALITY_SAMPLES[settings.personality];
    const text = lang === 'hi' ? sample.hi : sample.en;
    speakAssistantText(text, {
      rate: settings.speechRate,
      lang: lang === 'hi' ? 'hi-IN' : 'en-US',
      onStart: () => setSpeakingSample(lang),
      onEnd: () => setSpeakingSample(null),
      onError: () => setSpeakingSample(null),
    });
  };

  const qualityLabel = !clip
    ? null
    : clip.peakLevel >= 22
      ? { text: 'Clear Mic Signal', cls: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30' }
      : clip.peakLevel >= 6
        ? { text: 'Low Volume — Speak Closer', cls: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30' }
        : { text: 'Very Quiet / Muted Mic', cls: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/30' };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
      <div>
        <h2 className="text-base font-bold font-display text-slate-900 dark:text-white flex items-center gap-2">
          <Activity className="w-4 h-4 text-indigo-500" />
          Microphone &amp; AI Voice Diagnostic
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Record a short clip to hear your mic quality, test AI transcription speed, and verify clear English &amp; Hindi voice output.
        </p>
      </div>

      {/* Hardware Capability Pills */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Microphone</span>
          <span
            className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
              micApiSupported ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {micApiSupported ? 'Ready' : 'Unavailable'}
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Live Speech API</span>
          <span
            className={`text-[11px] font-semibold ${
              liveSpeechSupported
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {liveSpeechSupported ? 'Real-Time' : 'Audio Fallback'}
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Voice Output (TTS)</span>
          <span
            className={`text-[11px] font-semibold ${
              ttsSupported ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}
          >
            {ttsSupported ? `${settings.speechRate.toFixed(2).replace(/0$/, '')}x Active` : 'Unsupported'}
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Section 1: Mic Recording & Playback */}
      <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              1. Record &amp; Play Back Mic Clip
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Speak a 3–10 second test phrase in English or Hindi, then play it back to verify clarity
            </p>
          </div>

          {recording ? (
            <button
              type="button"
              onClick={stopDiagnosticRecording}
              className="min-h-[42px] px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer animate-pulse"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop ({seconds}s / 15s)
            </button>
          ) : (
            <button
              type="button"
              disabled={!micApiSupported || testingAi}
              onClick={() => void startDiagnosticRecording()}
              className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0 disabled:opacity-45 cursor-pointer"
            >
              <Mic className="w-4 h-4" />
              {clip ? 'Record New Clip' : 'Record Test Clip'}
            </button>
          )}
        </div>

        {/* Live Input Meter during recording */}
        {recording && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-indigo-600 dark:text-indigo-400">
                <AudioLines className="w-3.5 h-3.5 animate-pulse" />
                Capturing microphone input...
              </span>
              <span className="font-mono tabular-nums">{liveLevel}% level</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-indigo-500 to-violet-500 transition-all duration-75"
                style={{ width: `${Math.max(4, liveLevel)}%` }}
              />
            </div>
          </div>
        )}

        {/* Playback & AI Clip Verification */}
        {clip && !recording && (
          <div className="rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={togglePlayClip}
                  className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {playingClip ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {playingClip ? 'Pause Playback' : 'Play Recorded Clip'}
                </button>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {clip.durationSec}s · {Math.max(1, Math.round(clip.sizeBytes / 1024))} KB
                </span>
              </div>

              {qualityLabel && (
                <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${qualityLabel.cls}`}>
                  {qualityLabel.text}
                </span>
              )}
            </div>

            <audio
              ref={audioElemRef}
              controls
              src={clip.url}
              onPlay={() => setPlayingClip(true)}
              onPause={() => setPlayingClip(false)}
              onEnded={() => setPlayingClip(false)}
              className="w-full h-10"
            />

            <div className="flex items-center gap-2 flex-wrap pt-1">
              <button
                type="button"
                disabled={testingAi}
                onClick={() => void handleTestClipWithAi()}
                className="min-h-[40px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {testingAi ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Testing Transcription &amp; AI Reply...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Test AI Personality on This Clip
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (clipUrlRef.current) {
                    URL.revokeObjectURL(clipUrlRef.current);
                    clipUrlRef.current = null;
                  }
                  setClip(null);
                  setAiResult(null);
                  setPlayingClip(false);
                }}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>

            {aiResult && (
              <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-600 dark:text-indigo-300 font-semibold">
                  <span>Heard: &ldquo;{aiResult.transcript}&rdquo;</span>
                  <span className="font-mono tabular-nums">{(aiResult.latencyMs / 1000).toFixed(2)}s</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                  {aiResult.reply}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 2: Personality & Bilingual Output Check */}
      <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              2. Verify AI Personality &amp; Voice Clarity (English &amp; Hindi)
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Preview clear speech output in both English and Hindi at your {settings.speechRate.toFixed(2).replace(/0$/, '')}x speed
            </p>
          </div>
          {speakingSample && (
            <button
              type="button"
              onClick={() => {
                stopAssistantSpeech();
                setSpeakingSample(null);
              }}
              className="min-h-[34px] px-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              Stop Voice
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(Object.keys(PERSONALITY_SAMPLES) as VoicePersonality[]).map((key) => {
            const active = settings.personality === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => updateSettings({ personality: key })}
                className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold text-left cursor-pointer transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {PERSONALITY_SAMPLES[key].label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={!ttsSupported}
            onClick={() => playPersonalitySample('en')}
            className="min-h-[40px] px-4 rounded-xl bg-white dark:bg-[#0D1428] border border-indigo-500/35 text-xs font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-2 disabled:opacity-45 cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            {speakingSample === 'en' ? 'Speaking English...' : 'Play English Sample'}
          </button>

          <button
            type="button"
            disabled={!ttsSupported}
            onClick={() => playPersonalitySample('hi')}
            className="min-h-[40px] px-4 rounded-xl bg-white dark:bg-[#0D1428] border border-indigo-500/35 text-xs font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-2 disabled:opacity-45 cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            {speakingSample === 'hi' ? 'हिन्दी बोल रहा है...' : 'Play Hindi Sample (हिन्दी)'}
          </button>
        </div>
      </div>
    </div>
  );
};
