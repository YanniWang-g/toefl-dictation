import { TOTAL_WORDS } from "./topics";
import { sanitizeDaily } from "./daily";
import type {
  Activity,
  DailyRecord,
  Order,
  RangeFilter,
  SentenceMode,
  StatsMap,
} from "./types";

const LEGACY_KEY = "toefl-dictation-state-v1";
export const STATE_KEY = "toefl-dictation-state-v2";
export const STATS_KEY = "toefl-dictation-stats-v1";
export const DAILY_KEY = "toefl-dictation-daily-v1";

/**
 * 设置与统计分成两个 key 存。
 *
 * 设置的写入 effect 每按一次方向键就会触发，没必要每次都把几十 KB 的统计
 * 重新序列化一遍。拆开之后统计损坏也可以单独丢弃而不牵连设置，导出/导入
 * 也只需要碰一个 key。
 */
export type PersistedState = {
  version: 2;
  activity: Activity;
  currentId: number;
  weakIds: number[];
  visitedIds: number[];
  withExample: boolean;
  repeatCount: number;
  pauseSeconds: number;
  playbackRate: number;
  continuous: boolean;
  order: Order;
  range: RangeFilter;
  sentenceMode: SentenceMode;
  sentencePass: number;
  waitForAnswer: boolean;
  studyAutoAdvance: boolean;
  studyPauseSeconds: number;
  /** 跟读练习开关。默认关闭：它要用麦克风，不该在用户没要求时就索权。 */
  shadowing: boolean;
};

export const DEFAULT_STATE: PersistedState = {
  version: 2,
  // 默认仍是听写，老用户升级后打开毫无变化
  activity: "dictation",
  currentId: 1,
  weakIds: [],
  visitedIds: [],
  withExample: false,
  repeatCount: 2,
  pauseSeconds: 5,
  playbackRate: 1,
  continuous: true,
  order: "sequential",
  range: { topic: "all", stat: "all", sort: "id" },
  sentenceMode: "listen",
  sentencePass: 0.9,
  // 未作答按错误计入，所以默认等用户提交后再继续，避免通听一遍就把
  // 正确率刷成 0。想纯听力过一遍时可以在设置里关掉。
  waitForAnswer: true,
  studyAutoAdvance: true,
  studyPauseSeconds: 2,
  shadowing: false,
};

type LegacyState = {
  currentId?: number;
  weakIds?: number[];
  visitedIds?: number[];
  withExample?: boolean;
  repeatCount?: number;
  pauseSeconds?: number;
  playbackRate?: number;
  continuous?: boolean;
  mode?: "sequential" | "random" | "weak";
};

function clampId(value: unknown): number {
  const id = typeof value === "number" ? value : 1;
  return Math.min(TOTAL_WORDS, Math.max(1, Math.trunc(id) || 1));
}

function numberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is number =>
      typeof item === "number" && Number.isInteger(item) && item >= 1 && item <= TOTAL_WORDS,
  );
}

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** localStorage 在无痕模式或配额超限时会抛异常，不能让它掀翻整个应用。 */
function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存不下就算了，本轮练习仍然可用
  }
}

export function readPersistedState(): PersistedState {
  const stored = readJson(STATE_KEY) as Partial<PersistedState> | null;
  if (stored && stored.version === 2) {
    return {
      ...DEFAULT_STATE,
      ...stored,
      // 值域收窄，避免被改坏的存档把界面卡在一个不存在的模式上
      activity: stored.activity === "study" ? "study" : "dictation",
      currentId: clampId(stored.currentId),
      weakIds: numberArray(stored.weakIds),
      visitedIds: numberArray(stored.visitedIds),
      range: { ...DEFAULT_STATE.range, ...(stored.range ?? {}) },
    };
  }

  const legacy = readJson(LEGACY_KEY) as LegacyState | null;
  if (legacy) {
    // v1 只有 mode 一个维度，把它拆到 order 与 range 上，意图保持不变。
    // v1 的 key 刻意不删：留一个版本作为回滚退路。
    return {
      ...DEFAULT_STATE,
      currentId: clampId(legacy.currentId),
      weakIds: numberArray(legacy.weakIds),
      visitedIds: numberArray(legacy.visitedIds),
      withExample: legacy.withExample ?? DEFAULT_STATE.withExample,
      repeatCount: legacy.repeatCount ?? DEFAULT_STATE.repeatCount,
      pauseSeconds: legacy.pauseSeconds ?? DEFAULT_STATE.pauseSeconds,
      playbackRate: legacy.playbackRate ?? DEFAULT_STATE.playbackRate,
      continuous: legacy.continuous ?? DEFAULT_STATE.continuous,
      order: legacy.mode === "random" ? "random" : "sequential",
      range: {
        topic: "all",
        stat: legacy.mode === "weak" ? "starred" : "all",
        sort: "id",
      },
    };
  }

  return { ...DEFAULT_STATE };
}

export function writePersistedState(state: PersistedState): void {
  writeJson(STATE_KEY, state);
}

export function readStats(): StatsMap {
  const raw = readJson(STATS_KEY) as { items?: unknown } | null;
  return sanitizeStats(raw?.items);
}

export function writeStats(stats: StatsMap): void {
  writeJson(STATS_KEY, { version: 1, updatedAt: Date.now(), items: stats });
}

/**
 * 每日记录单独一个 key。它每天只增长一条，而逐词统计每次作答都要重写，
 * 放在一起会让任何一次作答都连带写入整份学习记录。
 */
export function readDaily(): DailyRecord[] {
  const raw = readJson(DAILY_KEY) as { days?: unknown } | null;
  return sanitizeDaily(raw?.days);
}

export function writeDaily(days: DailyRecord[]): void {
  writeJson(DAILY_KEY, { version: 1, updatedAt: Date.now(), days });
}

export function clearDaily(): void {
  try {
    window.localStorage.removeItem(DAILY_KEY);
  } catch {
    // 忽略：内存里的状态已经被重置
  }
}

/**
 * 只接受 1..TOTAL_WORDS 的数字字符串键与形状合法的计数，其余一律丢弃。
 * 导入的文件可能来自旧版本或被手工改过。
 */
export function sanitizeStats(value: unknown): StatsMap {
  if (!value || typeof value !== "object") return {};
  const result: StatsMap = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id < 1 || id > TOTAL_WORDS) continue;
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const word = item.w as Record<string, unknown> | undefined;
    if (!word || typeof word.c !== "number" || typeof word.i !== "number") continue;

    const sentence = item.s as Record<string, unknown> | undefined;
    result[key] = {
      w: { c: Math.max(0, Math.trunc(word.c)), i: Math.max(0, Math.trunc(word.i)) },
      s:
        sentence && typeof sentence.c === "number" && typeof sentence.i === "number"
          ? {
              c: Math.max(0, Math.trunc(sentence.c)),
              i: Math.max(0, Math.trunc(sentence.i)),
            }
          : undefined,
      t: typeof item.t === "number" ? item.t : 0,
      r: item.r === 1 ? 1 : 0,
      sr: item.sr === 1 ? 1 : item.sr === 0 ? 0 : undefined,
      sa: typeof item.sa === "number" ? item.sa : undefined,
    };
  }
  return result;
}

export type StatsExport = {
  app: "toefl-dictation";
  kind: "stats";
  version: 1;
  exportedAt: string;
  totalWords: number;
  stats: StatsMap;
  weakIds: number[];
  visitedIds: number[];
};

export function buildExport(
  stats: StatsMap,
  weakIds: number[],
  visitedIds: number[],
): StatsExport {
  return {
    app: "toefl-dictation",
    kind: "stats",
    version: 1,
    exportedAt: new Date().toISOString(),
    totalWords: TOTAL_WORDS,
    stats,
    weakIds,
    visitedIds,
  };
}

export type ImportResult = {
  stats: StatsMap;
  weakIds: number[];
  visitedIds: number[];
  itemCount: number;
};

/** 合并时计数相加、时间取较新、收藏取并集；换设备通常两边都练过一些。 */
export function mergeStats(base: StatsMap, incoming: StatsMap): StatsMap {
  const merged: StatsMap = { ...base };
  for (const [key, entry] of Object.entries(incoming)) {
    const existing = merged[key];
    if (!existing) {
      merged[key] = entry;
      continue;
    }
    const newer = entry.t >= existing.t ? entry : existing;
    merged[key] = {
      w: { c: existing.w.c + entry.w.c, i: existing.w.i + entry.w.i },
      s:
        existing.s || entry.s
          ? {
              c: (existing.s?.c ?? 0) + (entry.s?.c ?? 0),
              i: (existing.s?.i ?? 0) + (entry.s?.i ?? 0),
            }
          : undefined,
      t: Math.max(existing.t, entry.t),
      r: newer.r,
      sr: newer.sr,
      sa: newer.sa,
    };
  }
  return merged;
}

export function parseImport(text: string): ImportResult {
  const parsed = JSON.parse(text) as Partial<StatsExport>;
  if (parsed.app !== "toefl-dictation" || parsed.kind !== "stats") {
    throw new Error("这不是听写统计的备份文件");
  }
  if (typeof parsed.version !== "number" || parsed.version > 1) {
    throw new Error("备份文件来自更新的版本，请先升级应用");
  }
  const stats = sanitizeStats(parsed.stats);
  return {
    stats,
    weakIds: numberArray(parsed.weakIds),
    visitedIds: numberArray(parsed.visitedIds),
    itemCount: Object.keys(stats).length,
  };
}

export function clearStats(): void {
  try {
    window.localStorage.removeItem(STATS_KEY);
  } catch {
    // 忽略：清不掉也不影响内存里的状态已被重置
  }
}
