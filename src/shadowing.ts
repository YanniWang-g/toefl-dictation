/**
 * 跟读：录音、语音识别、发音评分。
 *
 * 刻意**不做**声学波形比对。参考音频是 edge-tts 合成的成年女声，与使用者
 * 不是同一个人，MFCC/DTW 之类的相似度主要反映音色、基频与语速差异，而不是
 * 发音正确与否——那种分数看起来专业，实则无效。
 *
 * 这里改用语音识别：把念的内容转成文字再与目标比对，分数含义是「识别器能否
 * 把你念的听成目标词句」，即发音清晰度的代理指标，可复用已有的词级对齐。
 */
import { alignTokens, tokenize, type DiffToken } from "./grading";

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechend: (() => void) | null;
};

type SpeechRecognitionEventLike = {
  results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }>>;
};

type RecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function canRecognize(): boolean {
  return recognitionCtor() !== null;
}

export function canRecord(): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

export function isShadowingSupported(): boolean {
  return canRecord();
}

/** 录音结果。音频只留在内存里供当场 A/B 对照，不落盘。 */
export type Recording = {
  url: string;
  seconds: number;
  bytes: number;
};

export type PaceHint = "fast" | "ok" | "slow" | null;

export type ShadowOutcome =
  | {
      status: "ok";
      transcript: string;
      score: number;
      diff: DiffToken[];
      recording: Recording | null;
      seconds: number;
      /** 语速提示，只作展示，不计入分数 */
      pace?: PaceHint;
    }
  | { status: "no-speech"; recording: Recording | null }
  | { status: "denied"; reason: string }
  | { status: "unsupported" }
  | { status: "error"; reason: string };

/** 单词跟读用字符级相似度，句子跟读用词级对齐。 */
export function scoreWord(transcript: string, target: string): number {
  // 走 tokenize 而不是 normalizeWord：前者会剥掉首尾的 . ' % $，
  // 否则识别结果里的句末句点会平白扣掉一截分数。
  const a = tokenize(transcript).join("");
  const b = tokenize(target).join("");
  if (!b) return 0;
  if (!a) return 0;
  const distance = editDistance(a, b);
  return Math.max(0, Math.round((1 - distance / Math.max(a.length, b.length)) * 100));
}

export function scoreSentence(
  transcript: string,
  target: string,
): { score: number; diff: DiffToken[] } {
  const targetTokens = tokenize(target);
  if (targetTokens.length === 0) return { score: 0, diff: [] };
  const diff = alignTokens(tokenize(transcript), targetTokens);
  const hit = diff.filter((entry) => entry.state === "ok").length;
  return { score: Math.round((hit / targetTokens.length) * 100), diff };
}

function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  let previous = Array.from({ length: cols }, (_, j) => j);
  for (let i = 1; i < rows; i += 1) {
    const current = [i, ...new Array<number>(cols - 1).fill(0)];
    for (let j = 1; j < cols; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[cols - 1];
}

/**
 * 语速提示。只作为提示呈现，**不计入分数**——用一个粗糙指标去污染主分数
 * 得不偿失。
 */
export function paceHint(spoken: number, reference: number): PaceHint {
  if (!spoken || !reference) return null;
  const ratio = spoken / reference;
  if (ratio < 0.7) return "fast";
  if (ratio > 1.6) return "slow";
  return "ok";
}

export type ShadowSession = {
  stop: () => void;
  result: Promise<ShadowOutcome>;
};

/**
 * 同时开录音与识别。
 *
 * 两者各自打开麦克风：SpeechRecognition 不接受外部 MediaStream，所以无法共用
 * 一路音频。桌面 Chrome 允许这样并存，但这是本功能最大的不确定点，
 * public/mic-check.html 就是用来在真实设备上确认它的。
 */
export function startShadowing(options: {
  target: string;
  kind: "word" | "sentence";
  timeoutMs?: number;
}): ShadowSession {
  const timeoutMs = options.timeoutMs ?? 8000;
  let stopFns: Array<() => void> = [];
  let settled = false;

  const result = new Promise<ShadowOutcome>((resolve) => {
    const finish = (outcome: ShadowOutcome) => {
      if (settled) return;
      settled = true;
      stopFns.forEach((fn) => {
        try {
          fn();
        } catch {
          // 收尾失败不影响给出结果
        }
      });
      stopFns = [];
      resolve(outcome);
    };

    if (!canRecord()) {
      finish({ status: "unsupported" });
      return;
    }

    let recording: Recording | null = null;
    let transcript: string | null = null;
    let recognitionDone = !canRecognize();
    let recordingDone = false;
    const startedAt = Date.now();

    const tryComplete = () => {
      if (!recognitionDone || !recordingDone) return;
      const seconds = (Date.now() - startedAt) / 1000;
      if (transcript === null || !transcript.trim()) {
        finish({ status: "no-speech", recording });
        return;
      }
      const scored =
        options.kind === "word"
          ? { score: scoreWord(transcript, options.target), diff: [] as DiffToken[] }
          : scoreSentence(transcript, options.target);
      finish({
        status: "ok",
        transcript,
        score: scored.score,
        diff: scored.diff,
        recording,
        seconds,
      });
    };

    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        const chunks: Blob[] = [];
        const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : undefined;
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onstop = () => {
          stream.getTracks().forEach((track) => track.stop());
          const blob = new Blob(chunks, { type: chunks[0]?.type ?? "audio/webm" });
          if (blob.size > 0) {
            recording = {
              url: URL.createObjectURL(blob),
              seconds: (Date.now() - startedAt) / 1000,
              bytes: blob.size,
            };
          }
          recordingDone = true;
          tryComplete();
        };
        recorder.start();
        stopFns.push(() => {
          if (recorder.state !== "inactive") recorder.stop();
        });

        const hardStop = window.setTimeout(() => {
          if (recorder.state !== "inactive") recorder.stop();
        }, timeoutMs);
        stopFns.push(() => window.clearTimeout(hardStop));
      })
      .catch((error: DOMException) => {
        finish({ status: "denied", reason: error?.name ?? String(error) });
      });

    const Ctor = recognitionCtor();
    if (Ctor) {
      const recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.continuous = false;
      recognition.interimResults = false;
      // 次优候选常比首选更贴近实际发音，逐个评分取最高
      recognition.maxAlternatives = 3;
      recognition.onresult = (event) => {
        const alternatives = Array.from(
          { length: event.results[0]?.length ?? 0 },
          (_, i) => event.results[0][i]?.transcript ?? "",
        ).filter(Boolean);
        transcript = bestAlternative(alternatives, options.target, options.kind);
      };
      recognition.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          finish({ status: "denied", reason: event.error });
          return;
        }
        recognitionDone = true;
        tryComplete();
      };
      recognition.onend = () => {
        recognitionDone = true;
        tryComplete();
      };
      try {
        recognition.start();
        stopFns.push(() => recognition.abort());
      } catch {
        recognitionDone = true;
      }
    }
  });

  return {
    stop: () => {
      stopFns.forEach((fn) => {
        try {
          fn();
        } catch {
          // 同上
        }
      });
      stopFns = [];
    },
    result,
  };
}

export function bestAlternative(
  alternatives: string[],
  target: string,
  kind: "word" | "sentence",
): string {
  let best = alternatives[0] ?? "";
  let bestScore = -1;
  for (const candidate of alternatives) {
    const score =
      kind === "word"
        ? scoreWord(candidate, target)
        : scoreSentence(candidate, target).score;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}
