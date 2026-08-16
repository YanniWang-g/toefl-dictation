import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the TOEFL dictation player shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/i);
  assert.match(html, /<title>声词 · TOEFL 听写练习<\/title>/i);
  assert.match(html, /class="app-shell"/);
  assert.match(html, /class="boot-screen" role="status"/);
  assert.match(html, /播放器准备中/);
  assert.match(html, /正在连接本地词库与音频/);
  assert.match(html, /aria-label="开始听写"/);
  assert.match(html, /工作场合/);
});

test("keeps the loading screen tied to hydration and local vocabulary", async () => {
  const [page, css, layout, vocabularyText, wordAudio, exampleAudio] =
    await Promise.all([
      readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
      readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
      readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
      readFile(
        new URL("../public/data/vocabulary.json", import.meta.url),
        "utf8",
      ),
      readdir(new URL("../public/audio/words/", import.meta.url)),
      readdir(new URL("../public/audio/examples/", import.meta.url)),
    ]);

  const vocabulary = JSON.parse(vocabularyText);
  assert.equal(vocabulary.length, 20);
  assert.equal(wordAudio.filter((name) => name.endsWith(".mp3")).length, 20);
  assert.equal(exampleAudio.filter((name) => name.endsWith(".mp3")).length, 20);

  assert.match(page, /const \[hydrated, setHydrated\] = useState\(false\)/);
  assert.match(page, /fetch\("\/data\/vocabulary\.json"\)/);
  assert.match(page, /!hydrated \|\| \(vocabulary\.length === 0 && !dataError\)/);
  assert.match(page, /className="boot-screen" role="status"/);
  assert.match(page, /\/audio\/\$\{folder\}\/\$\{number\}-\$\{kind\}\.mp3/);

  assert.match(css, /\.boot-screen\s*\{[^}]*position:\s*fixed/i);
  assert.match(css, /\.boot-screen\s*\{[^}]*inset:\s*0/i);
  assert.match(css, /@keyframes\s+boot-wave/);
  assert.match(layout, /title:\s*"声词 · TOEFL 听写练习"/);
  assert.doesNotMatch(page, /_sites-preview|codex-preview/);
});
