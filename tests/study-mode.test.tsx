// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";

const vocabulary = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "public", "data", "vocabulary.json"),
    "utf8",
  ),
);

/** 记录每次 play() 调用，用来断言重听真的又放了一次。 */
let playCalls: string[] = [];

beforeEach(() => {
  localStorage.clear();
  playCalls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => vocabulary })),
  );
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(
    async function (this: HTMLMediaElement) {
      playCalls.push(this.src);
      return undefined;
    },
  );
  vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(
    () => undefined,
  );
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function bootIntoStudy() {
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());
  // 只点模式 tab；顶部还有一个「学习记录」按钮也以「学习」开头
  const tabs = screen.getByRole("group", { name: "练习方式" });
  await user.click(within(tabs).getByRole("button", { name: /^学习/ }));
  await waitFor(() => expect(screen.getByLabelText("开始学习")).toBeTruthy());
  return user;
}

describe("switching into study mode", () => {
  it("offers both activities as tabs", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());
    const tabs = screen.getByRole("group", { name: "练习方式" });
    expect(tabs.textContent).toContain("听写");
    expect(tabs.textContent).toContain("学习");
  });

  it("hides the spelling input, because study mode does not test you", async () => {
    await bootIntoStudy();
    expect(screen.queryByLabelText("听写答案")).toBeNull();
    expect(screen.getByRole("button", { name: /再听一次/ })).toBeTruthy();
  });

  it("shows the word, gloss and example without asking to reveal them", async () => {
    await bootIntoStudy();
    expect(screen.queryByRole("button", { name: "显示答案" })).toBeNull();
    const panel = document.querySelector(".answer-panel");
    expect(panel?.textContent).toContain(vocabulary[0].word);
    expect(panel?.textContent).toContain(vocabulary[0].meaning);
    expect(panel?.textContent).toContain(vocabulary[0].example);
  });

  it("remembers the chosen activity across a reload", async () => {
    await bootIntoStudy();
    await waitFor(() => {
      const state = JSON.parse(localStorage.getItem("toefl-dictation-state-v2") ?? "{}");
      expect(state.activity).toBe("study");
    });
  });

  it("defaults to dictation so existing users see no change", () => {
    const state = localStorage.getItem("toefl-dictation-state-v2");
    expect(state).toBeNull();
    render(<App />);
    return waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());
  });
});

describe("replaying audio", () => {
  it("plays a clip again when the word block is clicked", async () => {
    const user = await bootIntoStudy();
    playCalls = [];
    await user.click(screen.getByLabelText("重听单词发音"));
    await waitFor(() => expect(playCalls.length).toBe(1));
    expect(playCalls[0]).toContain("0001-word.mp3");
  });

  it("plays the example clip when the example block is clicked", async () => {
    const user = await bootIntoStudy();
    playCalls = [];
    await user.click(screen.getByLabelText("重听例句发音"));
    await waitFor(() => expect(playCalls.length).toBe(1));
    expect(playCalls[0]).toContain("0001-example.mp3");
  });

  it("does not tear down the running session when replaying", async () => {
    // 回归防线：replayCurrent 若误用 stopPlayback 会递增 runTokenRef，
    // 把整个会话循环杀掉，播放状态会立刻掉回未播放。
    const user = await bootIntoStudy();
    await user.click(screen.getByLabelText("开始学习"));
    await waitFor(() => expect(screen.getByLabelText("停止学习")).toBeTruthy());

    await user.keyboard(" ");

    expect(screen.getByLabelText("停止学习")).toBeTruthy();
    expect(screen.queryByLabelText("开始学习")).toBeNull();
  });

  it("keeps space as start when nothing is playing", async () => {
    const user = await bootIntoStudy();
    await user.keyboard(" ");
    await waitFor(() => expect(screen.getByLabelText("停止学习")).toBeTruthy());
  });

  it("stops on Escape", async () => {
    const user = await bootIntoStudy();
    await user.click(screen.getByLabelText("开始学习"));
    await waitFor(() => expect(screen.getByLabelText("停止学习")).toBeTruthy());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByLabelText("开始学习")).toBeTruthy());
  });
});

describe("advancing", () => {
  it("skips ahead without halting the session when audio is still playing", async () => {
    // 回归防线：这个按钮曾经在播放途中走 jumpTo，而 jumpTo 内部会
    // stopPlayback，一点就把整个会话停掉，而不是跳到下一个词。
    const user = await bootIntoStudy();
    await user.click(screen.getByLabelText("开始学习"));
    await waitFor(() => expect(screen.getByLabelText("停止学习")).toBeTruthy());

    playCalls = [];
    await user.click(screen.getByRole("button", { name: "下一个 →" }));

    // 会话仍在跑，且确实往下走到了新的音频
    expect(screen.getByLabelText("停止学习")).toBeTruthy();
    await waitFor(() => expect(playCalls.length).toBeGreaterThan(0));
  });

  it("moves to the next word when nothing is playing", async () => {
    const user = await bootIntoStudy();
    expect(document.querySelector(".current-word b")?.textContent).toBe(
      vocabulary[0].word,
    );
    await user.click(screen.getByRole("button", { name: "下一个 →" }));
    await waitFor(() =>
      expect(document.querySelector(".current-word b")?.textContent).toBe(
        vocabulary[1].word,
      ),
    );
  });
});

describe("shadowing degradation", () => {
  it("offers the shadowing toggle as unavailable when the browser cannot record", async () => {
    // 没有 MediaRecorder 的环境（jsdom 就是）必须明说不可用，
    // 而不是让用户开了开关却什么都不发生
    const user = await bootIntoStudy();
    await user.click(screen.getAllByRole("button", { name: /听写节奏/ })[0]);

    const toggle = await screen.findByRole("switch", { name: /跟读练习/ });
    expect(toggle).toHaveProperty("disabled", true);
    expect(toggle.textContent).toContain("不支持录音");
  });

  it("keeps shadowing off by default so nothing asks for the microphone unprompted", async () => {
    await bootIntoStudy();
    await waitFor(() => {
      const state = JSON.parse(localStorage.getItem("toefl-dictation-state-v2") ?? "{}");
      expect(state.shadowing).toBe(false);
    });
  });
});

describe("study mode and statistics", () => {
  it("records progress without touching the accuracy counters", async () => {
    const user = await bootIntoStudy();
    await user.click(screen.getByLabelText("开始学习"));
    await waitFor(() => expect(screen.getByLabelText("停止学习")).toBeTruthy());

    await waitFor(() => {
      const state = JSON.parse(localStorage.getItem("toefl-dictation-state-v2") ?? "{}");
      expect(state.visitedIds).toContain(1);
    });

    // 学习不是考试，写进正确率会把听写成绩冲淡
    const stats = JSON.parse(localStorage.getItem("toefl-dictation-stats-v1") ?? "{}");
    expect(stats.items ?? {}).toEqual({});
  });
});
