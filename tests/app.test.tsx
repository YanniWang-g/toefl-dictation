// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { VOCABULARY_URL } from "../src/lib/assets";

const vocabulary = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "public", "data", "vocabulary.json"),
    "utf8",
  ),
);

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  fetchSpy = vi.fn(async () => ({ ok: true, json: async () => vocabulary }));
  vi.stubGlobal("fetch", fetchSpy);
  // jsdom 没有实现音频播放, 打桩到不会自行结束的 stub 即可
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(
    async () => undefined,
  );
  vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(
    () => undefined,
  );
  // jsdom 没有实现 scrollIntoView
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App boot", () => {
  it("requests the vocabulary through the base-prefixed url", async () => {
    render(<App />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(fetchSpy).toHaveBeenCalledWith(VOCABULARY_URL);
  });

  it("shows the boot screen and then clears it once data arrives", async () => {
    render(<App />);
    expect(screen.getByText("播放器准备中")).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText("播放器准备中")).toBeNull();
    });
  });

  it("renders the start control after boot", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText("开始听写")).toBeTruthy();
    });
  });
});

async function answerWith(text: string) {
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());
  await user.type(screen.getByLabelText("听写答案"), text);
  await user.click(screen.getByRole("button", { name: "检查" }));
  return user;
}

/** 答案面板是揭晓区，控制条上的当前词展示不算。 */
function answerPanel() {
  const heading = document.querySelector(".answer-word h3");
  if (!heading) throw new Error("answer panel is not revealed");
  return heading.textContent;
}

function storedStats() {
  return JSON.parse(localStorage.getItem("toefl-dictation-stats-v1") ?? "{}").items ?? {};
}

describe("answer checking", () => {
  it("reveals the entry when the spelling is wrong", async () => {
    await answerWith("definitely-not-the-word");
    await waitFor(() => expect(answerPanel()).toBe(vocabulary[0].word));
    expect(document.querySelector(".answer-form.incorrect")).not.toBeNull();
  });

  it("accepts the correct spelling", async () => {
    await answerWith(vocabulary[0].word);
    await waitFor(() => expect(answerPanel()).toBe(vocabulary[0].word));
    expect(document.querySelector(".answer-form.correct")).not.toBeNull();
  });

  it("records one incorrect attempt against the right word", async () => {
    await answerWith("definitely-not-the-word");
    await waitFor(() => expect(storedStats()["1"]).toBeDefined());
    expect(storedStats()["1"].w).toEqual({ c: 0, i: 1 });
  });

  it("records one correct attempt", async () => {
    await answerWith(vocabulary[0].word);
    await waitFor(() => expect(storedStats()["1"]).toBeDefined());
    expect(storedStats()["1"].w).toEqual({ c: 1, i: 0 });
  });

  it("does not inflate the counter when 检查 is pressed repeatedly", async () => {
    // 每次访问只计首次提交，否则连点三下会把计数翻三倍
    const user = await answerWith(vocabulary[0].word);
    await waitFor(() => expect(storedStats()["1"]).toBeDefined());
    await user.click(screen.getByRole("button", { name: "检查" }));
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedStats()["1"].w).toEqual({ c: 1, i: 0 }));
  });

  it("leaves the star list alone on a wrong answer", async () => {
    // 星标改为纯手动收藏，答错只进自动错词统计
    await answerWith("definitely-not-the-word");
    await waitFor(() => expect(storedStats()["1"]).toBeDefined());
    const state = JSON.parse(localStorage.getItem("toefl-dictation-state-v2") ?? "{}");
    expect(state.weakIds ?? []).toEqual([]);
  });
});

describe("word picker", () => {
  it("shows the word itself, not just the number", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /词库/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(vocabulary[0].word);
    expect(dialog.textContent).toContain(vocabulary[0].meaning);
  });

  it("finds a word by its spelling", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /词库/ }));
    const target = vocabulary.find((entry: { word: string }) => entry.word === "geology")!;
    await user.type(screen.getByLabelText("搜索词库"), "geology");

    await waitFor(() => {
      const rows = document.querySelectorAll(".word-list > button");
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0].textContent).toContain(target.word);
    });
  });

  it("jumps to the picked word", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /词库/ }));
    await user.type(screen.getByLabelText("搜索词库"), "geology");
    await waitFor(() => expect(document.querySelector(".word-list > button")).not.toBeNull());
    await user.click(document.querySelector(".word-list > button") as HTMLElement);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector(".current-word b")?.textContent).toBe("geology");
    });
  });
});
