"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Voice ordering with the browser's built-in speech APIs (free, no server):
// speech recognition for the mic, speech synthesis to read Genie's replies.
// Recognition works in Chrome and Edge; elsewhere the mic button is hidden.

export type VoiceLang = "en-IN" | "hi-IN";

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionClass(): (new () => Recognition) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** Text as it should be spoken: no markdown, "₹272" read as "272 rupees". */
export function speakable(text: string): string {
  return text
    .replace(/₹\s?([\d,]+)/g, "$1 rupees")
    .replace(/[*_#`>|]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function useVoice(onHeard: (text: string) => void) {
  const [canListen, setCanListen] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;

  // Detected after mount so server and client render the same markup.
  useEffect(() => {
    setCanListen(!!recognitionClass());
    setCanSpeak(typeof window !== "undefined" && "speechSynthesis" in window);
  }, []);

  const stop = useCallback(() => recognition.current?.stop(), []);

  const listen = useCallback((lang: VoiceLang) => {
    const Rec = recognitionClass();
    if (!Rec) return;
    window.speechSynthesis?.cancel(); // don't listen to Genie talking
    const r = new Rec();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      const results = Array.from(e.results);
      const text = results.map((res) => res[0].transcript).join(" ").trim();
      if (results.at(-1)?.isFinal) {
        setInterim("");
        if (text) heard.current(text);
      } else setInterim(text);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setError("Microphone access was blocked. Allow it in the browser to talk to Genie.");
      else if (e.error !== "no-speech" && e.error !== "aborted") setError("Couldn't hear that. Please try again.");
    };
    r.onend = () => {
      setListening(false);
      setInterim("");
    };
    recognition.current = r;
    setError(null);
    setListening(true);
    r.start();
  }, []);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return;
    const say = speakable(text);
    if (!say) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(say);
    u.lang = /[ऀ-ॿ]/.test(say) ? "hi-IN" : "en-IN"; // Devanagari -> Hindi voice
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-") === u.lang);
    if (voice) u.voice = voice;
    window.speechSynthesis.speak(u);
  }, []);

  const silence = useCallback(() => window.speechSynthesis?.cancel(), []);

  return { canListen, canSpeak, listening, interim, error, listen, stop, speak, silence };
}
