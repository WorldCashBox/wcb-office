"use client";

import { useEffect, useRef, useState, type TextareaHTMLAttributes } from "react";
import { api } from "@/lib/api";

// Server endpoint that accepts a multipart `audio` file and returns { text }.
// Backed by the server-side Whisper service.
const TRANSCRIBE_URL = "/api/v1/speech/transcribe";

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
};

export function VoiceTextarea({ value, onChange, ...textareaProps }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    setSupported(
      typeof navigator !== "undefined" &&
        !!navigator.mediaDevices?.getUserMedia &&
        typeof MediaRecorder !== "undefined",
    );
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function insertText(text: string) {
    const el = ref.current;
    const current = valueRef.current;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const sep = before && !/\s$/.test(before) ? " " : "";
    const inserted = sep + text;
    onChange(before + inserted + after);
    requestAnimationFrame(() => {
      if (!ref.current) return;
      const pos = before.length + inserted.length;
      ref.current.focus();
      ref.current.setSelectionRange(pos, pos);
    });
  }

  async function transcribe(blob: Blob) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("audio", blob, "voice.webm");
      const res = await api<{ text: string }>(TRANSCRIBE_URL, { method: "POST", body: form });
      const text = res.text?.trim();
      if (text) insertText(text);
    } catch {
      setError("Не удалось распознать голос");
    } finally {
      setBusy(false);
    }
  }

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size > 0) void transcribe(blob);
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setError("Нет доступа к микрофону");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
  }

  return (
    <div className="voice-textarea">
      <textarea
        ref={ref}
        {...textareaProps}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {supported ? (
        <button
          type="button"
          className={`voice-textarea__mic${recording ? " is-recording" : ""}`}
          onClick={() => (recording ? stopRecording() : void startRecording())}
          disabled={busy}
          aria-label={recording ? "Остановить запись" : "Голосовой ввод"}
          title={recording ? "Остановить запись" : "Голосовой ввод"}
        >
          {busy ? "…" : recording ? "■" : "🎤"}
        </button>
      ) : null}
      {error ? <div className="voice-textarea__error">{error}</div> : null}
    </div>
  );
}
