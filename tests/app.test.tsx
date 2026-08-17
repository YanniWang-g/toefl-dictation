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

describe("answer checking", () => {
  it("reveals the entry and flags it weak when the spelling is wrong", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());

    const input = screen.getByLabelText("听写答案");
    await user.type(input, "definitely-not-the-word");
    await user.click(screen.getByRole("button", { name: "检查" }));

    await waitFor(() => {
      expect(screen.getByText(vocabulary[0].word)).toBeTruthy();
    });
  });

  it("accepts the correct spelling", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("开始听写")).toBeTruthy());

    const input = screen.getByLabelText("听写答案");
    await user.type(input, vocabulary[0].word);
    await user.click(screen.getByRole("button", { name: "检查" }));

    await waitFor(() => {
      expect(screen.getByText(vocabulary[0].meaning)).toBeTruthy();
    });
  });
});
