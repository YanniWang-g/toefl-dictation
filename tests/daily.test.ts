import { describe, expect, it } from "vitest";

import {
  MAX_DAYS,
  averageShadowScore,
  emptyRecord,
  findRecord,
  recentDays,
  recordDaily,
  sanitizeDaily,
  summarize,
  todayKey,
  totalPractice,
} from "../src/daily";
import type { DailyRecord } from "../src/types";

const at = (iso: string) => new Date(iso);

describe("todayKey", () => {
  it("uses local time, not UTC", () => {
    // 晚上练习不能被算到第二天去
    const late = new Date(2026, 7, 24, 23, 30);
    expect(todayKey(late)).toBe("2026-08-24");
  });

  it("zero-pads month and day", () => {
    expect(todayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("recordDaily", () => {
  it("creates today's record on the first event", () => {
    const out = recordDaily([], { kind: "dictWord", correct: true }, at("2026-08-24T10:00"));
    expect(out).toHaveLength(1);
    expect(out[0].date).toBe("2026-08-24");
    expect(out[0].dictWord).toBe(1);
    expect(out[0].dictCorrect).toBe(1);
  });

  it("accumulates into the same day", () => {
    let records: DailyRecord[] = [];
    const now = at("2026-08-24T10:00");
    records = recordDaily(records, { kind: "dictWord", correct: true }, now);
    records = recordDaily(records, { kind: "dictWord", correct: false }, now);
    expect(records).toHaveLength(1);
    expect(records[0].dictWord).toBe(2);
    expect(records[0].dictCorrect).toBe(1);
  });

  it("starts a new record after midnight", () => {
    let records: DailyRecord[] = [];
    records = recordDaily(records, { kind: "studyWord" }, at("2026-08-24T23:59"));
    records = recordDaily(records, { kind: "studyWord" }, at("2026-08-25T00:01"));
    expect(records.map((r) => r.date)).toEqual(["2026-08-24", "2026-08-25"]);
  });

  it("counts words and sentences separately for both activities", () => {
    let records: DailyRecord[] = [];
    const now = at("2026-08-24T10:00");
    records = recordDaily(records, { kind: "dictWord", correct: true }, now);
    records = recordDaily(records, { kind: "dictSentence", correct: true }, now);
    records = recordDaily(records, { kind: "shadowWord", score: 80 }, now);
    records = recordDaily(records, { kind: "shadowSentence", score: 60 }, now);
    const r = records[0];
    expect([r.dictWord, r.dictSentence, r.shadowWord, r.shadowSentence]).toEqual([1, 1, 1, 1]);
  });

  it("counts an unscored shadow attempt but keeps it out of the average", () => {
    // 没听清也算练了一次，但不能把均分往下拽出假的下降趋势
    let records: DailyRecord[] = [];
    const now = at("2026-08-24T10:00");
    records = recordDaily(records, { kind: "shadowWord", score: 90 }, now);
    records = recordDaily(records, { kind: "shadowWord", score: null }, now);
    expect(records[0].shadowWord).toBe(2);
    expect(records[0].shadowCount).toBe(1);
    expect(averageShadowScore(records[0])).toBe(90);
  });

  it("does not mutate the array it was given", () => {
    const before: DailyRecord[] = [];
    recordDaily(before, { kind: "studyWord" }, at("2026-08-24T10:00"));
    expect(before).toEqual([]);
  });

  it("keeps at most MAX_DAYS records", () => {
    let records: DailyRecord[] = [];
    for (let i = 0; i < MAX_DAYS + 30; i += 1) {
      const day = new Date(2025, 0, 1 + i);
      records = recordDaily(records, { kind: "studyWord" }, day);
    }
    expect(records).toHaveLength(MAX_DAYS);
    // 裁掉的是最老的
    expect(records[0].date > "2025-01-01").toBe(true);
  });
});

describe("averageShadowScore", () => {
  it("is null when nothing has been scored", () => {
    expect(averageShadowScore(emptyRecord("2026-08-24"))).toBeNull();
  });
});

describe("recentDays", () => {
  it("fills gaps so the chart axis stays evenly spaced", () => {
    const records = recordDaily([], { kind: "studyWord" }, at("2026-08-20T10:00"));
    const series = recentDays(records, 5, at("2026-08-24T10:00"));
    expect(series).toHaveLength(5);
    expect(series.map((r) => r.date)).toEqual([
      "2026-08-20",
      "2026-08-21",
      "2026-08-22",
      "2026-08-23",
      "2026-08-24",
    ]);
    expect(series[0].studyWord).toBe(1);
    expect(series[1].studyWord).toBe(0);
  });

  it("ends on today", () => {
    const series = recentDays([], 3, at("2026-08-24T10:00"));
    expect(series[series.length - 1].date).toBe("2026-08-24");
  });
});

describe("summarize", () => {
  it("counts only days with real activity as active", () => {
    const records = [emptyRecord("2026-08-23"), ...recordDaily([], { kind: "studyWord" }, at("2026-08-24T10:00"))];
    expect(summarize(records).activeDays).toBe(1);
  });

  it("averages shadow scores across days", () => {
    let records: DailyRecord[] = [];
    records = recordDaily(records, { kind: "shadowWord", score: 60 }, at("2026-08-23T10:00"));
    records = recordDaily(records, { kind: "shadowWord", score: 100 }, at("2026-08-24T10:00"));
    expect(summarize(records).shadowAverage).toBe(80);
  });
});

describe("sanitizeDaily", () => {
  it("drops malformed entries", () => {
    const clean = sanitizeDaily([
      { date: "2026-08-24", dictWord: 3 },
      { date: "not-a-date", dictWord: 1 },
      { dictWord: 1 },
      null,
      "nope",
    ]);
    expect(clean).toHaveLength(1);
    expect(clean[0].dictWord).toBe(3);
  });

  it("coerces missing and negative counters to zero", () => {
    const clean = sanitizeDaily([{ date: "2026-08-24", dictWord: -5, shadowSum: "x" }]);
    expect(clean[0].dictWord).toBe(0);
    expect(clean[0].shadowSum).toBe(0);
  });

  it("returns an empty list for junk", () => {
    expect(sanitizeDaily(null)).toEqual([]);
    expect(sanitizeDaily({})).toEqual([]);
  });
});

describe("totalPractice / findRecord", () => {
  it("sums every activity", () => {
    let records: DailyRecord[] = [];
    const now = at("2026-08-24T10:00");
    records = recordDaily(records, { kind: "dictWord", correct: true }, now);
    records = recordDaily(records, { kind: "shadowSentence", score: 70 }, now);
    expect(totalPractice(records[0])).toBe(2);
  });

  it("returns an empty record for a day with no practice", () => {
    expect(findRecord([], "2026-01-01").dictWord).toBe(0);
  });
});
