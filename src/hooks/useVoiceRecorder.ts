import { useCallback, useEffect, useRef, useState } from 'react';
import { getSharedAudioContext } from '../utils/speechUtils';

interface UseVoiceRecorderOptions {
  maxSeconds?: number;
  autoStopOnSilence?: boolean;
  silenceDurationMs?: number;
  noSpeechTimeoutMs?: number;
  continuousHandsFree?: boolean;
  onAudioReady: (audioBase64: string, mimeType: string) => void | Promise<void>;
  onError: (message: string, code?: string) => void;
  onNoSpeech?: () => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

async function acquireAudioStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

export function isVoiceRecorderSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

const ROLLING_SILENT_SLICE_MS = 12000;
const SUSPENDED_CAPTURE_MS = 5500;
const MAX_ACTIVE_SPEECH_MS = 10500;

export function useVoiceRecorder({
  maxSeconds = 35,
  autoStopOnSilence = false,
  silenceDurationMs = 950,
  noSpeechTimeoutMs = 7000,
  continuousHandsFree = false,
  onAudioReady,
  onError,
  onNoSpeech,
}: UseVoiceRecorderOptions) {
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceActive, setVoiceActive] = useState(false);
  const [signalAlive, setSignalAlive] = useState(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const startingRef = useRef(false);
  const skipNextStopProcessingRef = useRef(false);
  const noSpeechTriggeredRef = useRef(false);
  const recycleSilentRef = useRef(false);
  const speechDetectedRef = useRef(false);
  const hadAnyPeakRef = useRef(false);
  const speechFramesRef = useRef(0);
  const segmentStartMsRef = useRef(0);
  const speechStartedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const peakSpeechLevelRef = useRef(0);

  const onAudioReadyRef = useRef(onAudioReady);
  const onErrorRef = useRef(onError);
  const onNoSpeechRef = useRef(onNoSpeech);
  onAudioReadyRef.current = onAudioReady;
  onErrorRef.current = onError;
  onNoSpeechRef.current = onNoSpeech;

  const cleanupTracksAndTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    sourceNodeRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setAudioLevel(0);
    setVoiceActive(false);
  }, []);

  const cancelRecording = useCallback(() => {
    startingRef.current = false;
    skipNextStopProcessingRef.current = true;
    recycleSilentRef.current = false;
    noSpeechTriggeredRef.current = false;
    speechDetectedRef.current = false;
    hadAnyPeakRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors during cancel
      }
    }
    mediaRecorderRef.current = null;
    cleanupTracksAndTimer();
    setRecording(false);
    setRecordingSeconds(0);
    setVoiceActive(false);
  }, [cleanupTracksAndTimer]);

  useEffect(() => {
    return () => {
      startingRef.current = false;
      skipNextStopProcessingRef.current = true;
      recycleSilentRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore unmount stop errors
        }
      }
      mediaRecorderRef.current = null;
      cleanupTracksAndTimer();
    };
  }, [cleanupTracksAndTimer]);

  const startRecording = useCallback(async () => {
    if (startingRef.current) return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') return;

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      onErrorRef.current(
        'Microphone recording requires HTTPS or the installed Android app.',
        'insecure-context'
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onErrorRef.current(
        'Voice audio recording is not supported on this browser or WebView. Type your message below instead.',
        'unsupported'
      );
      return;
    }

    startingRef.current = true;
    skipNextStopProcessingRef.current = false;
    recycleSilentRef.current = false;
    noSpeechTriggeredRef.current = false;
    speechDetectedRef.current = false;
    hadAnyPeakRef.current = false;
    speechFramesRef.current = 0;
    peakSpeechLevelRef.current = 0;
    setVoiceActive(false);

    try {
      if (navigator.permissions?.query) {
        try {
          const permStatus = await navigator.permissions.query({
            name: 'microphone' as PermissionName,
          });
          if (permStatus.state === 'denied') {
            startingRef.current = false;
            onErrorRef.current(
              'Microphone permission is blocked. Enable Microphone in Android App Settings → Permissions (or browser site settings), then tap the mic button again.',
              'not-allowed'
            );
            return;
          }
        } catch {
          // Permissions API query('microphone') is unsupported on some WebViews; continue to getUserMedia
        }
      }

      const stream = await acquireAudioStream();
      try {
        localStorage.setItem('disciplinex_mic_granted_once_v1', '1');
        localStorage.removeItem('disciplinex_mic_denied_once_v1');
      } catch {
        // Ignore storage errors
      }
      if (!startingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;

      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/aac',
      ];
      const preferredMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const spinUpRecorderSegment = () => {
        if (
          !streamRef.current ||
          !streamRef.current.getAudioTracks().some((t) => t.readyState !== 'ended')
        ) {
          return;
        }
        audioChunksRef.current = [];
        segmentStartMsRef.current = Date.now();
        speechStartedAtRef.current = 0;
        lastSpeechAtRef.current = segmentStartMsRef.current;
        speechDetectedRef.current = false;
        hadAnyPeakRef.current = false;
        speechFramesRef.current = 0;
        peakSpeechLevelRef.current = 0;
        setVoiceActive(false);

        let recorder: MediaRecorder;
        try {
          recorder = preferredMime
            ? new MediaRecorder(streamRef.current, { mimeType: preferredMime })
            : new MediaRecorder(streamRef.current);
        } catch {
          recorder = new MediaRecorder(streamRef.current);
        }

        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        recorder.onerror = () => {
          startingRef.current = false;
          recycleSilentRef.current = false;
          cleanupTracksAndTimer();
          setRecording(false);
          onErrorRef.current(
            'Audio recording encountered a device error. Please try again or type below.',
            'recorder-error'
          );
        };

        recorder.onstop = () => {
          if (recycleSilentRef.current && streamRef.current) {
            recycleSilentRef.current = false;
            setRecordingSeconds(0);
            spinUpRecorderSegment();
            return;
          }

          startingRef.current = false;
          const shouldSkip = skipNextStopProcessingRef.current;
          const wasNoSpeech = noSpeechTriggeredRef.current;
          // Snapshot VAD state before cleanup resets the UI. Never upload a silent
          // segment just because MediaRecorder produced a non-empty container.
          const hadSpeechSignal = speechDetectedRef.current || hadAnyPeakRef.current;
          skipNextStopProcessingRef.current = false;
          noSpeechTriggeredRef.current = false;
          cleanupTracksAndTimer();
          setRecording(false);
          if (shouldSkip) {
            if (wasNoSpeech) {
              onNoSpeechRef.current?.();
            }
            return;
          }
          if (!hadSpeechSignal) {
            onNoSpeechRef.current?.();
            return;
          }

          const rawMime = recorder.mimeType || preferredMime || 'audio/webm';
          const mimeType =
            rawMime.split(';')[0].trim().replace(/^video\//i, 'audio/') || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          if (blob.size < 250) {
            onErrorRef.current(
              'No audio was captured. Speak clearly near your mic.',
              'empty-audio'
            );
            return;
          }
          void blobToBase64(blob)
            .then((base64) => {
              if (!base64) {
                onErrorRef.current(
                  'Recorded audio was empty. Please speak clearly and try again.',
                  'empty-audio'
                );
                return;
              }
              return onAudioReadyRef.current(base64, mimeType);
            })
            .catch((err) => {
              onErrorRef.current(
                err instanceof Error ? err.message : 'Unable to process recorded audio.',
                'read-error'
              );
            });
        };

        // Use 250ms timeslice so Android/Tablet WebViews flush chunks reliably before stop()
        recorder.start(250);
      };

      spinUpRecorderSegment();

      // Silent adaptive WebAudio VAD (reuses unlocked singleton AudioContext so Turn 2+ never gets suspended)
      const sharedCtx = getSharedAudioContext();
      if (sharedCtx) {
        try {
          if (sharedCtx.state === 'suspended') {
            void sharedCtx.resume().catch(() => {});
          }
          const source = sharedCtx.createMediaStreamSource(stream);
          sourceNodeRef.current = source;
          const analyser = sharedCtx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.25;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);

          // Continuous adaptive quiet-room noise floor (works well for both phone close & tablet far-field)
          let noiseFloor = 1.4;
          let lastLevelEmitAt = 0;
          let lastResumeAttemptAt = 0;
          let sawNonFlatSample = false;
          let lastSignalState = sharedCtx.state === 'running';
          setSignalAlive(lastSignalState);

          const tickVad = () => {
            if (!streamRef.current) return;
            const activeRec = mediaRecorderRef.current;
            const now = Date.now();

            if (sharedCtx.state === 'suspended' && now - lastResumeAttemptAt >= 900) {
              lastResumeAttemptAt = now;
              void sharedCtx.resume().catch(() => {});
            }

            analyser.getByteTimeDomainData(data);
            let sumSq = 0;
            let maxDev = 0;
            for (let i = 0; i < data.length; i++) {
              const centered = (data[i] - 128) / 128;
              const absDev = Math.abs(centered);
              if (absDev > maxDev) maxDev = absDev;
              sumSq += centered * centered;
            }
            if (maxDev > 0) {
              sawNonFlatSample = true;
            }
            const rms = data.length > 0 ? Math.sqrt(sumSq / data.length) : 0;
            // Blend RMS and peak energy so quiet tablet desk distance is picked up cleanly
            const level = Math.min(100, rms * 520 + maxDev * 90);
            const pct = Math.min(100, Math.round(level));

            const healthyNow =
              sharedCtx.state === 'running' &&
              (sawNonFlatSample || now - segmentStartMsRef.current < 1600);
            if (healthyNow !== lastSignalState) {
              lastSignalState = healthyNow;
              setSignalAlive(healthyNow);
            }

            if (now - lastLevelEmitAt >= 55) {
              lastLevelEmitAt = now;
              setAudioLevel(pct);
            }

            if (autoStopOnSilence && activeRec && activeRec.state === 'recording') {
              const elapsed = now - segmentStartMsRef.current;

              // WebView AudioContext fallback: if AudioContext stays suspended or flat-zero, send a 5.5s clip instead of discarding 30s silently
              if (!healthyNow) {
                if (continuousHandsFree && elapsed >= SUSPENDED_CAPTURE_MS) {
                  try {
                    activeRec.stop();
                  } catch {
                    // Ignore stop error
                  }
                  return;
                }
              } else if (elapsed <= 240) {
                // Calibrate room baseline (keep cap modest at 12 so tablet far-field speech stays above threshold)
                if (level > 0 && level < 25) {
                  noiseFloor = Math.min(12, Math.max(0.8, noiseFloor * 0.75 + level * 0.25));
                }
              } else {
                const onsetThreshold = Math.min(18, Math.max(2.0, noiseFloor * 1.35 + 1.4));
                const activeHoldThreshold = speechDetectedRef.current
                  ? Math.max(
                      onsetThreshold,
                      Math.min(20, peakSpeechLevelRef.current * 0.36)
                    )
                  : onsetThreshold;

                if (level >= activeHoldThreshold) {
                  const increment = level >= onsetThreshold * 1.6 ? 1.5 : 1;
                  speechFramesRef.current += increment;
                  lastSpeechAtRef.current = now;
                  if (level > peakSpeechLevelRef.current) {
                    peakSpeechLevelRef.current = level;
                  }
                  if (level >= onsetThreshold) {
                    hadAnyPeakRef.current = true;
                  }
                  if (!speechDetectedRef.current && speechFramesRef.current >= 2) {
                    speechDetectedRef.current = true;
                    speechStartedAtRef.current = now;
                    setVoiceActive(true);
                  }
                } else {
                  speechFramesRef.current = Math.max(0, speechFramesRef.current - 0.5);
                  peakSpeechLevelRef.current = Math.max(0, peakSpeechLevelRef.current * 0.998);
                  // Slowly adapt baseline and clear stale transient spikes when no sustained speech followed
                  if (!speechDetectedRef.current) {
                    if (speechFramesRef.current === 0 && now - lastSpeechAtRef.current >= 1200) {
                      hadAnyPeakRef.current = false;
                    }
                    if (level < noiseFloor) {
                      noiseFloor = Math.max(0.8, noiseFloor * 0.88 + level * 0.12);
                    } else if (level < onsetThreshold * 0.9) {
                      noiseFloor = Math.min(12, noiseFloor * 0.985 + level * 0.015);
                    }
                  }
                }

                // Stop cleanly when speaker pauses, OR after hard active speech cap (prevents endless loops in noisy rooms)
                if (
                  speechDetectedRef.current &&
                  (now - lastSpeechAtRef.current >= silenceDurationMs ||
                    (speechStartedAtRef.current > 0 &&
                      now - speechStartedAtRef.current >= MAX_ACTIVE_SPEECH_MS))
                ) {
                  try {
                    activeRec.stop();
                  } catch {
                    // Ignore stop error
                  }
                  return;
                }

                if (!speechDetectedRef.current) {
                  const quietSinceLastTrigger = now - lastSpeechAtRef.current;
                  if (
                    continuousHandsFree &&
                    elapsed >= ROLLING_SILENT_SLICE_MS &&
                    speechFramesRef.current < 1 &&
                    quietSinceLastTrigger >= 1500
                  ) {
                    recycleSilentRef.current = true;
                    try {
                      activeRec.stop();
                    } catch {
                      recycleSilentRef.current = false;
                    }
                  } else if (
                    !continuousHandsFree &&
                    noSpeechTimeoutMs > 0 &&
                    elapsed >= noSpeechTimeoutMs
                  ) {
                    skipNextStopProcessingRef.current = true;
                    noSpeechTriggeredRef.current = true;
                    try {
                      activeRec.stop();
                    } catch {
                      // Ignore timeout stop error
                    }
                    return;
                  }
                }
              }
            }

            rafRef.current = window.requestAnimationFrame(tickVad);
          };

          rafRef.current = window.requestAnimationFrame(tickVad);
        } catch {
          setSignalAlive(false);
        }
      } else {
        setSignalAlive(false);
      }

      startingRef.current = false;
      setRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        const rec = mediaRecorderRef.current;
        if (!rec || rec.state !== 'recording') return;
        setRecordingSeconds((s) => {
          if (s >= maxSeconds - 1) {
            if (continuousHandsFree && !speechDetectedRef.current) {
              recycleSilentRef.current = true;
              try {
                rec.stop();
              } catch {
                recycleSilentRef.current = false;
              }
              return 0;
            }
            try {
              rec.stop();
            } catch {
              // Ignore stop error
            }
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      startingRef.current = false;
      recycleSilentRef.current = false;
      cleanupTracksAndTimer();
      setRecording(false);
      const errName = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        try {
          localStorage.setItem('disciplinex_mic_denied_once_v1', '1');
          localStorage.removeItem('disciplinex_mic_granted_once_v1');
        } catch {
          // Ignore storage errors
        }
        onErrorRef.current(
          'Microphone permission denied. Allow Microphone access when prompted or enable Microphone in Android App Settings → Permissions.',
          'not-allowed'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        onErrorRef.current(
          'No microphone device was found. Connect a microphone or type below.',
          'not-found'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        onErrorRef.current(
          'Microphone is busy or unavailable (another app may be using it). Close other audio apps and try again.',
          'busy'
        );
      } else if (errName === 'SecurityError') {
        onErrorRef.current(
          'Microphone access was blocked by WebView or browser security settings.',
          'security'
        );
      } else {
        onErrorRef.current(
          err instanceof Error && err.message
            ? `Could not start voice recording: ${err.message}`
            : 'Could not start voice recording. Enable microphone access or type below.',
          'unknown'
        );
      }
    }
  }, [
    autoStopOnSilence,
    cleanupTracksAndTimer,
    continuousHandsFree,
    maxSeconds,
    noSpeechTimeoutMs,
    silenceDurationMs,
  ]);

  const stopRecording = useCallback(() => {
    recycleSilentRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  return {
    supported: isVoiceRecorderSupported(),
    recording,
    recordingSeconds,
    audioLevel,
    voiceActive,
    signalAlive,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
