import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const distDir = join(import.meta.dirname, "..", "dist");
const base = process.env.APP_BASE_PATH ?? "/toefl-dictation/";

// 这些用例守的是本次迁移里风险最高的两处回归: base path 与 viewport。
// dist 缺失时硬失败, 不能 skip —— 跳过等于假装通过。
if (!existsSync(distDir)) {
  throw new Error("dist/ is missing; run `vite build` before the test suite");
}

const html = readFileSync(join(distDir, "index.html"), "utf8");

const jsChunks = () =>
  readdirSync(join(distDir, "assets")).filter((name) => name.endsWith(".js"));

describe("built index.html", () => {
  it("keeps the document shell", () => {
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain("<title>声词 · TOEFL 听写练习</title>");
    expect(html).toContain('id="root"');
  });

  it("declares a mobile viewport", () => {
    // 缺了它手机会按 980px 虚拟视口渲染, globals.css 的响应式断点全部失效
    expect(html).toMatch(/<meta\s+name="viewport"\s+content="width=device-width/);
  });

  it("prefixes every emitted asset reference with the configured base", () => {
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    const local = refs.filter((ref) => !/^https?:|^data:/.test(ref));
    expect(local.length).toBeGreaterThan(0);
    for (const ref of local) {
      expect(ref.startsWith(base), `${ref} is not under ${base}`).toBe(true);
    }
  });
});

describe("built assets", () => {
  it("copies the public directory", () => {
    expect(existsSync(join(distDir, "data", "vocabulary.json"))).toBe(true);
    expect(existsSync(join(distDir, "audio", "words"))).toBe(true);
    expect(existsSync(join(distDir, "audio", "examples"))).toBe(true);
    expect(existsSync(join(distDir, "favicon.svg"))).toBe(true);
  });

  it("bakes the configured base into the JS bundle", () => {
    // 这是「资源路径真的接了 BASE_URL」的有效证据。base 字面量只可能来自
    // Vite 对 import.meta.env.BASE_URL 的静态替换, 一旦有人把 assetUrl 改回
    // 根绝对路径, 这个字面量就会从产物里彻底消失, 本用例随即变红。
    //
    // 仅在 base 不是 "/" 时才有区分度; base 为 "/" 时该断言无意义, 跳过。
    if (base === "/") return;
    const code = jsChunks()
      .map((chunk) => readFileSync(join(distDir, "assets", chunk), "utf8"))
      .join("\n");
    expect(code).toContain(base);
  });

  it("emits no root-absolute data or audio path into the JS bundle", () => {
    const code = jsChunks()
      .map((chunk) => readFileSync(join(distDir, "assets", chunk), "utf8"))
      .join("\n");
    expect(code, "bundle contains a root-absolute vocabulary path").not.toContain(
      '"/data/vocabulary.json"',
    );
    expect(code, "bundle contains a root-absolute audio path").not.toContain(
      '"/audio/words/',
    );
  });
});
