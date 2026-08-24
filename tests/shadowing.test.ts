import { describe, expect, it } from "vitest";

import { bestAlternative, paceHint, scoreSentence, scoreWord } from "../src/shadowing";

describe("scoreWord", () => {
  it("gives full marks for an exact reading", () => {
    expect(scoreWord("resume", "resume")).toBe(100);
  });

  it("ignores case and punctuation", () => {
    expect(scoreWord("  Resume. ", "resume")).toBe(100);
  });

  it("gives partial credit rather than an all-or-nothing verdict", () => {
    // 单词只有一两个 token，词级对齐会退化成 0 或 100，所以走字符级
    const near = scoreWord("resum", "resume");
    expect(near).toBeGreaterThan(50);
    expect(near).toBeLessThan(100);
  });

  it("scores an unrelated word low", () => {
    expect(scoreWord("banana", "resume")).toBeLessThan(50);
  });

  it("treats hyphen and space forms as the same", () => {
    expect(scoreWord("short term memory", "short-term memory")).toBe(100);
  });

  it("returns zero when nothing was heard", () => {
    expect(scoreWord("", "resume")).toBe(0);
  });
});

describe("scoreSentence", () => {
  const target = "The weekly team meeting will be held in the conference room";

  it("gives full marks for an exact reading", () => {
    expect(scoreSentence(target, target).score).toBe(100);
  });

  it("marks the words that were not recognised", () => {
    const { score, diff } = scoreSentence(
      "The monthly team meeting will be held in the conference room",
      target,
    );
    expect(score).toBeLessThan(100);
    const wrong = diff.filter((d) => d.state === "wrong").map((d) => d.token);
    expect(wrong).toContain("weekly");
  });

  it("penalises a dropped word", () => {
    const full = scoreSentence(target, target).score;
    const dropped = scoreSentence(
      "The weekly team meeting will be held in conference room",
      target,
    ).score;
    expect(dropped).toBeLessThan(full);
  });

  it("returns zero for silence", () => {
    expect(scoreSentence("", target).score).toBe(0);
  });
});

describe("bestAlternative", () => {
  it("picks the candidate closest to the target, not merely the first", () => {
    // 识别的次优候选常比首选更贴近实际发音
    const picked = bestAlternative(["resume ay", "resume", "reassume"], "resume", "word");
    expect(picked).toBe("resume");
  });

  it("falls back to the first candidate when none match", () => {
    expect(bestAlternative(["alpha", "beta"], "resume", "word")).toBeTruthy();
  });

  it("handles an empty candidate list", () => {
    expect(bestAlternative([], "resume", "word")).toBe("");
  });

  it("works for sentences too", () => {
    const target = "the conference room";
    expect(bestAlternative(["a conference zoom", "the conference room"], target, "sentence")).toBe(
      "the conference room",
    );
  });
});

describe("paceHint", () => {
  it("flags speech that is much faster than the reference", () => {
    expect(paceHint(1, 2)).toBe("fast");
  });

  it("flags speech that is much slower", () => {
    expect(paceHint(4, 2)).toBe("slow");
  });

  it("accepts a normal range", () => {
    expect(paceHint(2.1, 2)).toBe("ok");
  });

  it("returns null when a duration is missing", () => {
    expect(paceHint(0, 2)).toBeNull();
    expect(paceHint(2, 0)).toBeNull();
  });
});
