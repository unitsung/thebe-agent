import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../base/toastState.ts";
import { translate } from "../../i18n/index.js";

export type VoiceInputStatus = "idle" | "recording";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function describeSpeechError(code: string): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return translate("麦克风权限被拒绝，请在浏览器中允许访问麦克风");
    case "audio-capture":
      return translate("未检测到可用麦克风设备");
    case "no-speech":
      return translate("未检测到语音内容");
    case "network":
      return translate("语音识别服务暂时不可用");
    default:
      return translate("语音输入失败，请重试");
  }
}

export function useVoiceInput(onText: (transcript: string) => void) {
  const [status, setStatus] = useState<VoiceInputStatus>("idle");
  const [seconds, setSeconds] = useState(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const onTextRef = useRef(onText);
  const finalBufferRef = useRef("");
  const interimBufferRef = useRef("");
  const stoppedManuallyRef = useRef(false);
  onTextRef.current = onText;

  const ctor = getSpeechRecognitionCtor();
  const secure = typeof window === "undefined" || window.isSecureContext;
  const available = Boolean(ctor && secure);
  const unavailableReason = !secure
    ? translate("语音输入需要在 localhost 或 HTTPS 下使用")
    : !ctor
      ? translate("当前浏览器不支持语音输入")
      : undefined;

  const cleanup = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {
        // Ignore already-stopped recognition errors.
      }
    }
  }, []);

  const cancel = useCallback(() => {
    stoppedManuallyRef.current = true;
    finalBufferRef.current = "";
    interimBufferRef.current = "";
    cleanup(true);
    setStatus("idle");
  }, [cleanup]);

  const finish = useCallback(() => {
    stoppedManuallyRef.current = true;
    const rec = recognitionRef.current;
    if (!rec) {
      setStatus("idle");
      return;
    }
    try {
      rec.stop();
    } catch {
      cleanup(true);
      setStatus("idle");
    }
  }, [cleanup]);

  const toggle = useCallback(() => {
    if (!available) {
      if (unavailableReason) showToast(unavailableReason, "error");
      return;
    }
    if (status === "recording") {
      finish();
      return;
    }

    const Recognition = getSpeechRecognitionCtor();
    if (!Recognition) return;

    cleanup(true);
    stoppedManuallyRef.current = false;
    finalBufferRef.current = "";
    interimBufferRef.current = "";

    const rec = new Recognition();
    rec.lang = navigator.language?.startsWith("en") ? "en-US" : "zh-CN";
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const text = res?.[0]?.transcript ?? "";
        if (!text) continue;
        if (res?.isFinal) {
          finalBufferRef.current += text;
        } else {
          interim += text;
        }
      }
      interimBufferRef.current = interim;
    };

    rec.onerror = (event) => {
      const message = describeSpeechError(event.error);
      if (message) showToast(message, "error");
      recognitionRef.current = null;
      setStatus("idle");
    };

    rec.onend = () => {
      const text =
        `${finalBufferRef.current}${interimBufferRef.current}`.trim();
      finalBufferRef.current = "";
      interimBufferRef.current = "";
      recognitionRef.current = null;
      setStatus("idle");
      if (text) {
        onTextRef.current(text);
      } else if (stoppedManuallyRef.current) {
        showToast(translate("未识别到语音内容"));
      }
    };

    recognitionRef.current = rec;
    setStatus("recording");
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setStatus("idle");
      showToast(translate("无法启动语音输入，请重试"), "error");
    }
  }, [available, cleanup, finish, status, unavailableReason]);

  useEffect(() => {
    if (status !== "recording") return undefined;
    const startedAt = Date.now();
    setSeconds(0);
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      if (elapsed >= 120) {
        showToast(translate("已达到单次语音输入上限"));
        finish();
      }
    }, 500);
    return () => clearInterval(timer);
  }, [finish, status]);

  useEffect(() => () => cleanup(true), [cleanup]);

  return { status, seconds, toggle, cancel, available, unavailableReason };
}
