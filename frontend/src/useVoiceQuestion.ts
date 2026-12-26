import { useEffect, useRef, useState } from "react";
import { api } from "./useMatch";

type Recognition = {
  lang: string;
  onresult: ((event: { results: { transcript: string }[][] }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

const speechWindow = window as Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
const SpeechRecognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
const audioFormat = typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function"
  ? formats.find((format) => MediaRecorder.isTypeSupported(format))
  : undefined;

type VoiceSession = {
  cancel: () => void;
  stop?: () => void;
};

export function useVoiceQuestion(
  active: boolean,
  serverRecording: boolean,
  submit: (question: string) => void,
  notify: (message: string) => void,
) {
  const [status, setStatus] = useState<"idle" | "starting" | "recording" | "sending">("idle");
  const [stream, setStream] = useState<MediaStream>();
  const session = useRef<VoiceSession | null>(null);
  const record = serverRecording && audioFormat;
  useEffect(() => {
    if (active) return () => {
      session.current?.cancel();
      session.current = null;
    };
    setStatus("idle");
    setStream(undefined);
  }, [active]);

  function listen() {
    if (session.current) {
      session.current.stop?.();
      return;
    }

    const controller = new AbortController();
    const current: VoiceSession = { cancel: () => controller.abort() };
    session.current = current;
    const finish = (text?: string, error?: string) => {
      if (session.current !== current) return;
      session.current = null;
      current.cancel();
      setStatus("idle");
      setStream(undefined);
      if (text?.trim()) submit(text.trim());
      else if (error) notify(error);
    };
    setStatus("starting");
    if (record) {
      const mimeType = record;
      void (async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const release = () => stream.getTracks().forEach((track) => track.stop());
        if (controller.signal.aborted) return release();
        controller.signal.addEventListener("abort", release, { once: true });
        const recorder = new MediaRecorder(stream, { mimeType });
        const chunks: Blob[] = [];
        let timer: number;
        current.stop = () => {
          if (recorder.state !== "recording") return;
          clearTimeout(timer);
          recorder.stop();
          setStatus("sending");
          setStream(undefined);
        };
        current.cancel = () => {
          controller.abort();
          clearTimeout(timer);
          if (recorder.state === "recording") recorder.stop();
        };
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => finish(undefined, "The recording failed. Try the microphone again.");
        recorder.onstop = async () => {
          clearTimeout(timer);
          release();
          if (controller.signal.aborted) return;
          try {
            if (!chunks.length) throw Error("No audio was captured. Try the microphone again.");
            const audio = new Blob(chunks, { type: mimeType.split(";")[0] });
            const res = await fetch(api + "ask/voice", {
              method: "POST",
              headers: { Authorization: "Bearer " + (sessionStorage.token || ""), "Content-Type": audio.type },
              body: audio,
              signal: controller.signal,
            });
            if (res.status === 401) window.dispatchEvent(new Event("relogin"));
            if (!res.ok) throw Error(await res.text());
            const { transcript } = await res.json();
            finish(transcript);
          } catch (error) {
            finish(undefined, (error as Error).message || "Voice transcription failed. Try again.");
          }
        };
        recorder.start();
        setStream(stream);
        setStatus("recording");
        timer = window.setTimeout(() => current.stop?.(), 12000);
      })().catch((error: Error) => {
        finish(undefined, error.name === "NotAllowedError"
          ? "Allow microphone access to ask by voice."
          : error.name === "NotFoundError"
            ? "No microphone was found."
            : "Could not start the microphone. Check your device settings.");
      });
      return;
    }

    if (!SpeechRecognition) return finish(undefined, "Voice input is unavailable in this browser.");
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-IN";
      current.cancel = () => {
        recognition.onend = recognition.onerror = recognition.onresult = null;
        recognition.abort();
      };
      recognition.onresult = (event) => finish(event.results[0]?.[0]?.transcript);
      recognition.onend = () => finish(undefined, "No speech detected. Try the microphone again.");
      recognition.onerror = (event) => finish(undefined,
        event.error === "not-allowed" ? "Allow microphone access to ask by voice."
          : event.error === "no-speech" ? "No speech detected. Try the microphone again."
          : "Your browser's speech service is unavailable. You can still type your question.",
      );
      recognition.start();
      setStatus("recording");
    } catch {
      finish(undefined, "Could not start your browser's speech service.");
    }
  }

  return { available: Boolean(record || SpeechRecognition), record: Boolean(record), status, stream, listen };
}
