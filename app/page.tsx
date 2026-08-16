"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type WordEntry = {
  id: number;
  topic: string;
  word: string;
  spoken: string;
  ipa: string;
  sourceIpa: string;
  meaning: string;
  definition: string;
  example: string;
};

type SessionMode = "sequential" | "random" | "weak";
type Phase = "ready" | "word" | "write" | "example" | "sentencePause" | "complete" | "error";

const STORAGE_KEY = "toefl-dictation-state-v1";
const emptyWord: WordEntry = {
  id: 1,
  topic: "工作场合",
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
  sentencePause: "回想例句中的语境",
  complete: "本轮已完成",
  error: "暂时无法开始，请检查模式或重试音频",
};

function normalizeAnswer(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function audioPath(id: number, kind: "word" | "example") {
  const number = String(id).padStart(4, "0");
  const folder = kind === "word" ? "words" : "examples";
  return `/audio/${folder}/${number}-${kind}.mp3`;
}

export default function Home() {
  const [vocabulary, setVocabulary] = useState<WordEntry[]>([]);
  const [currentId, setCurrentId] = useState(1);
  const [startInput, setStartInput] = useState("1");
  const [withExample, setWithExample] = useState(false);
  const [repeatCount, setRepeatCount] = useState(2);
  const [pauseSeconds, setPauseSeconds] = useState(5);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [continuous, setContinuous] = useState(true);
  const [mode, setMode] = useState<SessionMode>("sequential");
  const [isPlaying, setIsPlaying] = useState(false);
  const [phase, setPhase] = useState<Phase>("ready");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [answer, setAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [feedback, setFeedback] = useState<"correct" | "incorrect" | null>(null);
  const [weakIds, setWeakIds] = useState<number[]>([]);
  const [visitedIds, setVisitedIds] = useState<number[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [librarySearch, setLibrarySearch] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [dataError, setDataError] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioFinishRef = useRef<(() => void) | null>(null);
  const waitRef = useRef<{ timer: number; finish: () => void } | null>(null);
  const runTokenRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeWord = vocabulary[currentId - 1] ?? vocabulary[0] ?? emptyWord;
  const isWeak = weakIds.includes(activeWord.id);

  const filteredWords = useMemo(() => {
    const query = librarySearch.trim().toLowerCase();
    if (!query) return vocabulary;
    return vocabulary.filter(
      (item) => item.word.includes(query) || String(item.id).includes(query) || item.meaning.includes(query),
    );
  }, [librarySearch, vocabulary]);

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
    setIsPlaying(false);
    setCountdown(null);
    setPhase("ready");
  }, []);

  useEffect(() => {
    fetch("/data/vocabulary.json")
      .then((response) => {
        if (!response.ok) throw new Error("Vocabulary request failed");
        return response.json() as Promise<WordEntry[]>;
      })
      .then(setVocabulary)
      .catch(() => {
        setDataError(true);
        setPhase("error");
      });

    const stored = window.localStorage.getItem(STORAGE_KEY);
    let restoredState: {
      currentId?: number;
      weakIds?: number[];
      visitedIds?: number[];
      withExample?: boolean;
      repeatCount?: number;
      pauseSeconds?: number;
      playbackRate?: number;
      continuous?: boolean;
      mode?: SessionMode;
    } | null = null;
    if (stored) {
      try {
        restoredState = JSON.parse(stored);
      } catch {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    }
    window.queueMicrotask(() => {
      if (restoredState) {
        const restoredId = Math.min(20, Math.max(1, restoredState.currentId ?? 1));
        setCurrentId(restoredId);
        setStartInput(String(restoredId));
        setWeakIds(restoredState.weakIds ?? []);
        setVisitedIds(restoredState.visitedIds ?? []);
        setWithExample(restoredState.withExample ?? false);
        setRepeatCount(restoredState.repeatCount ?? 2);
        setPauseSeconds(restoredState.pauseSeconds ?? 5);
        setPlaybackRate(restoredState.playbackRate ?? 1);
        setContinuous(restoredState.continuous ?? true);
        setMode(restoredState.mode ?? "sequential");
      }
      setHydrated(true);
    });
    return stopPlayback;
  }, [stopPlayback]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        currentId,
        weakIds,
        visitedIds,
        withExample,
        repeatCount,
        pauseSeconds,
        playbackRate,
        continuous,
        mode,
      }),
    );
  }, [continuous, currentId, hydrated, mode, pauseSeconds, playbackRate, repeatCount, visitedIds, weakIds, withExample]);

  const playClip = useCallback(
    (src: string, token: number) =>
      new Promise<boolean>((resolve) => {
        if (runTokenRef.current !== token) {
          resolve(false);
          return;
        }
        const audio = new Audio(src);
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

  const markVisited = useCallback((id: number) => {
    setVisitedIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
  }, []);

  const findNextId = useCallback(
    (id: number) => {
      if (mode === "random") {
        if (vocabulary.length === 1) return id;
        let next = id;
        while (next === id) next = Math.floor(Math.random() * vocabulary.length) + 1;
        return next;
      }
      if (mode === "weak") {
        if (weakIds.length === 0) return null;
        const position = weakIds.indexOf(id);
        return weakIds[(position + 1 + weakIds.length) % weakIds.length];
      }
      return id >= vocabulary.length ? null : id + 1;
    },
    [mode, vocabulary.length, weakIds],
  );

  const runSession = useCallback(async () => {
    if (vocabulary.length === 0) {
      setPhase("error");
      return;
    }
    if (mode === "weak" && weakIds.length === 0) {
      setPhase("error");
      return;
    }

    stopPlayback();
    const token = runTokenRef.current;
    let id = currentId;
    setIsPlaying(true);
    setFeedback(null);
    setRevealed(false);
    setAnswer("");

    while (runTokenRef.current === token) {
      setCurrentId(id);
      setStartInput(String(id));
      setAnswer("");
      setFeedback(null);
      setRevealed(false);
      markVisited(id);

      for (let repeat = 0; repeat < repeatCount; repeat += 1) {
        setPhase("word");
        const wordOk = await playClip(audioPath(id, "word"), token);
        if (!wordOk) {
          if (runTokenRef.current === token) setPhase("error");
          setIsPlaying(false);
          return;
        }
        if (repeat < repeatCount - 1 && !(await waitWithCountdown(1, token))) return;
      }

      setPhase("write");
      inputRef.current?.focus();
      if (!(await waitWithCountdown(pauseSeconds, token))) return;

      if (withExample) {
        setPhase("example");
        const exampleOk = await playClip(audioPath(id, "example"), token);
        if (!exampleOk) {
          if (runTokenRef.current === token) setPhase("error");
          setIsPlaying(false);
          return;
        }
        setPhase("sentencePause");
        if (!(await waitWithCountdown(Math.max(5, pauseSeconds * 2), token))) return;
      }

      if (!continuous) break;
      const nextId = findNextId(id);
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
  }, [continuous, currentId, findNextId, markVisited, mode, pauseSeconds, playClip, repeatCount, stopPlayback, vocabulary.length, waitWithCountdown, weakIds.length, withExample]);

  const jumpTo = useCallback(
    (id: number) => {
      const safeId = Math.min(vocabulary.length || 20, Math.max(1, id || 1));
      stopPlayback();
      setCurrentId(safeId);
      setStartInput(String(safeId));
      setAnswer("");
      setFeedback(null);
      setRevealed(false);
      setShowLibrary(false);
    },
    [stopPlayback, vocabulary.length],
  );

  const checkAnswer = useCallback(() => {
    if (!answer.trim()) return;
    const correct = normalizeAnswer(answer) === normalizeAnswer(activeWord.word);
    setFeedback(correct ? "correct" : "incorrect");
    setRevealed(true);
    if (!correct) {
      setWeakIds((previous) => (previous.includes(activeWord.id) ? previous : [...previous, activeWord.id]));
    }
  }, [activeWord.id, activeWord.word, answer]);

  const toggleWeak = useCallback(() => {
    setWeakIds((previous) =>
      previous.includes(activeWord.id)
        ? previous.filter((id) => id !== activeWord.id)
        : [...previous, activeWord.id],
    );
  }, [activeWord.id]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";
      if (event.code === "Space" && !typing) {
        event.preventDefault();
        if (isPlaying) stopPlayback();
        else void runSession();
      }
      if (!typing && event.key === "ArrowLeft") jumpTo(currentId - 1);
      if (!typing && event.key === "ArrowRight") jumpTo(currentId + 1);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [currentId, isPlaying, jumpTo, runSession, stopPlayback]);

  const modeName = mode === "sequential" ? "顺序" : mode === "random" ? "随机" : "错词";
  const statusText = phase === "write" || phase === "sentencePause"
    ? `${phaseLabels[phase]} · ${countdown ?? 0}s`
    : phaseLabels[phase];

  return (
    <main className="app-shell">
      {(!hydrated || (vocabulary.length === 0 && !dataError)) && (
        <div className="boot-screen" role="status" aria-live="polite">
          <div className="boot-mark" aria-hidden="true"><span /><span /><span /></div>
          <strong>播放器准备中</strong>
          <p>正在连接本地词库与音频，请稍候…</p>
        </div>
      )}
      <aside className="side-panel">
        <div>
          <p className="eyebrow">TOEFL · LISTENING LAB</p>
          <h1>声词</h1>
          <p className="brand-note">把高频词真正听进耳朵里</p>
        </div>

        <nav className="topic-nav" aria-label="词汇分类">
          <button className="topic-item active" type="button">
            <span>01</span><span>工作场合</span><b>20</b>
          </button>
          <button className="topic-item" type="button" disabled>
            <span>02</span><span>更多话题</span><b>待扩展</b>
          </button>
        </nav>

        <button className="weak-shortcut" type="button" onClick={() => setMode("weak")}>
          <span>★</span>
          <span><b>错词复习</b><small>自动收录拼错的词</small></span>
          <strong>{weakIds.length}</strong>
        </button>

        <div className="prototype-stamp">
          <span>试听原型</span>
          <strong>{visitedIds.length} / 20</strong>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="breadcrumb">工作场合 · {modeName}听写</p>
            <h2>今天从哪个词开始？</h2>
          </div>
          <div className="header-actions">
            <button type="button" onClick={() => setShowLibrary(true)}>词库 <span>20</span></button>
            <div className="progress-pill">已练习 {visitedIds.length} 个</div>
          </div>
        </header>

        <section className="control-strip" aria-label="听写设置">
          <label className="number-control">
            <span>起始编号</span>
            <div>
              <button type="button" onClick={() => jumpTo(currentId - 1)} aria-label="上一个单词">−</button>
              <input
                type="number"
                min="1"
                max="20"
                value={startInput}
                onChange={(event) => setStartInput(event.target.value)}
                onBlur={() => jumpTo(Number(startInput))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") jumpTo(Number(startInput));
                }}
                aria-label="起始编号"
              />
              <button type="button" onClick={() => jumpTo(currentId + 1)} aria-label="下一个单词">＋</button>
            </div>
          </label>

          <div className="mode-control">
            <span>播放顺序</span>
            <div role="group" aria-label="播放顺序">
              {(["sequential", "random", "weak"] as SessionMode[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={mode === item ? "active" : ""}
                  onClick={() => {
                    stopPlayback();
                    setMode(item);
                  }}
                >
                  {item === "sequential" ? "顺序" : item === "random" ? "随机" : `错词 ${weakIds.length}`}
                </button>
              ))}
            </div>
          </div>

          <button
            className={`toggle-row ${withExample ? "active" : ""}`}
            type="button"
            role="switch"
            aria-checked={withExample}
            onClick={() => setWithExample((value) => !value)}
          >
            <span><b>听写例句</b><small>单词后播放托福语境例句</small></span>
            <i aria-hidden="true" />
          </button>

          <button className="setting-copy" type="button" onClick={() => setShowSettings((value) => !value)}>
            <span>听写节奏</span>
            <strong>{repeatCount} 遍 · 停顿 {pauseSeconds}s · {playbackRate}×</strong>
            <em>{showSettings ? "收起" : "调整"}</em>
          </button>
        </section>

        {showSettings && (
          <section className="settings-panel" aria-label="详细听写设置">
            <SettingGroup label="单词重复" values={[1, 2, 3]} value={repeatCount} suffix="遍" onChange={setRepeatCount} />
            <SettingGroup label="书写停顿" values={[3, 5, 8]} value={pauseSeconds} suffix="秒" onChange={setPauseSeconds} />
            <SettingGroup label="播放速度" values={[0.8, 1, 1.15]} value={playbackRate} suffix="×" onChange={setPlaybackRate} />
            <button
              className={`compact-check ${continuous ? "active" : ""}`}
              type="button"
              role="switch"
              aria-checked={continuous}
              onClick={() => setContinuous((value) => !value)}
            >
              <i aria-hidden="true">{continuous ? "✓" : ""}</i>
              <span><b>连续播放</b><small>停顿结束后自动进入下一个词</small></span>
            </button>
          </section>
        )}

        <section className={`dictation-card phase-${phase}`} aria-live="polite">
          <div className="word-index">{String(activeWord.id).padStart(3, "0")}</div>
          <button className={`star-button ${isWeak ? "active" : ""}`} type="button" onClick={toggleWeak} aria-label={isWeak ? "移出错词集" : "加入错词集"}>★</button>
          <div className="sound-rings" aria-hidden="true"><span /><span /><span /></div>
          <p className="listen-prompt">{statusText}</p>
          <button
            className={`play-button ${isPlaying ? "playing" : ""}`}
            type="button"
            onClick={() => (isPlaying ? stopPlayback() : void runSession())}
            aria-label={isPlaying ? "停止听写" : "开始听写"}
          >
            <span>{isPlaying ? "■" : "▶"}</span>
          </button>
          <p className="mode-caption">{withExample ? "单词 + 例句" : "纯单词"} · {repeatCount} 遍 · {modeName}模式</p>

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
        </section>

        <section className={`answer-panel ${revealed ? "revealed" : ""}`}>
          {revealed ? (
            <>
              <div className="answer-word">
                <span>{feedback === "correct" ? "✓ 拼写正确" : "答案"}</span>
                <h3>{activeWord.word}</h3>
                <p>{activeWord.ipa} <small>美音参考</small></p>
              </div>
              <div className="answer-details">
                <strong>{activeWord.meaning}</strong>
                <p>{activeWord.definition}</p>
                <blockquote>{activeWord.example}</blockquote>
              </div>
              <button className="next-button" type="button" onClick={() => jumpTo(currentId + 1)}>下一个 →</button>
            </>
          ) : (
            <>
              <div><p>答案保持隐藏</p><span>输入拼写并按 Enter 检查，或直接显示答案</span></div>
              <button type="button" onClick={() => setRevealed(true)}>显示答案</button>
            </>
          )}
        </section>

        <footer className="keyboard-help"><span>Space 开始 / 停止</span><span>← → 切换词条</span><span>Enter 检查拼写</span></footer>
      </section>

      {showLibrary && (
        <div className="library-backdrop">
          <button className="backdrop-dismiss" type="button" aria-label="关闭词库" onClick={() => setShowLibrary(false)} />
          <section className="library-panel" role="dialog" aria-modal="true" aria-label="前 20 词词库">
            <header>
              <div><p className="eyebrow">PROTOTYPE LIBRARY</p><h2>前 20 词</h2></div>
              <button type="button" onClick={() => setShowLibrary(false)} aria-label="关闭词库">×</button>
            </header>
            <input className="library-search" value={librarySearch} onChange={(event) => setLibrarySearch(event.target.value)} placeholder="搜索编号、单词或中文释义" aria-label="搜索词库" />
            <div className="word-list">
              {filteredWords.map((item) => (
                <button key={item.id} className={item.id === currentId ? "active" : ""} type="button" onClick={() => jumpTo(item.id)}>
                  <span>{String(item.id).padStart(2, "0")}</span>
                  <span><b>{item.word}</b><small>{item.meaning}</small></span>
                  <em>{weakIds.includes(item.id) ? "★" : ""}</em>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function SettingGroup<T extends number>({
  label,
  values,
  value,
  suffix,
  onChange,
}: {
  label: string;
  values: T[];
  value: T;
  suffix: string;
  onChange: (value: T) => void;
}) {
  return (
    <div className="setting-group">
      <span>{label}</span>
      <div>
        {values.map((item) => (
          <button key={item} type="button" className={value === item ? "active" : ""} onClick={() => onChange(item)}>{item}{suffix}</button>
        ))}
      </div>
    </div>
  );
}
