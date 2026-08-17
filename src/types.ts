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
  | "complete"
  | "error";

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
};

/**
 * 以字符串为键。JSON.parse 回来的对象键必然是字符串，在 strict 模式下
 * 统一成字符串可以避免一整类往返类型 bug。
 */
export type StatsMap = Record<string, ItemStat>;
