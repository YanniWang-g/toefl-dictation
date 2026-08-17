// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_STATE,
  STATE_KEY,
  buildExport,
  mergeStats,
  parseImport,
  readPersistedState,
  readStats,
  sanitizeStats,
  writePersistedState,
  writeStats,
} from "../src/storage";
import { recordAttempt } from "../src/stats";
import type { StatsMap } from "../src/types";

const LEGACY_KEY = "toefl-dictation-state-v1";

beforeEach(() => {
  localStorage.clear();
});

describe("v1 migration", () => {
  it("carries every legacy setting across", () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({
        currentId: 7,
        weakIds: [3, 9],
        visitedIds: [1, 2, 3],
        withExample: true,
        repeatCount: 3,
        pauseSeconds: 8,
        playbackRate: 1.15,
        continuous: false,
        mode: "sequential",
      }),
    );

    const state = readPersistedState();
    expect(state.currentId).toBe(7);
    expect(state.weakIds).toEqual([3, 9]);
    expect(state.visitedIds).toEqual([1, 2, 3]);
    expect(state.withExample).toBe(true);
    expect(state.repeatCount).toBe(3);
    expect(state.pauseSeconds).toBe(8);
    expect(state.playbackRate).toBe(1.15);
    expect(state.continuous).toBe(false);
  });

  it("maps legacy weak mode onto the starred range filter", () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ mode: "weak", weakIds: [5] }));
    const state = readPersistedState();
    expect(state.order).toBe("sequential");
    expect(state.range.stat).toBe("starred");
    expect(state.weakIds).toEqual([5]);
  });

  it("maps legacy random mode onto the random order", () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ mode: "random" }));
    expect(readPersistedState().order).toBe("random");
  });

  it("keeps the v1 payload in place as a rollback escape hatch", () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ currentId: 4 }));
    readPersistedState();
    expect(localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it("never invents stats from the legacy weak list", () => {
    // 凭空写入 incorrect 会永久污染错误率排序和所有正确率数字
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ weakIds: [1, 2, 3] }));
    readPersistedState();
    expect(readStats()).toEqual({});
  });
});

describe("persisted state", () => {
  it("round-trips through localStorage", () => {
    const state = { ...DEFAULT_STATE, currentId: 512, order: "random" as const };
    writePersistedState(state);
    expect(readPersistedState().currentId).toBe(512);
    expect(readPersistedState().order).toBe("random");
  });

  it("clamps a restored id to the real vocabulary size", () => {
    writePersistedState({ ...DEFAULT_STATE, currentId: 99999 });
    expect(readPersistedState().currentId).toBe(800);
    writePersistedState({ ...DEFAULT_STATE, currentId: -4 });
    expect(readPersistedState().currentId).toBe(1);
  });

  it("does not snap a high id back to the old 20-word ceiling", () => {
    writePersistedState({ ...DEFAULT_STATE, currentId: 300 });
    expect(readPersistedState().currentId).toBe(300);
  });

  it("falls back to defaults on corrupt json", () => {
    localStorage.setItem(STATE_KEY, "{not json");
    expect(readPersistedState()).toEqual(DEFAULT_STATE);
  });

  it("defaults to waiting for an answer", () => {
    // 未作答记为错误, 所以默认必须等作答, 否则通听一遍会把正确率刷成 0
    expect(DEFAULT_STATE.waitForAnswer).toBe(true);
  });
});

describe("sanitizeStats", () => {
  it("drops out-of-range and malformed entries", () => {
    const cleaned = sanitizeStats({
      "1": { w: { c: 2, i: 1 }, t: 5, r: 1 },
      "0": { w: { c: 1, i: 0 }, t: 1, r: 1 },
      "9999": { w: { c: 1, i: 0 }, t: 1, r: 1 },
      abc: { w: { c: 1, i: 0 }, t: 1, r: 1 },
      "2": { nope: true },
    });
    expect(Object.keys(cleaned)).toEqual(["1"]);
  });

  it("returns an empty map for junk input", () => {
    expect(sanitizeStats(null)).toEqual({});
    expect(sanitizeStats("nope")).toEqual({});
  });
});

describe("stats persistence", () => {
  it("round-trips a recorded attempt", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 42, "word", true, 1000);
    stats = recordAttempt(stats, 42, "word", false, 2000);
    writeStats(stats);
    const restored = readStats();
    expect(restored["42"].w).toEqual({ c: 1, i: 1 });
  });

  it("stays far below the localStorage quota at full scale", () => {
    let stats: StatsMap = {};
    for (let id = 1; id <= 800; id += 1) {
      stats = recordAttempt(stats, id, "word", id % 2 === 0, 1786000000000);
      stats = recordAttempt(stats, id, "sentence", true, 1786000000000, 0.93);
    }
    // localStorage 按 UTF-16 计量, ASCII 内容翻倍
    const bytes = JSON.stringify({ version: 1, items: stats }).length * 2;
    expect(bytes).toBeLessThan(500_000);
  });
});

describe("export and import", () => {
  it("round-trips through the export envelope", () => {
    const stats = recordAttempt({}, 5, "word", true, 1234);
    const text = JSON.stringify(buildExport(stats, [5], [5]));
    const result = parseImport(text);
    expect(result.itemCount).toBe(1);
    expect(result.stats["5"].w.c).toBe(1);
    expect(result.weakIds).toEqual([5]);
  });

  it("rejects a file from another app", () => {
    expect(() => parseImport(JSON.stringify({ app: "something-else" }))).toThrow();
  });

  it("rejects a newer format version", () => {
    expect(() =>
      parseImport(
        JSON.stringify({ app: "toefl-dictation", kind: "stats", version: 99, stats: {} }),
      ),
    ).toThrow();
  });

  it("merges counters instead of overwriting them", () => {
    const local = recordAttempt({}, 1, "word", true, 100);
    const remote = recordAttempt({}, 1, "word", false, 200);
    const merged = mergeStats(local, remote);
    expect(merged["1"].w).toEqual({ c: 1, i: 1 });
    expect(merged["1"].t).toBe(200);
  });

  it("keeps entries that exist on only one side", () => {
    const merged = mergeStats(
      recordAttempt({}, 1, "word", true, 100),
      recordAttempt({}, 2, "word", true, 100),
    );
    expect(Object.keys(merged).sort()).toEqual(["1", "2"]);
  });
});
