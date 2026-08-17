import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// GitHub Pages 把项目站点发布在 /<repo>/ 下。CI 会用 actions/configure-pages
// 报告的 base_path 覆盖这个默认值，因此将来换成自定义域名（base 变成 "/"）
// 不需要改任何代码。
//
// 变量名刻意不用 VITE_ 前缀：那样会被一并注入到客户端代码里，而这里只希望
// 它影响构建配置。
const base = process.env.APP_BASE_PATH ?? "/toefl-dictation/";

export default defineConfig({
  base,
  plugins: [react()],
  build: {
    outDir: "dist",
  },
  test: {
    // 默认跑在 node 下；需要 DOM 的用例在文件顶部用
    // `// @vitest-environment jsdom` 单独声明。
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
