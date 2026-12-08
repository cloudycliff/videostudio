#!/usr/bin/env python3
"""Synthesize per-line voice with edge-tts and emit audio_meta.json.

Output (relative to the project dir):
  audio/lines/L01.mp3|wav
  audio/voice_full.wav
  audio/audio_meta.json
"""
from __future__ import annotations

import argparse
import asyncio
import json
import subprocess
import sys
import wave
from pathlib import Path

import edge_tts

SR = 48000
TAIL_S = 0.4


def ffmpeg(args: list[str]) -> None:
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
        check=True,
    )


async def synth_line(text: str, voice: str, rate: str, mp3_path: Path) -> list[dict]:
    communicate = edge_tts.Communicate(text, voice, rate=rate)
    words: list[dict] = []
    with open(mp3_path, "wb") as fh:
        async for chunk in communicate.stream():
            kind = chunk.get("type")
            if kind == "audio":
                fh.write(chunk["data"])
            elif kind == "WordBoundary":
                offset = chunk["offset"] / 1e7
                duration = chunk["duration"] / 1e7
                words.append({"w": chunk["text"], "s": offset, "e": offset + duration})
    return words


def wav_info(path: Path) -> tuple[int, int, int, int]:
    with wave.open(str(path), "rb") as w:
        return w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--bpm", type=float, default=90.0)
    ap.add_argument("--lead", type=float, default=0.0, help="leading silence for intro")
    ap.add_argument("--tail", type=float, default=0.0, help="trailing silence for outro")
    ap.add_argument("--config-hash", default="", help="hash of script + audio config")
    args = ap.parse_args()

    pdir = Path(args.project).resolve()
    project = json.loads((pdir / "project.json").read_text(encoding="utf-8"))
    script = json.loads((pdir / "script.json").read_text(encoding="utf-8"))
    audio_cfg = project.get("audio", {})

    voice = audio_cfg.get("voice", "zh-CN-XiaoxiaoNeural")
    rate = audio_cfg.get("rate", "+0%")
    fps = args.fps

    outdir = pdir / "audio"
    linesdir = outdir / "lines"
    linesdir.mkdir(parents=True, exist_ok=True)

    lines_out: list[dict] = []
    clips: list[tuple[Path, float]] = []
    cursor = float(args.lead)

    for line in script["lines"]:
        lid = line["id"]
        text = line["text"]
        mp3 = linesdir / f"{lid}.mp3"
        wav = linesdir / f"{lid}.wav"
        words = asyncio.run(synth_line(text, voice, rate, mp3))
        ffmpeg(["-i", str(mp3), "-ar", str(SR), "-ac", "1", str(wav)])
        sr, ch, sw, nf = wav_info(wav)
        if (sr, ch, sw) != (SR, 1, 2):
            raise RuntimeError(f"unexpected wav format for {wav}: {(sr, ch, sw)}")
        duration = nf / sr
        start, end = cursor, cursor + duration
        pause = float(line.get("pauseAfterS", 0.28))
        lines_out.append(
            {
                "id": lid,
                "text": text,
                "startS": start,
                "endS": end,
                "pauseAfterS": pause,
                "words": [
                    {"w": w["w"], "s": start + w["s"], "e": start + w["e"]} for w in words
                ],
            }
        )
        clips.append((wav, pause))
        cursor = end + pause
        print(f"[tts] {lid} {duration:.2f}s -> {end:.2f}s")

    tail = float(args.tail) if args.tail > 0 else TAIL_S
    total = cursor + tail

    full = outdir / "voice_full.wav"
    with wave.open(str(full), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(SR)
        out.writeframes(b"\x00\x00" * int(round(float(args.lead) * SR)))
        for wav, pause in clips:
            with wave.open(str(wav), "rb") as w:
                out.writeframes(w.readframes(w.getnframes()))
            out.writeframes(b"\x00\x00" * int(round(pause * SR)))
        out.writeframes(b"\x00\x00" * int(round(tail * SR)))

    def q(x: float) -> float:
        return round(x * fps) / fps

    for line in lines_out:
        line["startS"] = round(q(line["startS"]), 4)
        line["endS"] = round(q(line["endS"]), 4)
        line["words"] = [
            {"w": w["w"], "s": round(q(w["s"]), 4), "e": round(q(w["e"]), 4)}
            for w in line["words"]
        ]
        line["captionLines"] = []

    grid = 60.0 / args.bpm
    downbeats: list[float] = []
    t = 0.0
    while t <= total:
        downbeats.append(round(q(t), 4))
        t += grid * 4

    meta = {
        "schemaVersion": 1,
        "fps": fps,
        "configHash": args.config_hash,
        "durationS": round(q(total), 4),
        "voice": {"provider": "edge-tts", "voice": voice, "rate": rate},
        "lines": lines_out,
        "beats": {
            "bpm": args.bpm,
            "gridS": round(grid, 4),
            "downbeats": downbeats,
            "source": "bpm-constant",
        },
        "quantize": {"start": "floor", "end": "ceil", "beats": "nearest"},
    }
    (outdir / "audio_meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"[tts] total {total:.2f}s, {len(lines_out)} lines -> {full}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
