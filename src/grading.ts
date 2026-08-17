/**
 * 听写判分。
 *
 * 单词用归一化后的精确匹配；例句是 12–20 词的托福散文，精确匹配会得到接近
 * 100% 的错误率，统计毫无意义，所以用词级对齐算准确率并给出逐词 diff。
 */

/** 数字与其常见读法的对应，用于让 "20" 和 "twenty" 互相匹配。 */
const SMALL_NUMBERS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

/** 把 0–99 的整数转成英文读法，覆盖例句里绝大多数数字。 */
function spellSmallNumber(value: number): string | null {
  if (!Number.isInteger(value) || value < 0) return null;
  if (value < 20) return SMALL_NUMBERS[value];
  if (value < 100) {
    const tens = TENS[Math.floor(value / 10)];
    const unit = value % 10;
    return unit === 0 ? tens : `${tens} ${SMALL_NUMBERS[unit]}`;
  }
  if (value === 100) return "one hundred";
  return null;
}

/**
 * 词级归一化：去变音符、连字符与连接号转空格、去首尾标点、转小写。
 *
 * 连字符必须转空格，否则 `short-term memory` 打成 `short term memory` 会判错，
 * 而听写测的是听力不是标点。
 */
export function normalizeWord(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‐-―\-_/]/g, " ")
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}'\s%$.]/gu, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** 单词判分：归一化后精确匹配。 */
export function isWordCorrect(input: string, target: string): boolean {
  return normalizeWord(input) === normalizeWord(target);
}

/** 切成词元，并把纯数字词展开成读法，让 "20" 与 "twenty" 判为同一个词。 */
export function tokenize(value: string): string[] {
  return normalizeWord(value)
    .split(" ")
    .map((token) => token.replace(/^[.'%$]+|[.'%$]+$/g, ""))
    .filter(Boolean);
}

/**
 * 一个词元的所有可接受写法。
 *
 * 例句音频由 TTS 朗读原文合成，用户写下的是听到的读法，因此 "20" 与
 * "twenty" 必须互认。数字形式不去猜是年份还是数量——两种写法都接受即可，
 * 比在数据里改写 94 条例句安全得多。
 */
function variantsOf(token: string): Set<string> {
  const variants = new Set([token]);
  if (/^\d+$/.test(token)) {
    const spelled = spellSmallNumber(Number(token));
    if (spelled) {
      variants.add(spelled);
      variants.add(spelled.replace(/ /g, ""));
      variants.add(spelled.replace(/ /g, "-"));
    }
  }
  return variants;
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const left = variantsOf(a);
  for (const variant of variantsOf(b)) {
    if (left.has(variant)) return true;
  }
  return false;
}

export type DiffState = "ok" | "wrong" | "missing" | "extra";
export type DiffToken = { token: string; state: DiffState };

export type SentenceGrade = {
  correct: boolean;
  accuracy: number;
  diff: DiffToken[];
};

/**
 * 词级 Levenshtein 对齐并回溯出逐词 diff。
 *
 * 例句最长 ~25 词，DP 表不超过 ~650 格，无需任何依赖。
 */
export function alignTokens(input: string[], target: string[]): DiffToken[] {
  const n = input.length;
  const m = target.length;
  const cost: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = 0; i <= n; i += 1) cost[i][0] = i;
  for (let j = 0; j <= m; j += 1) cost[0][j] = j;

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const substitution = cost[i - 1][j - 1] + (tokensMatch(input[i - 1], target[j - 1]) ? 0 : 1);
      cost[i][j] = Math.min(substitution, cost[i - 1][j] + 1, cost[i][j - 1] + 1);
    }
  }

  const diff: DiffToken[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const matched = tokensMatch(input[i - 1], target[j - 1]);
      if (cost[i][j] === cost[i - 1][j - 1] + (matched ? 0 : 1)) {
        diff.push({ token: target[j - 1], state: matched ? "ok" : "wrong" });
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (j > 0 && cost[i][j] === cost[i][j - 1] + 1) {
      // 目标里有、用户没写出来
      diff.push({ token: target[j - 1], state: "missing" });
      j -= 1;
      continue;
    }
    // 用户多写了一个词
    diff.push({ token: input[i - 1], state: "extra" });
    i -= 1;
  }

  return diff.reverse();
}

/**
 * 例句判分。
 *
 * accuracy = (目标词数 - 替换 - 遗漏) / 目标词数，多写的词不额外扣分
 * （已经通过挤占对齐位置间接反映了）。
 */
export function gradeSentence(
  input: string,
  target: string,
  threshold: number,
): SentenceGrade {
  const targetTokens = tokenize(target);
  const inputTokens = tokenize(input);

  if (targetTokens.length === 0) {
    return { correct: false, accuracy: 0, diff: [] };
  }

  const diff = alignTokens(inputTokens, targetTokens);
  const hit = diff.filter((entry) => entry.state === "ok").length;
  const accuracy = hit / targetTokens.length;

  return { correct: accuracy >= threshold, accuracy, diff };
}
