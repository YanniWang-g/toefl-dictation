"""Generate cached word and example audio for the TOEFL dictation prototype."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    # edge-tts 现在是正规 pip 包, 只有使用本地副本时才需要这个参数
    parser.add_argument("--edge-lib", type=Path, default=None)
    parser.add_argument("--voice", default="en-US-AvaNeural")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--concurrency", type=int, default=6)
    parser.add_argument("--retries", type=int, default=3)
    return parser.parse_args()


async def main() -> None:
    args = parse_args()
    if args.edge_lib is not None:
        sys.path.insert(0, str(args.edge_lib.resolve()))
    import edge_tts  # type: ignore

    project = Path(__file__).resolve().parents[1]
    data_path = project / "public" / "data" / "vocabulary.json"
    word_dir = project / "public" / "audio" / "words"
    example_dir = project / "public" / "audio" / "examples"
    word_dir.mkdir(parents=True, exist_ok=True)
    example_dir.mkdir(parents=True, exist_ok=True)

    vocabulary = json.loads(data_path.read_text(encoding="utf-8"))
    semaphore = asyncio.Semaphore(args.concurrency)
    done = 0
    total = len(vocabulary) * 2

    async def synthesize(text: str, output: Path, rate: str) -> None:
        nonlocal done
        if output.exists() and output.stat().st_size > 0 and not args.force:
            done += 1
            return
        async with semaphore:
            # 网络合成偶发失败, 逐次退避重试; 单条失败不能拖垮整批
            for attempt in range(1, args.retries + 1):
                try:
                    communicate = edge_tts.Communicate(
                        text=text,
                        voice=args.voice,
                        rate=rate,
                        volume="+0%",
                        pitch="+0Hz",
                    )
                    await communicate.save(str(output))
                    if output.stat().st_size == 0:
                        raise RuntimeError("empty output")
                    break
                except Exception as error:  # noqa: BLE001 - retried then reported
                    output.unlink(missing_ok=True)
                    if attempt == args.retries:
                        print(f"FAILED {output.name}: {error}", file=sys.stderr)
                        return
                    await asyncio.sleep(2**attempt)
        done += 1
        if done % 50 == 0:
            print(f"progress {done}/{total}", flush=True)

    jobs = []
    for item in vocabulary:
        number = f"{item['id']:04d}"
        jobs.append(
            synthesize(
                item.get("spoken", item["word"]),
                word_dir / f"{number}-word.mp3",
                "-12%",
            )
        )
        jobs.append(
            synthesize(
                item["example"],
                example_dir / f"{number}-example.mp3",
                "-4%",
            )
        )

    # return_exceptions 必须为 True, 否则 1600 个任务里任意一个抛错都会丢弃其余结果
    await asyncio.gather(*jobs, return_exceptions=True)

    missing = [
        str(path.relative_to(project))
        for item in vocabulary
        for path in (
            word_dir / f"{item['id']:04d}-word.mp3",
            example_dir / f"{item['id']:04d}-example.mp3",
        )
        if not path.exists() or path.stat().st_size == 0
    ]
    if missing:
        raise RuntimeError(f"Missing audio files: {missing}")
    print(f"verified {len(vocabulary) * 2} audio files with voice {args.voice}")


if __name__ == "__main__":
    asyncio.run(main())
