#!/usr/bin/env python3
"""Extract the 800-word TOEFL vocabulary table out of the source PDF.

用法:
    python scripts/extract_pdf.py --pdf-dir /home/kang/project/yml

PDF 是 Chrome 打印生成的标签化文档, 每页一张 6 列表格:
``序号 | 单词 | 音标 | 中英文解析 | 记忆方法 | 托福听力例句``

有两个必须处理的结构问题:

1. 部分行的文字渲染在表格边框之外 (表格框底部到页脚之间的无框区域),
   ``extract_tables()`` 会整行丢弃. 需要单独扫描溢出区域并按列 x 边界重建.
2. 行会跨页断开, 续行的首列为空, 需要逐列追加回上一条词条.

输出 ``public/data/vocabulary.json``, 结构与既有的 20 词手工版本一致.
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

import pdfplumber

# 话题区间: 由标题 y 坐标推导并经边界词语义逐条核对确认
# PDF 标题声明的词数不准确, 不可用于推导区间
TOPICS: list[tuple[str, int, int]] = [
    ("工作场合", 1, 50),
    ("日程安排", 51, 90),
    ("人际", 91, 135),
    ("商业", 136, 180),
    ("酒店", 181, 225),
    ("图书馆技术求助", 226, 266),
    ("银行", 267, 307),
    ("课程注册", 308, 351),
    ("健康", 352, 402),
    ("校园政策", 403, 441),
    ("校园活动", 442, 485),
    ("心理学", 486, 530),
    ("艺术", 531, 570),
    ("地球科学", 571, 614),
    ("生态", 615, 654),
    ("生物", 655, 699),
    ("天文", 700, 740),
    ("历史", 741, 790),
    ("环境科学", 791, 800),
]

TOTAL_WORDS = 800

# 仅还原康熙部首与 CJK 部首补充区, 绝不整串 NFKC
# 整串 NFKC 会把全角 ；（）： 转成半角, 破坏中文释义
_RADICALS = {}
for _cp in range(0x2E80, 0x2FE0):
    _ch = chr(_cp)
    _norm = unicodedata.normalize("NFKC", _ch)
    if _norm != _ch and len(_norm) == 1:
        _RADICALS[_ch] = _norm

# 词性标记, 用于修正溢出行重建时被前置错位的词性
_POS = r"(?:n\.|v\.|adj\.|adv\.|prep\.|conj\.|pron\.|phr\.|abbr\.|art\.|num\.|int\.)"
_POS_TRAILING = re.compile(rf"^(.*?)\s*({_POS}(?:\s*&\s*{_POS})*)\s*$")

# TTS 发音覆盖: 拼写与读音不一致的少数词
SPOKEN_OVERRIDES = {
    "resume": "résumé",
}

# 人工润色覆盖层. PDF 提供的是英音标注且部分英文释义缺首冠词,
# 前 20 词曾被人工改写过美音音标与释义, 这些成果不能被重新提取覆盖掉.
# 覆盖层只记录与 PDF 提取结果不同的字段, 因此重跑提取是幂等的.
CURATED_OVERRIDES_PATH = Path(__file__).resolve().parent / "curated_overrides.json"


def restore_radicals(text: str) -> str:
    """把康熙部首字符还原成常规汉字 (⽂→文, ⾳→音, ⼒→力)."""
    return "".join(_RADICALS.get(ch, ch) for ch in text)


def join_wrapped_lines(text: str) -> str:
    """合并排版折行. CJK/全角标点两侧直接相连, 否则补一个空格."""
    result = ""
    for part in restore_radicals(text).split("\n"):
        part = part.strip()
        if not part:
            continue
        if not result:
            result = part
            continue
        if ord(result[-1]) > 0x2000 or ord(part[0]) > 0x2000:
            result += part
        else:
            result += " " + part
    return result


def fix_split_hyphen(text: str) -> str:
    """修复折行造成的连字符空格: ``problem- solving`` → ``problem-solving``."""
    return re.sub(r"(\w)-\s+(\w)", r"\1-\2", text)


def clean_text(text: str) -> str:
    return fix_split_hyphen(join_wrapped_lines(text))


def clean_ipa(cell: str) -> str:
    """清洗音标列.

    折行必须以空串拼接而非空格: PDF 会在音节中间断行, 补空格会造出
    ``/rɪˌspɒnsə ˈbɪləti/`` 这种错误音标. 单行内本就存在的空格
    (多词短语, 如 ``/ˈmɑːkɪt rɪˈsɜːtʃ/``) 会被原样保留.

    另外话题标题偶尔会渗进音标单元格 (如 ``/veɪˈkeɪʃn/\\n词） 45``),
    凡含 CJK 的行一律丢弃.
    """
    kept = []
    for line in restore_radicals(cell).split("\n"):
        line = line.strip()
        if not line:
            continue
        # 含中日韩字符的行是渗进来的标题文本, 不是音标
        if any("一" <= ch <= "鿿" or ch in "（）；：、" for ch in line):
            continue
        kept.append(line)
    return "".join(kept).strip()


def split_analysis(cell: str) -> tuple[str, str]:
    """把 ``中英文解析`` 列拆成 (中文词义, 英文释义).

    原文形如 ``n. 简历\\n英文：a document listing your education...``
    """
    text = join_wrapped_lines(cell)
    marker = re.search(r"英文\s*[：:]\s*", text)
    if marker:
        meaning = text[: marker.start()].strip()
        definition = fix_split_hyphen(text[marker.end() :].strip())
    else:
        meaning, definition = text.strip(), ""

    # 溢出行重建会把词性甩到词义后面, 这里回正: "董事会 n." → "n. 董事会"
    reordered = _POS_TRAILING.match(meaning)
    if reordered and reordered.group(1):
        meaning = f"{reordered.group(2)} {reordered.group(1)}".strip()
    return meaning, definition


def column_bounds(table) -> list[float]:
    """取表格的列 x 边界, 合并同一条线产生的重复边."""
    xs = sorted({round(cell[0], 1) for cell in table.cells} | {round(table.bbox[2], 1)})
    bounds: list[float] = []
    for x in xs:
        if not bounds or x - bounds[-1] > 2:
            bounds.append(x)
    return bounds


def overflow_row(page, table) -> list[str] | None:
    """重建渲染在表格边框之外的那一行.

    表格框底部到页脚之间的文字不属于任何有框单元格, ``extract_tables()``
    会整行丢弃. 这里按列 x 边界把这些词重新归位.
    """
    bounds = column_bounds(table)
    if len(bounds) < 2:
        return None

    words = [
        w
        for w in page.extract_words()
        if w["top"] > table.bbox[3] + 1 and w["top"] < 800
    ]
    if not words:
        return None

    cells = [""] * (len(bounds) - 1)
    lines: dict[int, list] = defaultdict(list)
    for word in words:
        lines[round(word["top"] / 3)].append(word)

    for key in sorted(lines):
        for word in sorted(lines[key], key=lambda w: w["x0"]):
            for index in range(len(bounds) - 1):
                if bounds[index] - 2 <= word["x0"] < bounds[index + 1] - 2:
                    cells[index] += word["text"] + " "
                    break

    cells = [restore_radicals(cell.strip()) for cell in cells]
    if not any(cells):
        return None
    return (cells + [""] * 6)[:6]


def extract_rows(pdf_path: Path) -> list[dict]:
    """抽出全部词条行, 并把跨页断开的续行缝合回去."""
    segments: list[list[str]] = []

    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            tables = page.find_tables()
            if not tables:
                continue

            for table in tables:
                for row in table.extract():
                    segments.append(
                        [restore_radicals(cell or "") for cell in (row + [""] * 6)[:6]]
                    )

            # 溢出区域只可能出现在该页最靠下的表格之后
            lowest = max(tables, key=lambda t: t.bbox[3])
            extra = overflow_row(page, lowest)
            if extra:
                segments.append(extra)

    entries: list[dict] = []
    for cells in segments:
        head = (cells[0] or "").strip()
        if head.startswith("序"):
            continue
        if re.fullmatch(r"\d+", head):
            entries.append({"id": int(head), "cells": list(cells)})
        elif entries and any((cell or "").strip() for cell in cells):
            # 首列为空 = 上一条词条的跨页续行, 逐列追加
            for index in range(6):
                addition = (cells[index] or "").strip()
                if addition:
                    previous = entries[-1]["cells"][index]
                    entries[-1]["cells"][index] = (previous + "\n" + addition).strip()

    return entries


def topic_of(word_id: int) -> str:
    for name, start, end in TOPICS:
        if start <= word_id <= end:
            return name
    raise ValueError(f"id {word_id} falls outside every topic range")


def load_curated_overrides() -> dict[str, dict[str, str]]:
    if not CURATED_OVERRIDES_PATH.exists():
        return {}
    return json.loads(CURATED_OVERRIDES_PATH.read_text(encoding="utf-8"))


def build_vocabulary(entries: list[dict]) -> list[dict]:
    overrides = load_curated_overrides()
    vocabulary = []
    for entry in sorted(entries, key=lambda e: e["id"]):
        cells = entry["cells"]
        word = clean_text(cells[1])
        ipa = clean_ipa(cells[2])
        meaning, definition = split_analysis(cells[3])
        item = {
            "id": entry["id"],
            "topic": topic_of(entry["id"]),
            "word": word,
            "spoken": SPOKEN_OVERRIDES.get(word, word),
            # PDF 提供的是英音标注; 不做不可靠的英美转换
            "ipa": ipa,
            "sourceIpa": ipa,
            "meaning": meaning,
            "definition": definition,
            "example": clean_text(cells[5]),
        }
        item.update(overrides.get(str(entry["id"]), {}))
        vocabulary.append(item)
    return vocabulary


def verify(vocabulary: list[dict]) -> None:
    ids = [item["id"] for item in vocabulary]
    if len(ids) != TOTAL_WORDS:
        raise RuntimeError(f"expected {TOTAL_WORDS} entries, extracted {len(ids)}")
    if ids != list(range(1, TOTAL_WORDS + 1)):
        missing = sorted(set(range(1, TOTAL_WORDS + 1)) - set(ids))
        raise RuntimeError(f"ids are not contiguous; missing: {missing[:20]}")

    for item in vocabulary:
        for field in ("word", "meaning", "example"):
            if not item[field].strip():
                raise RuntimeError(f"id {item['id']} has an empty {field}")

    covered = sum(end - start + 1 for _, start, end in TOPICS)
    if covered != TOTAL_WORDS:
        raise RuntimeError(f"topic ranges cover {covered} ids, expected {TOTAL_WORDS}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--pdf-dir",
        type=Path,
        default=Path("/home/kang/project/yml"),
        help="directory holding the source PDF (its filename bytes are not UTF-8)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "public/data/vocabulary.json",
    )
    args = parser.parse_args()

    # 文件名在磁盘上是 GBK 字节, 不能硬编码, 只能靠 glob 匹配
    matches = sorted(glob.glob(str(args.pdf_dir / "*.pdf")))
    if not matches:
        raise SystemExit(f"no PDF found under {args.pdf_dir}")
    pdf_path = Path(matches[0])
    print(f"reading {len(matches)} candidate PDF(s), using: {pdf_path.name!r}")

    entries = extract_rows(pdf_path)
    print(f"extracted {len(entries)} rows")

    vocabulary = build_vocabulary(entries)
    verify(vocabulary)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(vocabulary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"wrote {len(vocabulary)} entries to {args.out}")
    for name, start, end in TOPICS:
        print(f"  {name:<16} {start:>3}-{end:<3} ({end - start + 1})")


if __name__ == "__main__":
    main()
