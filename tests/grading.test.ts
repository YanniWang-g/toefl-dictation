import { describe, expect, it } from "vitest";

import { gradeSentence, isWordCorrect, normalizeWord, tokenize } from "../src/grading";

describe("normalizeWord", () => {
  it("strips diacritics and case", () => {
    expect(normalizeWord("Résumé")).toBe("resume");
    expect(normalizeWord("  CEO ")).toBe("ceo");
  });

  it("treats hyphens as spaces", () => {
    // 听写测的是听力不是标点, short-term / short term 必须等价
    expect(normalizeWord("short-term memory")).toBe(normalizeWord("short term memory"));
    expect(normalizeWord("problem-solving")).toBe(normalizeWord("problem solving"));
    expect(normalizeWord("Wi-Fi")).toBe(normalizeWord("wi fi"));
  });

  it("collapses whitespace", () => {
    expect(normalizeWord("board   of\ndirectors")).toBe("board of directors");
  });
});

describe("isWordCorrect", () => {
  it.each([
    ["resume", "resume"],
    ["Resume", "résumé"],
    ["short term memory", "short-term memory"],
    ["board of directors", "board of directors"],
    ["atm", "ATM"],
  ])("accepts %s for %s", (input, target) => {
    expect(isWordCorrect(input, target)).toBe(true);
  });

  it.each([
    ["resune", "resume"],
    ["interview", "interviews"],
    ["", "resume"],
  ])("rejects %s for %s", (input, target) => {
    expect(isWordCorrect(input, target)).toBe(false);
  });
});

describe("tokenize", () => {
  it("drops punctuation but keeps words", () => {
    expect(tokenize("The board of directors decided, finally.")).toEqual([
      "the",
      "board",
      "of",
      "directors",
      "decided",
      "finally",
    ]);
  });
});

describe("gradeSentence", () => {
  const target = "The weekly team meeting will be held in the conference room";

  it("scores a perfect transcription as 1.0", () => {
    const grade = gradeSentence(target, target, 0.9);
    expect(grade.accuracy).toBe(1);
    expect(grade.correct).toBe(true);
    expect(grade.diff.every((entry) => entry.state === "ok")).toBe(true);
  });

  it("ignores punctuation and case differences", () => {
    const grade = gradeSentence(
      "the WEEKLY team meeting will be held in the conference room.",
      target,
      0.9,
    );
    expect(grade.accuracy).toBe(1);
  });

  it("marks a missing word and drops below the threshold when strict", () => {
    const grade = gradeSentence(
      "The weekly team meeting will be held in conference room",
      target,
      1,
    );
    expect(grade.correct).toBe(false);
    expect(grade.accuracy).toBeLessThan(1);
    expect(grade.diff.some((entry) => entry.state === "missing")).toBe(true);
  });

  it("marks a substituted word as wrong", () => {
    const grade = gradeSentence(
      "The monthly team meeting will be held in the conference room",
      target,
      0.9,
    );
    const wrong = grade.diff.filter((entry) => entry.state === "wrong");
    expect(wrong).toHaveLength(1);
    expect(wrong[0].token).toBe("weekly");
  });

  it("flags extra words the listener invented", () => {
    const grade = gradeSentence(`${target} tomorrow morning`, target, 0.9);
    expect(grade.diff.some((entry) => entry.state === "extra")).toBe(true);
  });

  it("still passes at the default threshold with one slip in a long sentence", () => {
    const grade = gradeSentence(
      "The weekly team meeting will be held in a conference room",
      target,
      0.9,
    );
    expect(grade.accuracy).toBeGreaterThanOrEqual(0.9);
    expect(grade.correct).toBe(true);
  });

  it("accepts either digits or their spelled-out reading", () => {
    // 例句音频由原文合成, 用户写的是听到的读法, 两种写法必须互认
    const digits = "The company allows employees to take 20 days of paid vacation";
    const spelled = "The company allows employees to take twenty days of paid vacation";
    expect(gradeSentence(spelled, digits, 1).accuracy).toBe(1);
    expect(gradeSentence(digits, spelled, 1).accuracy).toBe(1);
  });

  it("returns zero for an empty transcription", () => {
    const grade = gradeSentence("", target, 0.9);
    expect(grade.accuracy).toBe(0);
    expect(grade.correct).toBe(false);
  });
});
