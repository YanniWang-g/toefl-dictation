/**
 * 静态资源路径。
 *
 * GitHub Pages 把项目站点发布在 `/<repo>/` 子路径下，而 Vite 只会把 base
 * 写进 index.html 的属性和 CSS 的 url()，**不会**改写 JS 里的字符串字面量。
 * 因此所有运行时资源路径都必须经过这里，用 BASE_URL 前缀拼接。
 *
 * `import.meta.env.BASE_URL` 必须原样书写，Vite 是靠静态替换生效的。
 */
const BASE = import.meta.env.BASE_URL;

/**
 * 拼接逻辑单独抽成纯函数，与 `import.meta.env` 解耦。
 *
 * 测试进程里 BASE_URL 恒为 `/`，直接断言 `assetUrl` 等于什么都不到位——
 * 任何路径都以 `/` 开头，断言会平凡通过。所以真正的逻辑覆盖放在这里，
 * 用多个 base 取值去测；「构建产物是否真的用了 BASE_URL」则由
 * tests/build-output.test.ts 检查产物里是否带上了 base 字面量。
 */
export function joinBase(base: string, path: string): string {
  const suffix = path.replace(/^\/+/, "");
  return base.endsWith("/") ? `${base}${suffix}` : `${base}/${suffix}`;
}

export function assetUrl(path: string): string {
  return joinBase(BASE, path);
}

export function audioPath(id: number, kind: "word" | "example"): string {
  const number = String(id).padStart(4, "0");
  const folder = kind === "word" ? "words" : "examples";
  return assetUrl(`audio/${folder}/${number}-${kind}.mp3`);
}

export const VOCABULARY_URL = assetUrl("data/vocabulary.json");
