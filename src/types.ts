export type WordEntry = {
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

/**
 * 主活动模式。听写是考，学习是看和听。
 * 与「练习范围」正交：两种模式共用同一套话题与统计筛选。
 */
export type Activity = "dictation" | "study";

/** 遍历顺序。与「练习范围」正交：顺序管怎么走，范围管走哪些。 */
export type Order = "sequential" | "random";

/** 练习范围筛选。 */
export type RangeFilter = {
  /** 话题 key，"all" 表示不限。 */
  topic: string;
  /** 按统计结果筛选。 */
  stat: "all" | "unpracticed" | "wrong" | "starred";
  sort: "id" | "errorRate" | "leastRecent";
};

/** 例句环节：只听，还是要打字听写并计入统计。 */
export type SentenceMode = "listen" | "dictate";

export type Phase =
  | "ready"
  | "word"
  | "write"
  | "example"
  | "sentenceWrite"
  | "sentencePause"
  // 学习模式：朗读单词、朗读例句、看完等待推进
  | "studyWord"
  | "studyExample"
  | "studyPause"
  // 跟读：录音并评分
  | "shadowWord"
  | "shadowSentence"
  | "complete"
  | "error";

/** 音频片段类型，用于「再听一次」时知道该重放哪一段。 */
export type ClipKind = "word" | "example";

export type Counter = { c: number; i: number };

/**
 * 单条词目的统计。字段名压到最短：800 条要整体存进 localStorage，
 * 而 localStorage 按 UTF-16 计量，键名长度是实打实的开销。
 */
export type ItemStat = {
  /** 单词听写 */
  w: Counter;
  /** 例句听写，首次尝试前不存在 */
  s?: Counter;
  /** lastPracticedAt，epoch ms */
  t: number;
  /** 单词最近一次结果 */
  r: 0 | 1;
  /** 例句最近一次结果 */
  sr?: 0 | 1;
  /** 例句最近一次准确率 0..1 */
  sa?: number;
  /** 跟读：次数、最高分、最近一次分数。只存分数，不存录音。 */
  sh?: { n: number; best: number; last: number };
};

/**
 * 以字符串为键。JSON.parse 回来的对象键必然是字符串，在 strict 模式下
 * 统一成字符串可以避免一整类往返类型 bug。
 */
export type StatsMap = Record<string, ItemStat>;

/**
 * 每日学习记录。字段名保持可读——这份数据每天只有一条，
 * 不像逐词统计那样有 800 份，键名长度无关紧要。
 */
export type DailyRecord = {
  date: string;
  dictWord: number;
  dictSentence: number;
  dictCorrect: number;
  studyWord: number;
  shadowWord: number;
  shadowSentence: number;
  shadowSum: number;
  shadowCount: number;
};
