"""Generate cached word and example audio for the TOEFL dictation prototype."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--edge-lib", type=Path, required=True)
    parser.add_argument("--voice", default="en-US-AvaNeural")
    parser.add_argument("--force", action="store_true")
    return parser.parse_args()


async def main() -> None:
    args = parse_args()
    sys.path.insert(0, str(args.edge_lib.resolve()))
    import edge_tts  # type: ignore

    project = Path(__file__).resolve().parents[1]
    data_path = project / "public" / "data" / "vocabulary.json"
    word_dir = project / "public" / "audio" / "words"
    example_dir = project / "public" / "audio" / "examples"
    word_dir.mkdir(parents=True, exist_ok=True)
    example_dir.mkdir(parents=True, exist_ok=True)

    vocabulary = json.loads(data_path.read_text(encoding="utf-8"))
    semaphore = asyncio.Semaphore(3)

    async def synthesize(text: str, output: Path, rate: str) -> None:
        if output.exists() and output.stat().st_size > 0 and not args.force:
            return
        async with semaphore:
            communicate = edge_tts.Communicate(
                text=text,
                voice=args.voice,
                rate=rate,
                volume="+0%",
                pitch="+0Hz",
            )
            await communicate.save(str(output))
            print(f"created {output.relative_to(project)}")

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

    await asyncio.gather(*jobs)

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
