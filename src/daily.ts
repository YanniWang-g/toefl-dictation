/**
 * 每日学习记录。
 *
 * 与逐词统计（stats.ts）分开：那边回答「这个词掌握得怎样」，这边回答
 * 「今天练了多少、最近有没有进步」。两者读写频率与生命周期都不同，
 * 混在一起会让任何一次作答都要重写整份记录。
 */
import type { DailyRecord } from "./types";

/** 保留窗口。约 400 天 × ~100 字节 ≈ 40 KB，远低于 localStorage 配额。 */
export const MAX_DAYS = 400;

/** 用本地时区切日，不能用 toISOString——那是 UTC，晚上练的会被算到第二天。 */
export function todayKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function emptyRecord(date: string): DailyRecord {
  return {
    date,
    dictWord: 0,
    dictSentence: 0,
    dictCorrect: 0,
    studyWord: 0,
    shadowWord: 0,
    shadowSentence: 0,
    shadowSum: 0,
    shadowCount: 0,
  };
}

export type DailyEvent =
  | { kind: "dictWord"; correct: boolean }
  | { kind: "dictSentence"; correct: boolean }
  | { kind: "studyWord" }
  | { kind: "shadowWord"; score: number | null }
  | { kind: "shadowSentence"; score: number | null };

/**
 * 记一笔。返回新数组，不改原对象。
 *
 * 跟读没拿到分数（没听清、浏览器不支持识别）时 score 传 null：次数照记，
 * 但不进平均分，否则会把均分往下拽出一个假的下降趋势。
 */
export function recordDaily(
  records: DailyRecord[],
  event: DailyEvent,
  now: Date = new Date(),
): DailyRecord[] {
  const date = todayKey(now);
  const index = records.findIndex((record) => record.date === date);
  const current = index >= 0 ? { ...records[index] } : emptyRecord(date);

  switch (event.kind) {
    case "dictWord":
      current.dictWord += 1;
      if (event.correct) current.dictCorrect += 1;
      break;
    case "dictSentence":
      current.dictSentence += 1;
      break;
    case "studyWord":
      current.studyWord += 1;
      break;
    case "shadowWord":
    case "shadowSentence":
      if (event.kind === "shadowWord") current.shadowWord += 1;
      else current.shadowSentence += 1;
      if (event.score !== null) {
        current.shadowSum += event.score;
        current.shadowCount += 1;
      }
      break;
  }

  const next = index >= 0 ? records.map((r, i) => (i === index ? current : r)) : [...records, current];
  next.sort((a, b) => a.date.localeCompare(b.date));
  return next.slice(-MAX_DAYS);
}

export function findRecord(records: DailyRecord[], date: string): DailyRecord {
  return records.find((record) => record.date === date) ?? emptyRecord(date);
}

export function averageShadowScore(record: DailyRecord): number | null {
  return record.shadowCount === 0 ? null : record.shadowSum / record.shadowCount;
}

export function totalPractice(record: DailyRecord): number {
  return (
    record.dictWord +
    record.dictSentence +
    record.studyWord +
    record.shadowWord +
    record.shadowSentence
  );
}

/**
 * 取最近 n 天的连续序列，中间没练的日子补空记录。
 * 折线图需要等距的时间轴，缺口不能靠跳过来省事。
 */
export function recentDays(
  records: DailyRecord[],
  days: number,
  now: Date = new Date(),
): DailyRecord[] {
  const byDate = new Map(records.map((record) => [record.date, record]));
  const series: DailyRecord[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = todayKey(day);
    series.push(byDate.get(key) ?? emptyRecord(key));
  }
  return series;
}

export type DailyTotals = {
  activeDays: number;
  dictWord: number;
  dictSentence: number;
  dictCorrect: number;
  studyWord: number;
  shadowWord: number;
  shadowSentence: number;
  shadowAverage: number | null;
};

export function summarize(records: DailyRecord[]): DailyTotals {
  const totals: DailyTotals = {
    activeDays: 0,
    dictWord: 0,
    dictSentence: 0,
    dictCorrect: 0,
    studyWord: 0,
    shadowWord: 0,
    shadowSentence: 0,
    shadowAverage: null,
  };
  let sum = 0;
  let count = 0;
  for (const record of records) {
    if (totalPractice(record) > 0) totals.activeDays += 1;
    totals.dictWord += record.dictWord;
    totals.dictSentence += record.dictSentence;
    totals.dictCorrect += record.dictCorrect;
    totals.studyWord += record.studyWord;
    totals.shadowWord += record.shadowWord;
    totals.shadowSentence += record.shadowSentence;
    sum += record.shadowSum;
    count += record.shadowCount;
  }
  totals.shadowAverage = count === 0 ? null : sum / count;
  return totals;
}

export function sanitizeDaily(value: unknown): DailyRecord[] {
  if (!Array.isArray(value)) return [];
  const clean: DailyRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)) continue;
    const num = (key: string) =>
      typeof record[key] === "number" && Number.isFinite(record[key] as number)
        ? Math.max(0, Math.trunc(record[key] as number))
        : 0;
    clean.push({
      date: record.date,
      dictWord: num("dictWord"),
      dictSentence: num("dictSentence"),
      dictCorrect: num("dictCorrect"),
      studyWord: num("studyWord"),
      shadowWord: num("shadowWord"),
      shadowSentence: num("shadowSentence"),
      shadowSum: num("shadowSum"),
      shadowCount: num("shadowCount"),
    });
  }
  clean.sort((a, b) => a.date.localeCompare(b.date));
  return clean.slice(-MAX_DAYS);
}
