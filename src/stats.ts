import { TOPICS, type TopicMeta, topicOfId } from "./topics";
import type { ItemStat, StatsMap } from "./types";

export type AttemptKind = "word" | "sentence";

const emptyCounter = () => ({ c: 0, i: 0 });

/**
 * 累加一次作答。
 *
 * 单词与例句分别计数：两者测的是不同能力（正字法 vs 连读解析与虚词），
 * 合并后「只练错词」会因为错误的理由选中——拼写完美却因为例句漏了一个 the
 * 而被反复重练。而且例句听写默认关闭，样本会稀疏得多，合并会让稀疏信号
 * 淹没稠密信号。
 */
export function recordAttempt(
  stats: StatsMap,
  id: number,
  kind: AttemptKind,
  correct: boolean,
  at: number,
  accuracy?: number,
): StatsMap {
  const key = String(id);
  const previous = stats[key];
  const next: ItemStat = previous
    ? { ...previous, w: { ...previous.w }, s: previous.s ? { ...previous.s } : undefined }
    : { w: emptyCounter(), t: at, r: correct ? 1 : 0 };

  const bucket = kind === "word" ? next.w : (next.s ??= emptyCounter());
  if (correct) bucket.c += 1;
  else bucket.i += 1;

  next.t = at;
  if (kind === "word") {
    next.r = correct ? 1 : 0;
  } else {
    next.sr = correct ? 1 : 0;
    if (accuracy !== undefined) next.sa = Math.round(accuracy * 100) / 100;
  }

  return { ...stats, [key]: next };
}

export function attemptsOf(stat: ItemStat | undefined): number {
  if (!stat) return 0;
  return stat.w.c + stat.w.i + (stat.s ? stat.s.c + stat.s.i : 0);
}

export function wordAttemptsOf(stat: ItemStat | undefined): number {
  return stat ? stat.w.c + stat.w.i : 0;
}

/** 未作答过的词返回 null，界面上显示「未测」而不是 0%。 */
export function accuracyOf(stat: ItemStat | undefined): number | null {
  const attempts = wordAttemptsOf(stat);
  if (!stat || attempts === 0) return null;
  return stat.w.c / attempts;
}

export function errorRateOf(stat: ItemStat | undefined): number {
  const accuracy = accuracyOf(stat);
  // 没练过的排在中间：既不该被当作全对，也不该被当作全错
  return accuracy === null ? 0.5 : 1 - accuracy;
}

export type TopicProgress = {
  topic: TopicMeta;
  total: number;
  attempted: number;
  correct: number;
  incorrect: number;
};

export function topicProgress(stats: StatsMap, totalWords: number): TopicProgress[] {
  const byKey = new Map<string, TopicProgress>();
  for (const topic of TOPICS) {
    byKey.set(topic.key, {
      topic,
      total: topic.endId - topic.startId + 1,
      attempted: 0,
      correct: 0,
      incorrect: 0,
    });
  }

  for (const [key, stat] of Object.entries(stats)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < 1 || id > totalWords) continue;
    const progress = byKey.get(topicOfId(id).key);
    if (!progress) continue;
    if (wordAttemptsOf(stat) > 0) progress.attempted += 1;
    progress.correct += stat.w.c;
    progress.incorrect += stat.w.i;
  }

  return TOPICS.map((topic) => byKey.get(topic.key)!);
}

export type OverallProgress = {
  attempted: number;
  correct: number;
  incorrect: number;
  accuracy: number | null;
};

export function overallProgress(stats: StatsMap, totalWords: number): OverallProgress {
  let attempted = 0;
  let correct = 0;
  let incorrect = 0;
  for (const [key, stat] of Object.entries(stats)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < 1 || id > totalWords) continue;
    if (wordAttemptsOf(stat) > 0) attempted += 1;
    correct += stat.w.c;
    incorrect += stat.w.i;
  }
  const total = correct + incorrect;
  return {
    attempted,
    correct,
    incorrect,
    accuracy: total === 0 ? null : correct / total,
  };
}

/** 有过错误记录的词 id，用作「错过的词」练习范围。 */
export function wrongIds(stats: StatsMap, totalWords: number): number[] {
  const ids: number[] = [];
  for (const [key, stat] of Object.entries(stats)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < 1 || id > totalWords) continue;
    if (stat.w.i > 0) ids.push(id);
  }
  return ids.sort((a, b) => a - b);
}

export function formatPercent(value: number | null): string {
  return value === null ? "未测" : `${Math.round(value * 100)}%`;
}
