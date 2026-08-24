// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { todayKey } from "../src/daily";

const vocabulary = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "public", "data", "vocabulary.json"),
    "utf8",
  ),
);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => vocabulary })),
  );
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(
    async () => undefined,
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

const storedDaily = () =>
  JSON.parse(localStorage.getItem("toefl-dictation-daily-v1") ?? "{}").days ?? [];

async function boot() {
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());
  return user;
}

describe("daily log from dictation", () => {
  it("counts a dictation word and whether it was correct", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));

    await waitFor(() => expect(storedDaily()).toHaveLength(1));
    const today = storedDaily()[0];
    expect(today.date).toBe(todayKey());
    expect(today.dictWord).toBe(1);
    expect(today.dictCorrect).toBe(1);
  });

  it("counts a wrong answer without counting it as correct", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), "definitely-wrong");
    await user.click(screen.getByRole("button", { name: "检查" }));

    await waitFor(() => expect(storedDaily()).toHaveLength(1));
    expect(storedDaily()[0].dictWord).toBe(1);
    expect(storedDaily()[0].dictCorrect).toBe(0);
  });

  it("does not double count when 检查 is pressed repeatedly", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedDaily()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "检查" }));
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedDaily()[0].dictWord).toBe(1));
  });
});

describe("study log panel", () => {
  it("opens from the header and shows today's counters", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedDaily()).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "学习记录" }));
    const dialog = await screen.findByRole("dialog", { name: "学习记录" });
    expect(dialog.textContent).toContain("今天");
    expect(dialog.textContent).toContain("听写单词");
  });

  it("explains the empty state instead of drawing a blank chart", async () => {
    const user = await boot();
    await user.click(screen.getByRole("button", { name: "学习记录" }));
    const dialog = await screen.findByRole("dialog", { name: "学习记录" });
    expect(dialog.textContent).toContain("还没有练习记录");
    expect(dialog.querySelector(".progress-chart")).toBeNull();
  });

  it("draws the chart once there is practice", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedDaily()).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "学习记录" }));
    const dialog = await screen.findByRole("dialog", { name: "学习记录" });
    expect(dialog.querySelector(".progress-chart")).not.toBeNull();
    // 30 天的柱子，缺口补空记录，坐标轴才等距
    expect(dialog.querySelectorAll(".progress-chart .bar")).toHaveLength(30);
  });

  it("clears the daily log without touching per-word stats", async () => {
    const user = await boot();
    await user.type(screen.getByLabelText("听写答案"), vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));
    await waitFor(() => expect(storedDaily()).toHaveLength(1));

    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "学习记录" }));
    const dialog = await screen.findByRole("dialog", { name: "学习记录" });
    await user.click(within(dialog).getByRole("button", { name: "清空学习记录" }));

    await waitFor(() => expect(storedDaily()).toHaveLength(0));
    const stats = JSON.parse(localStorage.getItem("toefl-dictation-stats-v1") ?? "{}");
    expect(stats.items["1"].w).toEqual({ c: 1, i: 0 });
  });
});

describe("study mode logging", () => {
  it("counts studied words separately from dictation", async () => {
    const user = await boot();
    const tabs = screen.getByRole("group", { name: "练习方式" });
    await user.click(within(tabs).getByRole("button", { name: /^学习/ }));
    await waitFor(() => expect(screen.getByLabelText("开始学习")).toBeTruthy());
    await user.click(screen.getByLabelText("开始学习"));

    await waitFor(() => expect(storedDaily()[0]?.studyWord).toBeGreaterThan(0));
    expect(storedDaily()[0].dictWord).toBe(0);
  });
});
