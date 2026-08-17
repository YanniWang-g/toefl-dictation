import { describe, expect, it } from "vitest";

import {
  accuracyOf,
  errorRateOf,
  formatPercent,
  overallProgress,
  recordAttempt,
  topicProgress,
  wrongIds,
} from "../src/stats";
import { TOPICS, TOTAL_WORDS } from "../src/topics";
import type { StatsMap } from "../src/types";

describe("recordAttempt", () => {
  it("counts word and sentence attempts separately", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 1, "word", true, 100);
    stats = recordAttempt(stats, 1, "sentence", false, 200, 0.4);
    expect(stats["1"].w).toEqual({ c: 1, i: 0 });
    expect(stats["1"].s).toEqual({ c: 0, i: 1 });
    expect(stats["1"].sa).toBe(0.4);
  });

  it("does not mutate the map it was given", () => {
    const before: StatsMap = {};
    const after = recordAttempt(before, 1, "word", true, 100);
    expect(before).toEqual({});
    expect(after["1"]).toBeDefined();
  });

  it("does not let a later attempt clobber an earlier count", () => {
    let stats: StatsMap = {};
    for (let i = 0; i < 5; i += 1) {
      stats = recordAttempt(stats, 3, "word", i % 2 === 0, 100 + i);
    }
    expect(stats["3"].w).toEqual({ c: 3, i: 2 });
    expect(stats["3"].t).toBe(104);
  });

  it("keeps a sentence attempt from creating word counts", () => {
    const stats = recordAttempt({}, 9, "sentence", true, 100, 1);
    expect(stats["9"].w).toEqual({ c: 0, i: 0 });
  });
});

describe("accuracy", () => {
  it("reports null rather than 0% for an untested word", () => {
    expect(accuracyOf(undefined)).toBeNull();
    expect(formatPercent(accuracyOf(undefined))).toBe("未测");
  });

  it("computes word accuracy", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 1, "word", true, 1);
    stats = recordAttempt(stats, 1, "word", true, 2);
    stats = recordAttempt(stats, 1, "word", false, 3);
    expect(accuracyOf(stats["1"])).toBeCloseTo(2 / 3);
  });

  it("sorts untested words between the strong and the weak", () => {
    const strong = recordAttempt({}, 1, "word", true, 1)["1"];
    const weak = recordAttempt({}, 2, "word", false, 1)["2"];
    expect(errorRateOf(strong)).toBe(0);
    expect(errorRateOf(weak)).toBe(1);
    expect(errorRateOf(undefined)).toBe(0.5);
  });
});

describe("aggregates", () => {
  it("counts a word once however many times it was attempted", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 1, "word", true, 1);
    stats = recordAttempt(stats, 1, "word", false, 2);
    const overall = overallProgress(stats, TOTAL_WORDS);
    expect(overall.attempted).toBe(1);
    expect(overall.correct).toBe(1);
    expect(overall.incorrect).toBe(1);
    expect(overall.accuracy).toBeCloseTo(0.5);
  });

  it("attributes each word to its own topic", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 1, "word", true, 1); // 工作场合
    stats = recordAttempt(stats, 800, "word", false, 1); // 环境科学
    const progress = topicProgress(stats, TOTAL_WORDS);
    const workplace = progress.find((p) => p.topic.key === "workplace")!;
    const environment = progress.find((p) => p.topic.key === "environmental-science")!;
    expect(workplace.attempted).toBe(1);
    expect(workplace.correct).toBe(1);
    expect(environment.attempted).toBe(1);
    expect(environment.incorrect).toBe(1);
  });

  it("returns one row per topic with the right totals", () => {
    const progress = topicProgress({}, TOTAL_WORDS);
    expect(progress).toHaveLength(TOPICS.length);
    expect(progress.reduce((sum, row) => sum + row.total, 0)).toBe(TOTAL_WORDS);
  });

  it("ignores ids outside the vocabulary", () => {
    const overall = overallProgress({ "99999": { w: { c: 1, i: 0 }, t: 1, r: 1 } }, TOTAL_WORDS);
    expect(overall.attempted).toBe(0);
  });
});

describe("wrongIds", () => {
  it("selects only words with a recorded mistake", () => {
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 5, "word", false, 1);
    stats = recordAttempt(stats, 6, "word", true, 1);
    expect(wrongIds(stats, TOTAL_WORDS)).toEqual([5]);
  });

  it("keeps a word that was later answered correctly", () => {
    // 错过就是错过, 之后答对不该让它从错题本里消失
    let stats: StatsMap = {};
    stats = recordAttempt(stats, 5, "word", false, 1);
    stats = recordAttempt(stats, 5, "word", true, 2);
    expect(wrongIds(stats, TOTAL_WORDS)).toEqual([5]);
  });

  it("is not affected by sentence-only mistakes", () => {
    const stats = recordAttempt({}, 7, "sentence", false, 1, 0.2);
    expect(wrongIds(stats, TOTAL_WORDS)).toEqual([]);
  });
});
