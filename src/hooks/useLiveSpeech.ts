import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isLiveSpeechSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

interface UseLiveSpeechOptions {
  lang?: string;
  onFinalTranscript: (transcript: string) => void | Promise<void>;
  onFallbackNeeded?: (reason: string) => void;
  onError?: (message: string) => void;
}

export function useLiveSpeech({
  lang = 'en-IN',
  onFinalTranscript,
  onFallbackNeeded,
  onError,
}: UseLiveSpeechOptions) {
  const [supported] = useState<boolean>(() => isLiveSpeechSupported());
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const abortedRef = useRef(false);
  const committedTextRef = useRef('');
  const latestInterimRef = useRef('');
  const submittedRef = useRef(false);
  const errorHandledRef = useRef(false);

  const onFinalRef = useRef(onFinalTranscript);
  const onFallbackRef = useRef(onFallbackNeeded);
  const onErrorRef = useRef(onError);
  onFinalRef.current = onFinalTranscript;
  onFallbackRef.current = onFallbackNeeded;
  onErrorRef.current = onError;

  const cleanup = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recognitionRef.current = null;
    }
  }, []);

  const abortListening = useCallback(() => {
    abortedRef.current = true;
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore abort error
      }
    }
    cleanup();
    setListening(false);
    setInterimTranscript('');
    committedTextRef.current = '';
    latestInterimRef.current = '';
  }, [cleanup]);

  useEffect(() => {
    return () => {
      abortListening();
    };
  }, [abortListening]);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop error
      }
    }
  }, []);

  const startListening = useCallback((): boolean => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onFallbackRef.current?.('SpeechRecognition unavailable');
      return false;
    }

    abortListening();
    abortedRef.current = false;
    submittedRef.current = false;
    errorHandledRef.current = false;
    committedTextRef.current = '';
    latestInterimRef.current = '';
    setInterimTranscript('');

    try {
      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = lang;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;

      rec.onstart = () => {
        setListening(true);
      };

      rec.onresult = (event) => {
        let finalSeg = '';
        let interimSeg = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result.isFinal) {
            finalSeg += `${text} `;
          } else {
            interimSeg += `${text} `;
          }
        }
        committedTextRef.current = finalSeg.trim();
        latestInterimRef.current = interimSeg.trim();
        const combined = [committedTextRef.current, latestInterimRef.current]
          .filter(Boolean)
          .join(' ')
          .trim();
        setInterimTranscript(combined);
      };

      rec.onerror = (event) => {
        const code = String(event?.error || '');
        if (abortedRef.current || code === 'aborted') return;

        cleanup();
        setListening(false);
        errorHandledRef.current = true;

        if (code === 'not-allowed') {
          onErrorRef.current?.(
            'Microphone permission denied. Allow Microphone access when prompted or in Settings.'
          );
          return;
        }

        if (
          code === 'service-not-allowed' ||
          code === 'network' ||
          code === 'language-not-supported' ||
          code === 'audio-capture'
        ) {
          onFallbackRef.current?.(code);
          return;
        }

        if (code === 'no-speech') {
          onErrorRef.current?.('No speech heard. Tap the mic and speak clearly.');
          return;
        }

        onFallbackRef.current?.(code || 'unknown');
      };

      rec.onend = () => {
        const wasAborted = abortedRef.current;
        const hadError = errorHandledRef.current;
        const transcript = [committedTextRef.current, latestInterimRef.current]
          .filter(Boolean)
          .join(' ')
          .trim();

        cleanup();
        setListening(false);
        setInterimTranscript('');

        if (wasAborted || hadError || submittedRef.current) return;
        if (transcript) {
          submittedRef.current = true;
          void onFinalRef.current(transcript);
        }
      };

      rec.start();
      setListening(true);
      return true;
    } catch {
      cleanup();
      setListening(false);
      onFallbackRef.current?.('start-failed');
      return false;
    }
  }, [abortListening, cleanup, lang]);

  return {
    supported,
    listening,
    interimTranscript,
    startListening,
    stopListening,
    abortListening,
  };
}
