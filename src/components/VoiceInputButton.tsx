"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Mic, Square } from "lucide-react";

interface VoiceInputButtonProps {
  onTranscript: (text: string) => void;
  label?: string;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}

type VoiceStatus = "IDLE" | "RECORDING" | "TRANSCRIBING";

const MAX_RECORDING_SECONDS = 20;
const MIN_RECORDING_MS = 600;
const MIN_AUDIO_BYTES = 250;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT_MS = 25_000;

const CANDIDATE_AUDIO_MIMES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
] as const;

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  return CANDIDATE_AUDIO_MIMES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Could not read recorded audio."));
        return;
      }
      const commaIdx = reader.result.indexOf(",");
      const base64 = commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result;
      if (!base64) {
        reject(new Error("Recorded audio was empty."));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Failed to encode recorded audio."));
    reader.readAsDataURL(blob);
  });
}

function mapMicErrorMessage(err: unknown): string {
  const name =
    typeof err === "object" && err !== null && "name" in err
      ? String((err as { name?: unknown }).name ?? "")
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone blocked in browser settings. Allow microphone access and retry.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone found. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Microphone is in use by another app. Close other audio apps and retry.";
  }
  if (name === "NotSupportedError") {
    return "Audio recording is not supported on this device or browser.";
  }
  return err instanceof Error && err.message
    ? err.message
    : "Could not record audio in this browser.";
}

/**
 * Cross-browser Gemini voice dictation button powered strictly by `getUserMedia` + `MediaRecorder`
 * and `POST /api/transcribe` (works across Brave, Chrome, Edge, Firefox, and Safari).
 */
export function VoiceInputButton({
  onTranscript,
  label = "Voice dictation",
  compact = false,
  disabled = false,
  className = "",
}: VoiceInputButtonProps) {
  const [status, setStatus] = useState<VoiceStatus>("IDLE");
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef<boolean>(true);
  const cancelledRef = useRef<boolean>(false);
  const hadErrorRef = useRef<boolean>(false);
  const startTimeRef = useRef<number>(0);

  const cleanupTimersAndTracks = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore shutdown race
        }
      }
      cleanupTimersAndTracks();
    };
  }, [cleanupTimersAndTracks]);

  const stopRecording = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        cleanupTimersAndTracks();
        if (mountedRef.current) {
          setStatus("IDLE");
        }
      }
    } else {
      cleanupTimersAndTracks();
      if (mountedRef.current) {
        setStatus("IDLE");
      }
    }
  }, [cleanupTimersAndTracks]);

  async function startRecording() {
    setErrorMsg("");

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function" ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMsg("Audio recording is not supported in this browser environment.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;
      hadErrorRef.current = false;

      const selectedMime = pickSupportedMimeType();
      const recorder = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        hadErrorRef.current = true;
        cleanupTimersAndTracks();
        if (mountedRef.current) {
          setStatus("IDLE");
          setErrorMsg("Microphone recording interrupted. Please try again.");
        }
      };

      recorder.onstop = async () => {
        const elapsedMs = Date.now() - startTimeRef.current;
        const effectiveMime = recorder.mimeType || selectedMime || "audio/webm";
        cleanupTimersAndTracks();

        if (!mountedRef.current || cancelledRef.current || hadErrorRef.current) {
          return;
        }

        const blob = new Blob(chunksRef.current, { type: effectiveMime });
        chunksRef.current = [];

        if (blob.size < MIN_AUDIO_BYTES || elapsedMs < MIN_RECORDING_MS) {
          setStatus("IDLE");
          setElapsedSeconds(0);
          setErrorMsg("Recording was too short or empty. Speak for at least 1 second.");
          return;
        }

        if (blob.size > MAX_AUDIO_BYTES) {
          setStatus("IDLE");
          setElapsedSeconds(0);
          setErrorMsg("Recording exceeded 3 MB limit. Keep clips under 20 seconds.");
          return;
        }

        setStatus("TRANSCRIBING");
        const abortController = new AbortController();
        const timeoutId = setTimeout(() => abortController.abort(), TRANSCRIBE_TIMEOUT_MS);

        try {
          const base64Audio = await blobToBase64(blob);
          const res = await fetch("/api/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: abortController.signal,
            body: JSON.stringify({
              audio_base64: base64Audio,
              mime_type: effectiveMime,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || "Could not transcribe voice input.");
          }
          const transcript = typeof data.transcript === "string" ? data.transcript.trim() : "";
          if (!transcript) {
            throw new Error("No clear speech detected in the recording.");
          }
          if (mountedRef.current) {
            onTranscript(transcript);
          }
        } catch (err) {
          if (mountedRef.current) {
            if (err instanceof Error && err.name === "AbortError") {
              setErrorMsg("Voice transcription timed out. Please try again or type manually.");
            } else {
              setErrorMsg(
                err instanceof Error ? err.message : "Voice transcription failed. Try again.",
              );
            }
          }
        } finally {
          clearTimeout(timeoutId);
          if (mountedRef.current) {
            setStatus("IDLE");
            setElapsedSeconds(0);
          }
        }
      };

      setElapsedSeconds(0);
      setStatus("RECORDING");
      startTimeRef.current = Date.now();
      recorder.start();

      intervalRef.current = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);

      autoStopRef.current = setTimeout(() => {
        stopRecording();
      }, MAX_RECORDING_SECONDS * 1000);
    } catch (err) {
      cleanupTimersAndTracks();
      if (mountedRef.current) {
        setStatus("IDLE");
        setErrorMsg(mapMicErrorMessage(err));
      }
    }
  }

  function handleClick() {
    if (status === "RECORDING") {
      stopRecording();
    } else if (status === "IDLE") {
      void startRecording();
    }
  }

  const isRecording = status === "RECORDING";
  const isTranscribing = status === "TRANSCRIBING";

  return (
    <div className={`relative inline-flex flex-col items-end gap-1 shrink-0 ${className}`}>
      <button
        type="button"
        disabled={disabled || isTranscribing}
        onClick={handleClick}
        aria-label={isRecording ? `Stop ${label}` : isTranscribing ? "Transcribing audio" : label}
        aria-pressed={isRecording}
        aria-busy={isTranscribing}
        title={
          isRecording
            ? "Click to stop recording"
            : isTranscribing
              ? "Transcribing with Gemini..."
              : "Click to speak"
        }
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:opacity-60 whitespace-nowrap ${
          compact ? "px-2.5 py-1.5 text-xs min-h-[34px]" : "px-3.5 py-2 text-xs min-h-[38px]"
        } ${
          isRecording
            ? "bg-rose-500/20 hover:bg-rose-500/30 border-rose-400/50 text-rose-100"
            : isTranscribing
              ? "bg-indigo-500/20 border-indigo-400/40 text-indigo-200"
              : "bg-white/5 hover:bg-white/10 border-white/10 text-indigo-300 hover:text-indigo-200"
        }`}
      >
        {isRecording ? (
          <>
            <span className="h-2 w-2 rounded-full bg-rose-400 animate-pulse" aria-hidden="true" />
            <span className="font-mono tabular-nums">{formatTimer(elapsedSeconds)}</span>
            <Square className="w-3 h-3 fill-current" aria-hidden="true" />
            {!compact ? <span>Stop</span> : null}
          </>
        ) : isTranscribing ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Transcribing...</span>
          </>
        ) : (
          <>
            <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{compact ? "Speak" : "Click to speak"}</span>
          </>
        )}
      </button>

      {errorMsg ? (
        <p
          role="alert"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-200 bg-rose-950/95 border border-rose-500/40 rounded-md px-2.5 py-1 max-w-[260px] shadow-lg text-left"
        >
          <AlertCircle className="w-3 h-3 shrink-0 text-rose-400" aria-hidden="true" />
          <span>{errorMsg}</span>
        </p>
      ) : null}
    </div>
  );
}
