import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import WordPicker from "./WordPicker";
import StudyLog from "./StudyLog";
import { recordDaily, type DailyEvent } from "./daily";
import { gradeSentence, isWordCorrect, type SentenceGrade } from "./grading";
import {
  canRecognize,
  isShadowingSupported,
  paceHint,
  startShadowing,
  type Recording,
  type ShadowOutcome,
  type ShadowSession,
} from "./shadowing";
import { VOCABULARY_URL, audioPath } from "./lib/assets";
import {
  accuracyOf,
  errorRateOf,
  formatPercent,
  overallProgress,
  recordAttempt,
  topicProgress,
} from "./stats";
import {
  DEFAULT_STATE,
  buildExport,
  clearDaily,
  clearStats,
  mergeStats,
  parseImport,
  readDaily,
  readPersistedState,
  readStats,
  writeDaily,
  writePersistedState,
  writeStats,
} from "./storage";
import { TOPICS, TOTAL_WORDS, topicOfId } from "./topics";
import type {
  Activity,
  ClipKind,
  DailyRecord,
  Order,
  Phase,
  RangeFilter,
  SentenceMode,
  StatsMap,
  WordEntry,
} from "./types";

const emptyWord: WordEntry = {
  id: 1,
  topic: "",
  word: "",
  spoken: "",
  ipa: "",
  sourceIpa: "",
  meaning: "",
  definition: "",
  example: "",
};

const phaseLabels: Record<Phase, string> = {
  ready: "准备好后，点击开始听写",
  word: "正在播放单词",
  write: "请写下你听到的单词",
  example: "正在播放托福例句",
  sentenceWrite: "请写下你听到的整句",
  sentencePause: "回想例句中的语境",
  studyWord: "正在朗读单词",
  studyExample: "正在朗读例句",
  studyPause: "看完后继续",
  shadowWord: "该你念这个单词了",
  shadowSentence: "该你念这个句子了",
  complete: "本轮已完成",
  error: "暂时无法开始，请检查筛选条件或重试音频",
};

function scoreTone(score: number): string {
  return score >= 85 ? "strong" : score >= 60 ? "fair" : "weak";
}

/** 每次访问一个词时的作答记录，保证一次访问只计一次数。 */
type AttemptSlot = { id: number; word: boolean; sentence: boolean };

export default function App() {
  const [vocabulary, setVocabulary] = useState<WordEntry[]>([]);
  const [stats, setStats] = useState<StatsMap>({});
  const [currentId, setCurrentId] = useState(DEFAULT_STATE.currentId);
  const [startInput, setStartInput] = useState(String(DEFAULT_STATE.currentId));
  const [withExample, setWithExample] = useState(DEFAULT_STATE.withExample);
  const [repeatCount, setRepeatCount] = useState(DEFAULT_STATE.repeatCount);
  const [pauseSeconds, setPauseSeconds] = useState(DEFAULT_STATE.pauseSeconds);
  const [playbackRate, setPlaybackRate] = useState(DEFAULT_STATE.playbackRate);
  const [continuous, setContinuous] = useState(DEFAULT_STATE.continuous);
  const [order, setOrder] = useState<Order>(DEFAULT_STATE.order);
  const [range, setRange] = useState<RangeFilter>(DEFAULT_STATE.range);
  const [sentenceMode, setSentenceMode] = useState<SentenceMode>(
    DEFAULT_STATE.sentenceMode,
  );
  const [sentencePass, setSentencePass] = useState(DEFAULT_STATE.sentencePass);
  const [waitForAnswer, setWaitForAnswer] = useState(DEFAULT_STATE.waitForAnswer);
  const [activity, setActivity] = useState<Activity>(DEFAULT_STATE.activity);
  const [studyAutoAdvance, setStudyAutoAdvance] = useState(
    DEFAULT_STATE.studyAutoAdvance,
  );
  const [studyPauseSeconds, setStudyPauseSeconds] = useState(
    DEFAULT_STATE.studyPauseSeconds,
  );
  const [shadowing, setShadowing] = useState(DEFAULT_STATE.shadowing);
  const [daily, setDaily] = useState<DailyRecord[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [shadowOutcome, setShadowOutcome] = useState<ShadowOutcome | null>(null);
  const [shadowRecording, setShadowRecording] = useState<Recording | null>(null);
  const [shadowBusy, setShadowBusy] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [phase, setPhase] = useState<Phase>("ready");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [answer, setAnswer] = useState("");
  const [sentenceAnswer, setSentenceAnswer] = useState("");
  const [sentenceGrade, setSentenceGrade] = useState<SentenceGrade | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [feedback, setFeedback] = useState<"correct" | "incorrect" | null>(null);
  const [weakIds, setWeakIds] = useState<number[]>([]);
  const [visitedIds, setVisitedIds] = useState<number[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [dataError, setDataError] = useState(false);
  const [ioMessage, setIoMessage] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioFinishRef = useRef<(() => void) | null>(null);
  const waitRef = useRef<{ timer: number; finish: () => void } | null>(null);
  const answerResolveRef = useRef<(() => void) | null>(null);
  const runTokenRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sentenceInputRef = useRef<HTMLTextAreaElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  // 「再听一次」用：记住最后播过哪一段，以及停顿期间独立播放的那个元素
  const lastClipRef = useRef<ClipKind | null>(null);
  const replayRef = useRef<HTMLAudioElement | null>(null);
  const activityRef = useRef<Activity>(activity);
  const advanceResolveRef = useRef<(() => void) | null>(null);
  // 学习模式点「下一个」时，若音频还在播，用它通知循环放弃本词剩余部分
  const skipRef = useRef(false);
  const isPlayingRef = useRef(false);
  const shadowingRef = useRef(shadowing);
  const vocabularyRef = useRef<WordEntry[]>([]);
  const shadowSessionRef = useRef<ShadowSession | null>(null);
  const shadowAudioRef = useRef<HTMLAudioElement | null>(null);
  // 录音只活在内存里，换词就释放，避免 blob URL 越积越多
  const recordingUrlRef = useRef<string | null>(null);

  // 会话循环里必须按显式 id 归属作答，绝不能读 activeWord：循环会先
  // setCurrentId(下一个)，晚一步提交的答案会被判给下一个词并计到它头上。
  const currentIdRef = useRef(currentId);
  const attemptRef = useRef<AttemptSlot | null>(null);
  const practiceIdsRef = useRef<number[]>([]);

  const activeWord = useMemo(
    () => vocabulary.find((entry) => entry.id === currentId) ?? vocabulary[0] ?? emptyWord,
    [vocabulary, currentId],
  );
  const isWeak = weakIds.includes(activeWord.id);
  const activeStat = stats[String(activeWord.id)];

  const weakSet = useMemo(() => new Set(weakIds), [weakIds]);

  /** 练习范围的唯一真源：先按话题筛，再按统计筛，最后排序。 */
  const practiceIds = useMemo(() => {
    let ids = vocabulary.map((entry) => entry.id);

    if (range.topic !== "all") {
      const topic = TOPICS.find((item) => item.key === range.topic);
      if (topic) ids = ids.filter((id) => id >= topic.startId && id <= topic.endId);
    }

    if (range.stat === "unpracticed") {
      ids = ids.filter((id) => !stats[String(id)]);
    } else if (range.stat === "wrong") {
      ids = ids.filter((id) => (stats[String(id)]?.w.i ?? 0) > 0);
    } else if (range.stat === "starred") {
      ids = ids.filter((id) => weakSet.has(id));
    }

    if (order === "sequential") {
      if (range.sort === "errorRate") {
        ids = [...ids].sort(
          (a, b) => errorRateOf(stats[String(b)]) - errorRateOf(stats[String(a)]) || a - b,
        );
      } else if (range.sort === "leastRecent") {
        ids = [...ids].sort(
          (a, b) => (stats[String(a)]?.t ?? 0) - (stats[String(b)]?.t ?? 0) || a - b,
        );
      }
    }

    return ids;
  }, [vocabulary, range, stats, weakSet, order]);

  const topicRows = useMemo(() => topicProgress(stats, TOTAL_WORDS), [stats]);
  const overall = useMemo(() => overallProgress(stats, TOTAL_WORDS), [stats]);
  const wrongCount = useMemo(
    () => Object.values(stats).filter((stat) => stat.w.i > 0).length,
    [stats],
  );

  useEffect(() => {
    currentIdRef.current = currentId;
  }, [currentId]);

  useEffect(() => {
    activityRef.current = activity;
  }, [activity]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    shadowingRef.current = shadowing;
  }, [shadowing]);

  useEffect(() => {
    vocabularyRef.current = vocabulary;
  }, [vocabulary]);

  // 会话循环从 ref 读队列，这样 runSession 的依赖里就不必带上 stats，
  // 否则每答一题它的函数标识都会变，键盘监听 effect 会跟着反复重订阅。
  useEffect(() => {
    practiceIdsRef.current = practiceIds;
  }, [practiceIds]);

  /** 记一笔每日学习记录。所有计数都从这一个入口走，避免各处口径不一。 */
  const logDaily = useCallback((event: DailyEvent) => {
    setDaily((previous) => recordDaily(previous, event));
  }, []);

  const releaseRecording = useCallback(() => {
    if (recordingUrlRef.current) {
      URL.revokeObjectURL(recordingUrlRef.current);
      recordingUrlRef.current = null;
    }
    shadowAudioRef.current?.pause();
    shadowAudioRef.current = null;
    setShadowRecording(null);
    setShadowOutcome(null);
  }, []);

  const stopPlayback = useCallback(() => {
    runTokenRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;
    audioFinishRef.current?.();
    audioFinishRef.current = null;
    if (waitRef.current) {
      window.clearTimeout(waitRef.current.timer);
      waitRef.current.finish();
      waitRef.current = null;
    }
    answerResolveRef.current?.();
    answerResolveRef.current = null;
    advanceResolveRef.current?.();
    advanceResolveRef.current = null;
    replayRef.current?.pause();
    replayRef.current = null;
    lastClipRef.current = null;
    skipRef.current = false;
    shadowSessionRef.current?.stop();
    shadowSessionRef.current = null;
    setShadowBusy(false);
    setIsPlaying(false);
    setCountdown(null);
    setPhase("ready");
  }, []);

  useEffect(() => {
    fetch(VOCABULARY_URL)
      .then((response) => {
        if (!response.ok) throw new Error("Vocabulary request failed");
        return response.json() as Promise<WordEntry[]>;
      })
      .then(setVocabulary)
      .catch(() => {
        setDataError(true);
        setPhase("error");
      });

    const restored = readPersistedState();
    const restoredStats = readStats();
    window.queueMicrotask(() => {
      setCurrentId(restored.currentId);
      setStartInput(String(restored.currentId));
      setWeakIds(restored.weakIds);
      setVisitedIds(restored.visitedIds);
      setWithExample(restored.withExample);
      setRepeatCount(restored.repeatCount);
      setPauseSeconds(restored.pauseSeconds);
      setPlaybackRate(restored.playbackRate);
      setContinuous(restored.continuous);
      setOrder(restored.order);
      setRange(restored.range);
      setSentenceMode(restored.sentenceMode);
      setSentencePass(restored.sentencePass);
      setWaitForAnswer(restored.waitForAnswer);
      setActivity(restored.activity);
      activityRef.current = restored.activity;
      setStudyAutoAdvance(restored.studyAutoAdvance);
      setStudyPauseSeconds(restored.studyPauseSeconds);
      setShadowing(restored.shadowing);
      shadowingRef.current = restored.shadowing;
      setStats(restoredStats);
      setDaily(readDaily());
      setHydrated(true);
    });
    return stopPlayback;
  }, [stopPlayback]);

  useEffect(() => {
    if (!hydrated) return;
    writePersistedState({
      version: 2,
      activity,
      currentId,
      weakIds,
      visitedIds,
      withExample,
      repeatCount,
      pauseSeconds,
      playbackRate,
      continuous,
      order,
      range,
      sentenceMode,
      sentencePass,
      waitForAnswer,
      studyAutoAdvance,
      studyPauseSeconds,
      shadowing,
    });
  }, [
    hydrated,
    activity,
    currentId,
    weakIds,
    visitedIds,
    withExample,
    repeatCount,
    pauseSeconds,
    playbackRate,
    continuous,
    order,
    range,
    sentenceMode,
    sentencePass,
    waitForAnswer,
    studyAutoAdvance,
    studyPauseSeconds,
    shadowing,
  ]);

  // 每日记录同样单独一个 key，只在真正练了之后才写
  useEffect(() => {
    if (!hydrated) return;
    writeDaily(daily);
  }, [hydrated, daily]);

  // 统计单独一个 key，只在真正作答后写，不跟着每次方向键一起序列化
  useEffect(() => {
    if (!hydrated) return;
    writeStats(stats);
  }, [hydrated, stats]);

  const playClip = useCallback(
    (id: number, kind: ClipKind, token: number) =>
      new Promise<boolean>((resolve) => {
        if (runTokenRef.current !== token) {
          resolve(false);
          return;
        }
        lastClipRef.current = kind;
        const audio = new Audio(audioPath(id, kind));
        audio.preload = "auto";
        audio.playbackRate = playbackRate;
        audioRef.current = audio;
        let settled = false;
        const finish = (ok = true) => {
          if (settled) return;
          settled = true;
          if (audioRef.current === audio) audioRef.current = null;
          if (audioFinishRef.current === finish) audioFinishRef.current = null;
          resolve(ok && runTokenRef.current === token);
        };
        audioFinishRef.current = finish;
        audio.addEventListener("ended", () => finish(true), { once: true });
        audio.addEventListener("error", () => finish(false), { once: true });
        audio.play().catch(() => finish(false));
      }),
    [playbackRate],
  );

  const waitOneSecond = useCallback(
    () =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          waitRef.current = null;
          resolve();
        };
        const timer = window.setTimeout(finish, 1000);
        waitRef.current = { timer, finish };
      }),
    [],
  );

  const waitWithCountdown = useCallback(
    async (seconds: number, token: number) => {
      for (let remaining = seconds; remaining > 0; remaining -= 1) {
        if (runTokenRef.current !== token) return false;
        setCountdown(remaining);
        await waitOneSecond();
      }
      setCountdown(null);
      return runTokenRef.current === token;
    },
    [waitOneSecond],
  );

  /**
   * 再听一次。
   *
   * 这里**不能**调用 stopPlayback：它会递增 runTokenRef，把整个会话循环
   * 一并杀掉。分两种情况处理：
   *
   * - 音频正在播：把同一个 audio 元素倒回 0 重放。循环等待的还是这个元素的
   *   ended 事件，所以它只是多等一会儿，不会被打断。
   * - 停顿中没有音频在播：新建一个独立元素播放，且不注册进循环的完成回调，
   *   免得循环误以为某一段播完了。
   */
  const replayCurrent = useCallback(() => {
    const live = audioRef.current;
    if (live) {
      live.currentTime = 0;
      void live.play().catch(() => undefined);
      return;
    }
    const kind = lastClipRef.current;
    if (!kind) return;
    replayRef.current?.pause();
    const audio = new Audio(audioPath(currentIdRef.current, kind));
    audio.playbackRate = playbackRate;
    replayRef.current = audio;
    void audio.play().catch(() => undefined);
  }, [playbackRate]);

  /** 点单词区或例句区时，精确重放那一段，而不是「最后播过的那段」。 */
  const replayKind = useCallback(
    (kind: ClipKind) => {
      audioRef.current?.pause();
      replayRef.current?.pause();
      const audio = new Audio(audioPath(currentIdRef.current, kind));
      audio.playbackRate = playbackRate;
      replayRef.current = audio;
      lastClipRef.current = kind;
      void audio.play().catch(() => undefined);
    },
    [playbackRate],
  );

  /**
   * 跑一次跟读：录音 + 识别 + 评分。
   *
   * 无论成败都返回，让会话循环继续往下走——麦克风出问题不该把整轮学习卡死。
   * 没拿到分数时按 score=null 记账：次数照算，但不进平均分。
   */
  const runShadow = useCallback(
    async (id: number, kind: ClipKind, target: string, referenceSeconds: number) => {
      releaseRecording();
      setShadowBusy(true);
      setMicError(null);

      const session = startShadowing({
        target,
        kind: kind === "word" ? "word" : "sentence",
      });
      shadowSessionRef.current = session;
      const outcome = await session.result;
      shadowSessionRef.current = null;
      setShadowBusy(false);
      setShadowOutcome(outcome);

      if (outcome.status === "denied") {
        setMicError(
          outcome.reason === "NotAllowedError" || outcome.reason === "not-allowed"
            ? "麦克风被拒绝了。请在地址栏左侧把麦克风改成「允许」，或关掉跟读练习。"
            : `麦克风打不开（${outcome.reason}）。`,
        );
        setShadowing(false);
        return;
      }
      if (outcome.status === "unsupported") {
        setMicError("这个浏览器不支持录音，跟读练习已关闭。");
        setShadowing(false);
        return;
      }

      const recording = outcome.status === "error" ? null : (outcome.recording ?? null);
      if (recording) {
        recordingUrlRef.current = recording.url;
        setShadowRecording(recording);
      }

      const scored = outcome.status === "ok" ? outcome.score : null;
      if (outcome.status === "ok") {
        setStats((previous) => {
          const key = String(id);
          const existing = previous[key];
          const sh = existing?.sh;
          return {
            ...previous,
            [key]: {
              ...(existing ?? { w: { c: 0, i: 0 }, t: Date.now(), r: 0 }),
              t: Date.now(),
              sh: {
                n: (sh?.n ?? 0) + 1,
                best: Math.max(sh?.best ?? 0, outcome.score),
                last: outcome.score,
              },
            },
          };
        });
      }

      logDaily(
        kind === "word"
          ? { kind: "shadowWord", score: scored }
          : { kind: "shadowSentence", score: scored },
      );

      // 语速只作提示，不掺进分数
      if (outcome.status === "ok" && referenceSeconds > 0) {
        setShadowOutcome({ ...outcome, pace: paceHint(outcome.seconds, referenceSeconds) });
      }
    },
    [releaseRecording, logDaily],
  );

  /** 手动推进模式：停在这里等用户点「下一个」。 */
  const waitForAdvance = useCallback(
    () =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          advanceResolveRef.current = null;
          resolve();
        };
        advanceResolveRef.current = finish;
      }),
    [],
  );

  /** 等待用户提交，与倒计时二选一。停止播放时必须一并解开这个 promise。 */
  const waitForSubmission = useCallback(
    () =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          answerResolveRef.current = null;
          resolve();
        };
        answerResolveRef.current = finish;
      }),
    [],
  );

  const markVisited = useCallback((id: number) => {
    setVisitedIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
  }, []);

  /** 每访问一个词重置作答槽，重复提交只更新显示、不再累加计数。 */
  const beginVisit = useCallback((id: number) => {
    attemptRef.current = { id, word: false, sentence: false };
  }, []);

  const record = useCallback(
    (id: number, kind: "word" | "sentence", correct: boolean, accuracy?: number) => {
      // 槽位缺失时就地补一个：不在会话中直接点「检查」也必须受同一条
      // 「每次访问只计首次提交」的约束，否则连点几下计数就翻几倍。
      const slot = attemptRef.current;
      if (!slot || slot.id !== id) {
        attemptRef.current = {
          id,
          word: kind === "word",
          sentence: kind === "sentence",
        };
      } else {
        if (kind === "word" ? slot.word : slot.sentence) return;
        attemptRef.current = {
          ...slot,
          word: slot.word || kind === "word",
          sentence: slot.sentence || kind === "sentence",
        };
      }
      setStats((previous) => recordAttempt(previous, id, kind, correct, Date.now(), accuracy));
      // 听写的每日计数挂在这里：record 是作答的唯一入口，不会漏也不会重复
      logDaily(
        kind === "word"
          ? { kind: "dictWord", correct }
          : { kind: "dictSentence", correct },
      );
    },
    [logDaily],
  );

  /** 停顿结束时结算：没提交过就按错误记一次（用户选择的规则）。 */
  const finalizeAttempt = useCallback(
    (id: number, kind: "word" | "sentence") => {
      const slot = attemptRef.current;
      if (!slot || slot.id !== id) return;
      if (kind === "word" && !slot.word) record(id, "word", false);
      if (kind === "sentence" && !slot.sentence) record(id, "sentence", false, 0);
    },
    [record],
  );

  const resolveNextId = useCallback(
    (id: number, queue: number[]) => {
      if (queue.length === 0) return null;
      if (order === "random") {
        if (queue.length === 1) return queue[0] === id ? null : queue[0];
        let next = id;
        while (next === id) next = queue[Math.floor(Math.random() * queue.length)];
        return next;
      }
      const position = queue.indexOf(id);
      // 当前词已被筛出范围（例如答对后离开「错过的词」），从头接上
      if (position === -1) return queue[0];
      return position + 1 >= queue.length ? null : queue[position + 1];
    },
    [order],
  );

  const runSession = useCallback(async () => {
    if (vocabulary.length === 0) {
      setPhase("error");
      return;
    }
    // 会话开始时给队列拍快照。否则选「错过的词」时答对会让该词在循环运行
    // 途中从 practiceIds 消失，遍历顺序在脚下被改掉。
    const queue = [...practiceIdsRef.current];
    if (queue.length === 0) {
      setPhase("error");
      return;
    }

    stopPlayback();
    const token = runTokenRef.current;
    let id = queue.includes(currentIdRef.current) ? currentIdRef.current : queue[0];
    setIsPlaying(true);
    setFeedback(null);
    setRevealed(false);
    setAnswer("");
    setSentenceAnswer("");
    setSentenceGrade(null);

    while (runTokenRef.current === token) {
      setCurrentId(id);
      currentIdRef.current = id;
      setStartInput(String(id));
      setAnswer("");
      setSentenceAnswer("");
      setSentenceGrade(null);
      setFeedback(null);
      setRevealed(false);
      markVisited(id);
      beginVisit(id);

      if (activityRef.current === "study") {
        // 学习模式：内容全部摊开，单词与例句各读一遍，不判分不计正确率
        setRevealed(true);
        skipRef.current = false;
        releaseRecording();
        const entry = vocabularyRef.current.find((item) => item.id === id);
        logDaily({ kind: "studyWord" });

        setPhase("studyWord");
        const wordStartedAt = Date.now();
        const studyWordOk = await playClip(id, "word", token);
        const wordSeconds = (Date.now() - wordStartedAt) / 1000;
        if (runTokenRef.current !== token) return;
        // 用户中途点了「下一个」就放弃本词剩余部分，直接推进
        if (!skipRef.current) {
          if (!studyWordOk) {
            setPhase("error");
            setIsPlaying(false);
            return;
          }

          if (shadowingRef.current) {
            setPhase("shadowWord");
            await runShadow(id, "word", entry?.word ?? "", wordSeconds);
            if (runTokenRef.current !== token) return;
          }

          setPhase("studyExample");
          const exampleStartedAt = Date.now();
          const studyExampleOk = await playClip(id, "example", token);
          const exampleSeconds = (Date.now() - exampleStartedAt) / 1000;
          if (runTokenRef.current !== token) return;

          if (!skipRef.current) {
            if (!studyExampleOk) {
              setPhase("error");
              setIsPlaying(false);
              return;
            }

            if (shadowingRef.current) {
              setPhase("shadowSentence");
              await runShadow(id, "example", entry?.example ?? "", exampleSeconds);
              if (runTokenRef.current !== token) return;
            }

            setPhase("studyPause");
            if (studyAutoAdvance) {
              if (!(await waitWithCountdown(studyPauseSeconds, token))) return;
            } else {
              await waitForAdvance();
              if (runTokenRef.current !== token) return;
            }
          }
        }
        skipRef.current = false;

        if (!continuous) break;
        const nextStudyId = resolveNextId(id, queue);
        if (nextStudyId === null) {
          setPhase("complete");
          setIsPlaying(false);
          return;
        }
        id = nextStudyId;
        continue;
      }

      for (let repeat = 0; repeat < repeatCount; repeat += 1) {
        setPhase("word");
        const wordOk = await playClip(id, "word", token);
        if (!wordOk) {
          if (runTokenRef.current === token) setPhase("error");
          setIsPlaying(false);
          return;
        }
        if (repeat < repeatCount - 1 && !(await waitWithCountdown(1, token))) return;
      }

      setPhase("write");
      inputRef.current?.focus();
      if (waitForAnswer) {
        await waitForSubmission();
        if (runTokenRef.current !== token) return;
      } else if (!(await waitWithCountdown(pauseSeconds, token))) {
        return;
      }
      // 记录必须发生在清空之前，顺序确定，不会丢掉晚一步的提交
      finalizeAttempt(id, "word");

      if (withExample) {
        setPhase("example");
        const exampleOk = await playClip(id, "example", token);
        if (!exampleOk) {
          if (runTokenRef.current === token) setPhase("error");
          setIsPlaying(false);
          return;
        }

        if (sentenceMode === "dictate") {
          setPhase("sentenceWrite");
          sentenceInputRef.current?.focus();
          if (waitForAnswer) {
            await waitForSubmission();
            if (runTokenRef.current !== token) return;
          } else if (!(await waitWithCountdown(Math.max(8, pauseSeconds * 2), token))) {
            return;
          }
          finalizeAttempt(id, "sentence");
        } else {
          setPhase("sentencePause");
          if (!(await waitWithCountdown(Math.max(5, pauseSeconds * 2), token))) return;
        }
      }

      if (!continuous) break;
      const nextId = resolveNextId(id, queue);
      if (nextId === null) {
        setPhase("complete");
        setIsPlaying(false);
        return;
      }
      id = nextId;
    }

    if (runTokenRef.current === token) {
      setIsPlaying(false);
      setPhase("complete");
    }
  }, [
    vocabulary.length,
    stopPlayback,
    markVisited,
    beginVisit,
    repeatCount,
    playClip,
    waitWithCountdown,
    waitForAnswer,
    waitForSubmission,
    pauseSeconds,
    finalizeAttempt,
    withExample,
    sentenceMode,
    continuous,
    resolveNextId,
    studyAutoAdvance,
    studyPauseSeconds,
    waitForAdvance,
    runShadow,
    releaseRecording,
    logDaily,
  ]);

  const jumpTo = useCallback(
    (id: number) => {
      const safeId = Math.min(vocabulary.length || TOTAL_WORDS, Math.max(1, id || 1));
      stopPlayback();
      setCurrentId(safeId);
      currentIdRef.current = safeId;
      setStartInput(String(safeId));
      setAnswer("");
      setSentenceAnswer("");
      setSentenceGrade(null);
      setFeedback(null);
      setRevealed(false);
      setShowLibrary(false);
      beginVisit(safeId);
    },
    [stopPlayback, vocabulary.length, beginVisit],
  );

  /**
   * 点「下一个」。三种情形：
   * - 正停在 studyPause 等推进 → 解开等待，循环自己往下走
   * - 音频还在播 → 置 skip 标志并把当前片段就地结束掉，循环会跳过本词剩余
   *   部分直接进下一个。**不能**走 jumpTo，它内部会 stopPlayback，整个会话
   *   会被一起停掉。
   * - 根本没在播 → 就是普通的翻到下一个词
   */
  const requestAdvance = useCallback(() => {
    if (advanceResolveRef.current) {
      advanceResolveRef.current();
      return;
    }
    if (isPlayingRef.current) {
      skipRef.current = true;
      audioRef.current?.pause();
      audioFinishRef.current?.();
      if (waitRef.current) {
        window.clearTimeout(waitRef.current.timer);
        waitRef.current.finish();
        waitRef.current = null;
      }
      return;
    }
    jumpTo(currentIdRef.current + 1);
  }, [jumpTo]);

  const checkAnswer = useCallback(() => {
    if (!answer.trim()) return;
    // 按 ref 里的 id 归属，而不是 activeWord
    const id = currentIdRef.current;
    const entry = vocabulary.find((item) => item.id === id);
    if (!entry) return;
    const correct = isWordCorrect(answer, entry.word);
    setFeedback(correct ? "correct" : "incorrect");
    setRevealed(true);
    record(id, "word", correct);
    answerResolveRef.current?.();
  }, [answer, vocabulary, record]);

  const checkSentence = useCallback(() => {
    if (!sentenceAnswer.trim()) return;
    const id = currentIdRef.current;
    const entry = vocabulary.find((item) => item.id === id);
    if (!entry) return;
    const grade = gradeSentence(sentenceAnswer, entry.example, sentencePass);
    setSentenceGrade(grade);
    setRevealed(true);
    record(id, "sentence", grade.correct, grade.accuracy);
    answerResolveRef.current?.();
  }, [sentenceAnswer, vocabulary, sentencePass, record]);

  const toggleWeak = useCallback(() => {
    setWeakIds((previous) =>
      previous.includes(activeWord.id)
        ? previous.filter((id) => id !== activeWord.id)
        : [...previous, activeWord.id],
    );
  }, [activeWord.id]);

  const handleExport = useCallback(() => {
    const blob = new Blob([JSON.stringify(buildExport(stats, weakIds, visitedIds), null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    link.download = `toefl-dictation-stats-${stamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setIoMessage(`已导出 ${Object.keys(stats).length} 条统计`);
  }, [stats, weakIds, visitedIds]);

  const handleImport = useCallback(
    async (file: File) => {
      if (file.size > 2_000_000) {
        setIoMessage("文件过大，可能不是统计备份");
        return;
      }
      try {
        const result = parseImport(await file.text());
        setStats((previous) => mergeStats(previous, result.stats));
        setWeakIds((previous) => [...new Set([...previous, ...result.weakIds])]);
        setVisitedIds((previous) => [...new Set([...previous, ...result.visitedIds])]);
        setIoMessage(`已合并 ${result.itemCount} 条统计`);
      } catch (error) {
        setIoMessage(error instanceof Error ? error.message : "导入失败");
      }
    },
    [],
  );

  const handleClearStats = useCallback(() => {
    if (!window.confirm("确定清空全部练习统计吗？收藏的单词会保留，此操作无法撤销。")) {
      return;
    }
    setStats({});
    setVisitedIds([]);
    clearStats();
    setIoMessage("统计已清空");
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

      if (event.code === "Space" && !typing) {
        event.preventDefault();
        if (!isPlaying) {
          void runSession();
        } else if (activity === "study") {
          // 学习模式没有输入框，空格空出来给「再听一次」；停止改用 Esc 或按钮
          replayCurrent();
        } else {
          stopPlayback();
        }
      }

      // 听写模式打字时空格要用来打空格（board of directors），所以重听只在
      // 学习模式提供，Esc 两个模式都能停。
      if (event.key === "Escape" && isPlaying) {
        event.preventDefault();
        stopPlayback();
      }

      if (!typing && event.key === "ArrowLeft") jumpTo(currentId - 1);
      if (!typing && event.key === "ArrowRight") jumpTo(currentId + 1);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [activity, currentId, isPlaying, jumpTo, replayCurrent, runSession, stopPlayback]);

  const orderName = order === "sequential" ? "顺序" : "随机";
  const activeTopic = range.topic === "all" ? null : TOPICS.find((t) => t.key === range.topic);
  const statFilterName =
    range.stat === "all"
      ? null
      : range.stat === "unpracticed"
        ? "未练习"
        : range.stat === "wrong"
          ? "只看错词"
          : "★ 收藏";
  const rangeSummary = [activeTopic?.name ?? "全部话题", statFilterName, `${practiceIds.length} 词`]
    .filter(Boolean)
    .join(" · ");
  const statusText =
    phase === "write" || phase === "sentencePause" || phase === "sentenceWrite"
      ? countdown === null
        ? phaseLabels[phase]
        : `${phaseLabels[phase]} · ${countdown}s`
      : phaseLabels[phase];

  return (
    <main className="app-shell">
      {(!hydrated || (vocabulary.length === 0 && !dataError)) && (
        <div className="boot-screen" role="status" aria-live="polite">
          <div className="boot-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <strong>播放器准备中</strong>
          <p>正在连接词库与音频，请稍候…</p>
        </div>
      )}

      <aside className="side-panel">
        <div>
          <p className="eyebrow">TOEFL · LISTENING LAB</p>
          <h1>声词</h1>
          <p className="brand-note">把高频词真正听进耳朵里</p>
        </div>

        <nav className="topic-nav" aria-label="词汇分类">
          <button
            className={`topic-item ${range.topic === "all" ? "active" : ""}`}
            type="button"
            onClick={() => setRange((previous) => ({ ...previous, topic: "all" }))}
          >
            <span>00</span>
            <span>全部话题</span>
            <b>{vocabulary.length || TOTAL_WORDS}</b>
          </button>
          {topicRows.map((row) => (
            <button
              key={row.topic.key}
              className={`topic-item ${range.topic === row.topic.key ? "active" : ""}`}
              type="button"
              onClick={() =>
                setRange((previous) => ({ ...previous, topic: row.topic.key }))
              }
            >
              <span>{String(row.topic.index).padStart(2, "0")}</span>
              <span>{row.topic.name}</span>
              <b>
                {row.attempted}/{row.total}
              </b>
            </button>
          ))}
        </nav>

        <button
          className="weak-shortcut"
          type="button"
          onClick={() => setRange((previous) => ({ ...previous, stat: "wrong" }))}
        >
          <span>★</span>
          <span>
            <b>错词复习</b>
            <small>错过 {wrongCount} · 收藏 {weakIds.length}</small>
          </span>
          <strong>{wrongCount}</strong>
        </button>

        <div className="prototype-stamp">
          <span>
            已练 {overall.attempted}/{vocabulary.length || TOTAL_WORDS}
          </span>
          <strong>{formatPercent(overall.accuracy)}</strong>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="breadcrumb">
              {topicOfId(activeWord.id).name} · {orderName}
              {activity === "study" ? "学习" : "听写"}
            </p>
            <h2>{activity === "study" ? "跟着音频学一遍" : "今天从哪个词开始？"}</h2>
          </div>
          <div className="header-actions">
            <button type="button" onClick={() => setShowLibrary(true)}>
              词库 <span>{vocabulary.length || TOTAL_WORDS}</span>
            </button>
            <button type="button" onClick={() => setShowLog(true)}>
              学习记录
            </button>
            <div className="progress-pill">
              {activity === "study"
                ? `已学 ${visitedIds.length}`
                : `正确率 ${formatPercent(overall.accuracy)}`}
            </div>
          </div>
        </header>

        <div className="activity-tabs" role="group" aria-label="练习方式">
          {(["dictation", "study"] as Activity[]).map((item) => (
            <button
              key={item}
              type="button"
              className={activity === item ? "active" : ""}
              aria-pressed={activity === item}
              onClick={() => {
                if (item === activity) return;
                stopPlayback();
                setActivity(item);
                activityRef.current = item;
                setRevealed(false);
                setFeedback(null);
                setAnswer("");
              }}
            >
              {item === "dictation" ? "听写" : "学习"}
              <small>{item === "dictation" ? "听音拼写，判分计入统计" : "看词听音，不判分"}</small>
            </button>
          ))}
        </div>

        <section className="control-strip" aria-label="听写设置">
          <label className="number-control">
            <span>起始编号</span>
            <div>
              <button type="button" onClick={() => jumpTo(currentId - 1)} aria-label="上一个单词">
                −
              </button>
              <input
                type="number"
                min="1"
                max={vocabulary.length || TOTAL_WORDS}
                value={startInput}
                onChange={(event) => setStartInput(event.target.value)}
                onBlur={() => jumpTo(Number(startInput))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") jumpTo(Number(startInput));
                }}
                aria-label="起始编号"
              />
              <button type="button" onClick={() => jumpTo(currentId + 1)} aria-label="下一个单词">
                ＋
              </button>
            </div>
            {/* 光有编号在 800 词规模下找不到任何东西，这里直接把当前词摆出来 */}
            <button className="current-word" type="button" onClick={() => setShowLibrary(true)}>
              <b>{activeWord.word || "—"}</b>
              <small>{activeWord.meaning}</small>
            </button>
          </label>

          <div className="mode-control">
            <span>播放顺序</span>
            <div role="group" aria-label="播放顺序">
              {(["sequential", "random"] as Order[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={order === item ? "active" : ""}
                  onClick={() => {
                    stopPlayback();
                    setOrder(item);
                  }}
                >
                  {item === "sequential" ? "顺序" : "随机"}
                </button>
              ))}
            </div>
          </div>

          <button className="setting-copy" type="button" onClick={() => setShowLibrary(true)}>
            <span>练习范围</span>
            <strong>{rangeSummary}</strong>
            <em>选择</em>
          </button>

          <button
            className="setting-copy"
            type="button"
            onClick={() => setShowSettings((value) => !value)}
          >
            <span>听写节奏</span>
            <strong>
              {repeatCount} 遍 · {waitForAnswer ? "答完继续" : `停顿 ${pauseSeconds}s`} ·{" "}
              {playbackRate}×
            </strong>
            <em>{showSettings ? "收起" : "调整"}</em>
          </button>
        </section>

        {showSettings && (
          <section className="settings-panel" aria-label="详细听写设置">
            <SettingGroup
              label="单词重复"
              values={[1, 2, 3]}
              value={repeatCount}
              suffix="遍"
              onChange={setRepeatCount}
            />
            <SettingGroup
              label="书写停顿"
              values={[3, 5, 8]}
              value={pauseSeconds}
              suffix="秒"
              onChange={setPauseSeconds}
            />
            <SettingGroup
              label="播放速度"
              values={[0.8, 1, 1.15]}
              value={playbackRate}
              suffix="×"
              onChange={setPlaybackRate}
            />
            <button
              className={`compact-check ${continuous ? "active" : ""}`}
              type="button"
              role="switch"
              aria-checked={continuous}
              onClick={() => setContinuous((value) => !value)}
            >
              <i aria-hidden="true">{continuous ? "✓" : ""}</i>
              <span>
                <b>连续播放</b>
                <small>停顿结束后自动进入下一个词</small>
              </span>
            </button>

            <button
              className={`compact-check ${waitForAnswer ? "active" : ""}`}
              type="button"
              role="switch"
              aria-checked={waitForAnswer}
              onClick={() => setWaitForAnswer((value) => !value)}
            >
              <i aria-hidden="true">{waitForAnswer ? "✓" : ""}</i>
              <span>
                <b>答完再继续</b>
                <small>未作答会记为错误，只想听一遍时可关闭</small>
              </span>
            </button>

            <button
              className={`compact-check ${withExample ? "active" : ""}`}
              type="button"
              role="switch"
              aria-checked={withExample}
              onClick={() => setWithExample((value) => !value)}
            >
              <i aria-hidden="true">{withExample ? "✓" : ""}</i>
              <span>
                <b>播放例句</b>
                <small>单词之后播放托福语境例句</small>
              </span>
            </button>

            <button
              className={`compact-check ${sentenceMode === "dictate" ? "active" : ""}`}
              type="button"
              role="switch"
              aria-checked={sentenceMode === "dictate"}
              disabled={!withExample}
              onClick={() =>
                setSentenceMode((value) => (value === "dictate" ? "listen" : "dictate"))
              }
            >
              <i aria-hidden="true">{sentenceMode === "dictate" ? "✓" : ""}</i>
              <span>
                <b>例句也听写</b>
                <small>打出整句并按词判分，单独统计</small>
              </span>
            </button>

            {sentenceMode === "dictate" && (
              <SettingGroup
                label="例句判定"
                values={[0.8, 0.9, 1]}
                value={sentencePass}
                suffix=""
                format={(value) => (value === 1 ? "严格" : value === 0.9 ? "标准" : "宽松")}
                onChange={setSentencePass}
              />
            )}

            {activity === "study" && (
              <button
                className={`compact-check ${studyAutoAdvance ? "active" : ""}`}
                type="button"
                role="switch"
                aria-checked={studyAutoAdvance}
                onClick={() => setStudyAutoAdvance((value) => !value)}
              >
                <i aria-hidden="true">{studyAutoAdvance ? "✓" : ""}</i>
                <span>
                  <b>自动连播</b>
                  <small>关闭后每个词停住，点「下一个」再继续</small>
                </span>
              </button>
            )}

            {activity === "study" && (
              <button
                className={`compact-check ${shadowing ? "active" : ""}`}
                type="button"
                role="switch"
                aria-checked={shadowing}
                disabled={!isShadowingSupported()}
                onClick={() => {
                  setShadowing((value) => !value);
                  setMicError(null);
                }}
              >
                <i aria-hidden="true">{shadowing ? "✓" : ""}</i>
                <span>
                  <b>跟读练习</b>
                  <small>
                    {!isShadowingSupported()
                      ? "此浏览器不支持录音"
                      : canRecognize()
                        ? "念完自动评分，需要麦克风"
                        : "此浏览器不能评分，只能录音回放"}
                  </small>
                </span>
              </button>
            )}

            {activity === "study" && studyAutoAdvance && (
              <SettingGroup
                label="学习停顿"
                values={[1, 2, 3]}
                value={studyPauseSeconds}
                suffix="秒"
                onChange={setStudyPauseSeconds}
              />
            )}

            <div className="setting-group data-group">
              <span>统计数据</span>
              <div>
                <button type="button" onClick={handleExport}>
                  导出
                </button>
                <button type="button" onClick={() => importInputRef.current?.click()}>
                  导入
                </button>
                <button type="button" onClick={handleClearStats}>
                  清空
                </button>
              </div>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleImport(file);
                  event.target.value = "";
                }}
              />
              {ioMessage && <small className="io-message">{ioMessage}</small>}
            </div>
          </section>
        )}

        <section className={`dictation-card phase-${phase}`} aria-live="polite">
          <div className="word-index">{String(activeWord.id).padStart(3, "0")}</div>
          <button
            className={`star-button ${isWeak ? "active" : ""}`}
            type="button"
            onClick={toggleWeak}
            aria-label={isWeak ? "取消收藏" : "收藏这个词"}
          >
            ★
          </button>
          <div className="sound-rings" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <p className="listen-prompt">{statusText}</p>
          <button
            className={`play-button ${isPlaying ? "playing" : ""}`}
            type="button"
            onClick={() => (isPlaying ? stopPlayback() : void runSession())}
            aria-label={
              isPlaying
                ? activity === "study"
                  ? "停止学习"
                  : "停止听写"
                : activity === "study"
                  ? "开始学习"
                  : "开始听写"
            }
          >
            <span>{isPlaying ? "■" : "▶"}</span>
          </button>
          {micError && (
            <p className="mic-error" role="alert">
              {micError}{" "}
              <a href={`${import.meta.env.BASE_URL}mic-check.html`} target="_blank" rel="noreferrer">
                麦克风检测
              </a>
            </p>
          )}
          <p className="mode-caption">
            {activity === "study"
              ? `单词 + 例句各一遍 · ${studyAutoAdvance ? `自动连播 ${studyPauseSeconds}s` : "手动推进"} · ${orderName}模式`
              : `${withExample ? (sentenceMode === "dictate" ? "单词 + 例句听写" : "单词 + 例句") : "纯单词"} · ${repeatCount} 遍 · ${orderName}模式`}
          </p>

          {activity === "study" ? (
            <div className="study-controls">
              {shadowBusy && (
                <div className="recording-indicator" role="status">
                  <span className="rec-dot" aria-hidden="true" />
                  录音中…请念出来
                </div>
              )}
              {!shadowBusy && shadowRecording && (
                <button
                  type="button"
                  className="replay-button"
                  onClick={() => {
                    shadowAudioRef.current?.pause();
                    const audio = new Audio(shadowRecording.url);
                    shadowAudioRef.current = audio;
                    void audio.play().catch(() => undefined);
                  }}
                >
                  ▶ 听我的
                </button>
              )}
              <button
                type="button"
                className="replay-button"
                onClick={replayCurrent}
                disabled={!isPlaying && !shadowRecording}
              >
                ↺ 再听一次<small>空格</small>
              </button>
              <button
                type="button"
                className="advance-button"
                onClick={requestAdvance}
              >
                下一个 →
              </button>
            </div>
          ) : phase === "sentenceWrite" ? (
            <form
              className={`answer-form sentence ${sentenceGrade ? (sentenceGrade.correct ? "correct" : "incorrect") : ""}`}
              onSubmit={(event) => {
                event.preventDefault();
                checkSentence();
              }}
            >
              <textarea
                ref={sentenceInputRef}
                value={sentenceAnswer}
                onChange={(event) => setSentenceAnswer(event.target.value)}
                placeholder="输入你听到的整句"
                rows={2}
                autoComplete="off"
                spellCheck={false}
                aria-label="例句听写答案"
              />
              <button type="submit">检查整句</button>
            </form>
          ) : (
            <form
              className={`answer-form ${feedback ?? ""}`}
              onSubmit={(event) => {
                event.preventDefault();
                checkAnswer();
              }}
            >
              <input
                ref={inputRef}
                value={answer}
                onChange={(event) => {
                  setAnswer(event.target.value);
                  setFeedback(null);
                  setRevealed(false);
                }}
                placeholder="输入你听到的单词"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-label="听写答案"
              />
              <button type="submit">检查</button>
            </form>
          )}
        </section>

        <section
          className={`answer-panel ${activity === "study" || revealed ? "revealed" : ""} ${
            activity === "study" ? "study" : ""
          } phase-${phase}`}
        >
          {activity === "study" || revealed ? (
            <>
              <div
                className={activity === "study" ? "answer-word replayable" : "answer-word"}
                onClick={activity === "study" ? () => replayKind("word") : undefined}
                role={activity === "study" ? "button" : undefined}
                tabIndex={activity === "study" ? 0 : undefined}
                onKeyDown={
                  activity === "study"
                    ? (event) => {
                        if (event.key === "Enter") replayKind("word");
                      }
                    : undefined
                }
                aria-label={activity === "study" ? "重听单词发音" : undefined}
              >
                <span>
                  {activity === "study"
                    ? "单词 ↺"
                    : feedback === "correct"
                      ? "✓ 拼写正确"
                      : "答案"}
                </span>
                <h3>{activeWord.word}</h3>
                <p>
                  {activeWord.ipa} <small>英音参考</small>
                </p>
                {activeWord.sourceIpa && activeWord.sourceIpa !== activeWord.ipa && (
                  <p>
                    {activeWord.sourceIpa} <small>原书标注</small>
                  </p>
                )}
                {activity !== "study" && (
                  <p className="word-stat">
                    ✓{activeStat?.w.c ?? 0} ✗{activeStat?.w.i ?? 0} ·{" "}
                    {formatPercent(accuracyOf(activeStat))}
                  </p>
                )}
              </div>
              <div
                className={
                  activity === "study" ? "answer-details replayable" : "answer-details"
                }
                onClick={activity === "study" ? () => replayKind("example") : undefined}
                role={activity === "study" ? "button" : undefined}
                tabIndex={activity === "study" ? 0 : undefined}
                onKeyDown={
                  activity === "study"
                    ? (event) => {
                        if (event.key === "Enter") replayKind("example");
                      }
                    : undefined
                }
                aria-label={activity === "study" ? "重听例句发音" : undefined}
              >
                <strong>{activeWord.meaning}</strong>
                <p>{activeWord.definition}</p>
                {sentenceGrade ? (
                  <blockquote className="sentence-diff">
                    {sentenceGrade.diff.map((entry, index) => (
                      <span key={`${entry.token}-${index}`} className={`tok ${entry.state}`}>
                        {entry.token}{" "}
                      </span>
                    ))}
                    <small>整句准确率 {formatPercent(sentenceGrade.accuracy)}</small>
                  </blockquote>
                ) : (
                  <blockquote>{activeWord.example}</blockquote>
                )}
              </div>
              {activity === "study" && shadowOutcome && (
                <div className="shadow-result">
                  {shadowOutcome.status === "ok" ? (
                    <>
                      <div className={`shadow-score ${scoreTone(shadowOutcome.score)}`}>
                        <strong>{shadowOutcome.score}</strong>
                        <small>跟读得分</small>
                      </div>
                      <div className="shadow-detail">
                        <p className="heard">识别到：{shadowOutcome.transcript}</p>
                        {shadowOutcome.diff.length > 0 && (
                          <p className="sentence-diff">
                            {shadowOutcome.diff.map((entry, index) => (
                              <span
                                key={`${entry.token}-${index}`}
                                className={`tok ${entry.state}`}
                              >
                                {entry.token}{" "}
                              </span>
                            ))}
                          </p>
                        )}
                        {shadowOutcome.pace && shadowOutcome.pace !== "ok" && (
                          <p className="pace">
                            {shadowOutcome.pace === "fast" ? "念得偏快了" : "念得偏慢了"}
                          </p>
                        )}
                      </div>
                    </>
                  ) : shadowOutcome.status === "no-speech" ? (
                    <p className="shadow-note">没听清，这次不计分。再念一次试试。</p>
                  ) : shadowOutcome.status === "error" ? (
                    <p className="shadow-note">录音出了点问题，这次不计分。</p>
                  ) : null}
                </div>
              )}
              {activity !== "study" && (
                <button
                  className="next-button"
                  type="button"
                  onClick={() => jumpTo(currentId + 1)}
                >
                  下一个 →
                </button>
              )}
            </>
          ) : (
            <>
              <div>
                <p>答案保持隐藏</p>
                <span>输入拼写并按 Enter 检查，或直接显示答案</span>
              </div>
              <button type="button" onClick={() => setRevealed(true)}>
                显示答案
              </button>
            </>
          )}
        </section>

        <footer className="keyboard-help">
          {activity === "study" ? (
            <>
              <span>Space 开始 / 再听一次</span>
              <span>← → 切换词条</span>
              <span>Esc 停止</span>
            </>
          ) : (
            <>
              <span>Space 开始 / 停止</span>
              <span>← → 切换词条</span>
              <span>Enter 检查拼写</span>
            </>
          )}
        </footer>
      </section>

      {showLog && (
        <StudyLog
          daily={daily}
          totalWords={vocabulary.length || TOTAL_WORDS}
          coveredWords={visitedIds.length}
          onClose={() => setShowLog(false)}
          onClear={() => {
            if (!window.confirm("确定清空学习记录吗？逐词统计会保留，此操作无法撤销。")) {
              return;
            }
            setDaily([]);
            clearDaily();
          }}
        />
      )}

      {showLibrary && (
        <WordPicker
          vocabulary={vocabulary}
          stats={stats}
          weakIds={weakIds}
          currentId={currentId}
          range={range}
          practiceIds={practiceIds}
          onRangeChange={setRange}
          onPick={jumpTo}
          onClose={() => setShowLibrary(false)}
        />
      )}
    </main>
  );
}

function SettingGroup<T extends number>({
  label,
  values,
  value,
  suffix,
  format,
  onChange,
}: {
  label: string;
  values: T[];
  value: T;
  suffix: string;
  format?: (value: T) => string;
  onChange: (value: T) => void;
}) {
  return (
    <div className="setting-group">
      <span>{label}</span>
      <div>
        {values.map((item) => (
          <button
            key={item}
            type="button"
            className={value === item ? "active" : ""}
            onClick={() => onChange(item)}
          >
            {format ? format(item) : `${item}${suffix}`}
          </button>
        ))}
      </div>
    </div>
  );
}
