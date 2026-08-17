import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TOPICS, TOTAL_WORDS, topicOfId } from "../src/topics";

type WordEntry = {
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

const publicDir = join(import.meta.dirname, "..", "public");
const vocabulary: WordEntry[] = JSON.parse(
  readFileSync(join(publicDir, "data", "vocabulary.json"), "utf8"),
);

const mp3sIn = (folder: string) =>
  readdirSync(join(publicDir, "audio", folder)).filter((name) => name.endsWith(".mp3"));

const pad4 = (id: number) => String(id).padStart(4, "0");

describe("vocabulary data", () => {
  it("is a non-empty list", () => {
    expect(vocabulary.length).toBeGreaterThan(0);
  });

  it("has contiguous ids from 1..N", () => {
    const ids = vocabulary.map((entry) => entry.id);
    expect(ids).toEqual(Array.from({ length: vocabulary.length }, (_, i) => i + 1));
  });

  it("has every field populated on every entry", () => {
    const required: Array<keyof WordEntry> = [
      "topic",
      "word",
      "spoken",
      "ipa",
      "sourceIpa",
      "meaning",
      "definition",
      "example",
    ];
    for (const entry of vocabulary) {
      for (const field of required) {
        expect(
          String(entry[field]).trim(),
          `entry ${entry.id} (${entry.word}) has an empty ${field}`,
        ).not.toBe("");
      }
    }
  });

  it("agrees with the topic ranges declared in src/topics.ts", () => {
    expect(vocabulary.length).toBe(TOTAL_WORDS);
    for (const entry of vocabulary) {
      expect(entry.topic, `entry ${entry.id} (${entry.word})`).toBe(
        topicOfId(entry.id).name,
      );
    }
  });

  it("has topic ranges that tile 1..N with no gaps or overlaps", () => {
    const sorted = [...TOPICS].sort((a, b) => a.startId - b.startId);
    expect(sorted[0].startId).toBe(1);
    expect(sorted[sorted.length - 1].endId).toBe(vocabulary.length);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].startId).toBe(sorted[i - 1].endId + 1);
    }
  });
});

describe("audio assets", () => {
  // 这一组在 800 词规模下才真正值钱: 断言数量抓不出 1600 个文件里某一个
  // 被截断成 0 字节, 而 generate_audio.py 会跳过已存在的非空文件,
  // 截断文件正是现实中的故障模式。
  it.each([
    ["words", "word"],
    ["examples", "example"],
  ])("has a non-empty %s clip for every entry", (folder, kind) => {
    const missing: string[] = [];
    const empty: string[] = [];
    for (const entry of vocabulary) {
      const path = join(publicDir, "audio", folder, `${pad4(entry.id)}-${kind}.mp3`);
      try {
        if (statSync(path).size === 0) empty.push(`${entry.id} ${entry.word}`);
      } catch {
        missing.push(`${entry.id} ${entry.word}`);
      }
    }
    expect({ missing, empty }).toEqual({ missing: [], empty: [] });
  });

  it("has no orphaned clips", () => {
    expect(mp3sIn("words")).toHaveLength(vocabulary.length);
    expect(mp3sIn("examples")).toHaveLength(vocabulary.length);
  });
});
