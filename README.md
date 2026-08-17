# 声词 · TOEFL 听写练习

基于《2026 托福改革后听力高频 800 词》制作的听写网页。收录全部 **800 个单词、19 个话题**，以及 1600 段预生成的英语音频（单词与例句各一段）。

## 使用

打开网址即可，手机和电脑都能用，不需要安装任何东西：

**https://yanniwang-g.github.io/toefl-dictation/**

手机上建议用浏览器菜单里的「添加到主屏幕」，之后就能像 App 一样一点即开。

练习进度和统计保存在你自己的浏览器里，换设备不会自动同步；需要迁移时用设置面板里的「导出 / 导入」。

## 功能

**选词与范围**
- 词库抽屉里可按编号、单词或中文释义搜索，列表同时显示编号、单词、释义、所属话题和正确率
- 按 19 个话题筛选，或按掌握情况筛选（未练习 / 错过的 / ★ 收藏）
- 排序支持编号、错误率、最久未练

**听写**
- 单词重复遍数、书写停顿、播放速度、连续播放均可调
- 「答完再继续」开启时会等你提交后才进入下一词；关闭则按停顿时间自动推进
- 例句可只播放，也可开启「例句也听写」逐词判分并高亮错词漏词
- 快捷键：`Space` 开始/停止，`←` `→` 切换词条，`Enter` 检查拼写

**统计**
- 每个单词单独记录正确与错误次数，例句听写单独计数
- 未作答记为一次错误
- 侧栏显示各话题练习进度与总体正确率
- ★ 收藏为纯手动标记，与自动统计出的「错过的词」互不干扰

## 本地开发

需要 Node 22 以上。

```bash
npm install
npm run dev      # 开发服务器
npm run build    # 类型检查 + 构建到 dist/
npm test         # 构建后跑全部测试
npm run lint
```

推送到 `main` 会由 `.github/workflows/deploy.yml` 自动构建并发布到 GitHub Pages。

> 站点发布在 `/toefl-dictation/` 子路径下，因此所有运行时资源路径都必须经过
> `src/lib/assets.ts`。直接写 `/data/...` 或 `/audio/...` 这类根绝对路径会 404，
> `tests/build-output.test.ts` 会拦下这类改动。

## 数据与音频

| 内容 | 位置 |
| --- | --- |
| 词库（800 条） | `public/data/vocabulary.json` |
| 话题区间（19 个） | `src/topics.ts` |
| 单词音频 | `public/audio/words/NNNN-word.mp3` |
| 例句音频 | `public/audio/examples/NNNN-example.mp3` |

重新生成词库与音频：

```bash
pip install pdfplumber edge-tts
python scripts/extract_pdf.py --pdf-dir /path/to/pdf   # 解析 PDF 生成词库
python scripts/generate_audio.py                       # 生成缺失的音频
```

`generate_audio.py` 会跳过已存在且非空的文件，加 `--force` 才会重新生成全部。

前 20 条词目的人工润色（美音音标、补全的英文释义、拼写出来的数字）保存在
`scripts/curated_overrides.json`，重跑解析不会覆盖掉这些内容。
