import { describe, expect, it } from "vitest";

import { VOCABULARY_URL, audioPath, joinBase } from "../src/lib/assets";

// 注意: 测试进程里 import.meta.env.BASE_URL 恒为 "/", 所以对 assetUrl 的
// 断言只能覆盖补零/分目录这类形状问题。base 前缀的真实逻辑用 joinBase 直接
// 测（下面第一组），是否真的接到了 BASE_URL 则由 build-output.test.ts 守。
describe("joinBase", () => {
  it.each([
    ["/toefl-dictation/", "audio/words/0001-word.mp3", "/toefl-dictation/audio/words/0001-word.mp3"],
    ["/", "audio/words/0001-word.mp3", "/audio/words/0001-word.mp3"],
    ["./", "data/vocabulary.json", "./data/vocabulary.json"],
    ["/nested/base/", "data/vocabulary.json", "/nested/base/data/vocabulary.json"],
  ])("joins %s with %s", (base, path, expected) => {
    expect(joinBase(base, path)).toBe(expected);
  });

  it("strips a leading slash instead of doubling it", () => {
    expect(joinBase("/toefl-dictation/", "/data/vocabulary.json")).toBe(
      "/toefl-dictation/data/vocabulary.json",
    );
    expect(joinBase("/toefl-dictation/", "///favicon.svg")).not.toContain("//");
  });

  it("tolerates a base without a trailing slash", () => {
    expect(joinBase("/toefl-dictation", "favicon.svg")).toBe(
      "/toefl-dictation/favicon.svg",
    );
  });

  it("never drops the base", () => {
    // 直接守住「有人把 assetUrl 改回根绝对路径」这类回归
    for (const base of ["/toefl-dictation/", "/nested/base/"]) {
      expect(joinBase(base, "audio/words/0001-word.mp3").startsWith(base)).toBe(true);
    }
  });
});

describe("audioPath", () => {
  it("zero-pads the clip index to four digits", () => {
    expect(audioPath(1, "word")).toMatch(/audio\/words\/0001-word\.mp3$/);
    expect(audioPath(800, "example")).toMatch(/audio\/examples\/0800-example\.mp3$/);
  });

  it("routes each kind to its own folder", () => {
    expect(audioPath(42, "word")).toContain("audio/words/");
    expect(audioPath(42, "example")).toContain("audio/examples/");
  });
});

describe("VOCABULARY_URL", () => {
  it("points at the published vocabulary file", () => {
    expect(VOCABULARY_URL).toMatch(/data\/vocabulary\.json$/);
  });
});
