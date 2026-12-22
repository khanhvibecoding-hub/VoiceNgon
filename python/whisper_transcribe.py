#!/usr/bin/env python3
"""Standalone faster-whisper entrypoint used to build VoiceNgon's bundled runtime."""

from __future__ import annotations

import argparse
import json
import multiprocessing
import os
import sys
from pathlib import Path

from runtime_paths import resource_path, writable_data_path


MODEL_REPOS = {
    "tiny": "Systran/faster-whisper-tiny",
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v1": "Systran/faster-whisper-large-v1",
    "large-v2": "Systran/faster-whisper-large-v2",
    "large-v3": "Systran/faster-whisper-large-v3",
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
}
DEFAULT_MODEL = "large-v3-turbo"


def import_whisper_model():
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception as error:
        print(f"Unable to import faster_whisper: {error}", file=sys.stderr)
        raise
    return WhisperModel


def safe_model_dir_name(model_size: str) -> str:
    normalized = (model_size or DEFAULT_MODEL).strip().replace("\\", "/").rstrip("/")
    return (normalized.split("/")[-1] if "/" in normalized else f"faster-whisper-{normalized}").replace(":", "-")


def local_model_dir(args: argparse.Namespace) -> Path:
    model_dir = args.model_dir or resource_path(os.path.join("vendor", "whisper", "models"))
    return Path(model_dir).expanduser().resolve() / safe_model_dir_name(args.model_size)


def writable_model_dir(args: argparse.Namespace) -> Path:
    # Build-time --download-model deliberately honors its staging directory.
    # A frozen worker used by the app must keep any fallback cache in APPDATA,
    # even when Node passes the read-only bundled model directory.
    if args.download_model and args.model_dir:
        model_dir = args.model_dir
    elif getattr(sys, "frozen", False) or os.environ.get("VOICE_NGON_PACKAGED") == "true":
        model_dir = writable_data_path(os.path.join("models", "whisper"))
    else:
        model_dir = args.model_dir or writable_data_path(os.path.join("models", "whisper"))
    return Path(model_dir).expanduser().resolve()


def repo_id_for_model(model_size: str) -> str:
    normalized = (model_size or DEFAULT_MODEL).strip()
    return normalized if "/" in normalized else MODEL_REPOS.get(normalized, f"Systran/faster-whisper-{normalized}")


def env_int(name: str, fallback: int) -> int:
    try:
        return int(os.environ.get(name, str(fallback)) or fallback)
    except (TypeError, ValueError):
        return fallback


def resolve_model_name_or_path(args: argparse.Namespace) -> str:
    explicit_path = Path(args.model_size).expanduser()
    if explicit_path.exists():
        return str(explicit_path.resolve())
    local_dir = local_model_dir(args)
    if (local_dir / "model.bin").exists() and (local_dir / "config.json").exists():
        return str(local_dir)
    return args.model_size


def clean_text(value: object) -> str:
    return str(value or "").replace("\n", " ").strip()


def collect_words(segments: list[object]) -> list[dict[str, object]]:
    words: list[dict[str, object]] = []
    for segment in segments:
        for word in getattr(segment, "words", None) or []:
            text = clean_text(getattr(word, "word", ""))
            if not text:
                continue
            start = float(getattr(word, "start", 0) or 0)
            end = max(start + 0.03, float(getattr(word, "end", start + 0.03) or start + 0.03))
            words.append({
                "word": text,
                "start": round(start, 3),
                "end": round(end, 3),
                "probability": round(float(getattr(word, "probability", 0) or 0), 4),
            })
    return words


def srt_timestamp(seconds: float) -> str:
    milliseconds = max(0, round(float(seconds or 0) * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{whole_seconds:02d},{millis:03d}"


def write_srt(segments: list[object], output_path: Path) -> None:
    cues: list[str] = []
    for index, segment in enumerate(segments, start=1):
        text = clean_text(getattr(segment, "text", ""))
        if not text:
            continue
        start = float(getattr(segment, "start", 0) or 0)
        end = max(start, float(getattr(segment, "end", start) or start))
        cues.append(f"{index}\n{srt_timestamp(start)} --> {srt_timestamp(end)}\n{text}")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n\n".join(cues) + ("\n" if cues else ""), encoding="utf-8")


def build_model(args: argparse.Namespace):
    WhisperModel = import_whisper_model()
    model_dir = writable_model_dir(args)
    model_dir.mkdir(parents=True, exist_ok=True)
    options = {
        "device": args.device,
        "compute_type": args.compute_type,
        "download_root": str(model_dir),
    }
    if args.cpu_threads:
        options["cpu_threads"] = args.cpu_threads
    return WhisperModel(
        resolve_model_name_or_path(args),
        **options,
    )


def download_model_files(args: argparse.Namespace) -> Path:
    from huggingface_hub import snapshot_download  # type: ignore

    destination = writable_model_dir(args) / safe_model_dir_name(args.model_size)
    destination.mkdir(parents=True, exist_ok=True)
    kwargs = {"repo_id": repo_id_for_model(args.model_size), "local_dir": str(destination)}
    try:
        snapshot_download(**kwargs, local_dir_use_symlinks=False)
    except TypeError:
        snapshot_download(**kwargs)
    return destination


def language_arg(value: str) -> str | None:
    normalized = (value or "auto").strip().lower()
    return None if normalized in {"", "auto", "detect"} else {"fil": "tl"}.get(normalized, normalized)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Transcribe audio with VoiceNgon's bundled faster-whisper runtime.")
    parser.add_argument("audio_path", nargs="?", help="Audio file to transcribe.")
    parser.add_argument("--output-srt", help="Path to write the raw SRT output.")
    parser.add_argument("--output-words", help="Path to write word timing JSON output.")
    parser.add_argument("--metadata", help="Path to write transcription metadata JSON.")
    parser.add_argument("--model-size", default=os.environ.get("WHISPER_MODEL", DEFAULT_MODEL))
    parser.add_argument("--model-dir", default=os.environ.get("WHISPER_MODEL_DIR"))
    parser.add_argument("--language", default=os.environ.get("WHISPER_LANGUAGE", "auto"))
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default=os.environ.get("WHISPER_COMPUTE_TYPE", "int8"))
    parser.add_argument("--cpu-threads", type=int, default=env_int("WHISPER_CPU_THREADS", 0))
    parser.add_argument("--beam-size", type=int, default=env_int("WHISPER_BEAM_SIZE", 5))
    parser.add_argument("--vad-filter", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--download-model", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.self_test:
        import_whisper_model()
        print(json.dumps({"ok": True, "runtime": "faster_whisper"}, ensure_ascii=False))
        return 0

    if args.download_model:
        model_path = download_model_files(args)
        args.model_size = str(model_path)
        build_model(args)
        print(json.dumps({"ok": True, "modelPath": str(model_path)}, ensure_ascii=False))
        return 0

    if not args.audio_path or not args.output_words:
        raise SystemExit("Missing audio_path or --output-words")

    audio_path = Path(args.audio_path).expanduser().resolve()
    words_path = Path(args.output_words).expanduser().resolve()
    metadata_path = Path(args.metadata).expanduser().resolve() if args.metadata else None
    model = build_model(args)
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=language_arg(args.language),
        beam_size=max(1, args.beam_size),
        word_timestamps=True,
        vad_filter=bool(args.vad_filter),
        condition_on_previous_text=True,
    )
    segments = list(segments_iter)
    words = collect_words(segments)
    words_path.parent.mkdir(parents=True, exist_ok=True)
    words_path.write_text(json.dumps(words, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.output_srt:
        write_srt(segments, Path(args.output_srt).expanduser().resolve())
    if metadata_path:
        metadata_path.parent.mkdir(parents=True, exist_ok=True)
        metadata_path.write_text(json.dumps({
            "language": getattr(info, "language", None),
            "languageProbability": getattr(info, "language_probability", None),
            "duration": getattr(info, "duration", None),
            "modelSize": args.model_size,
            "device": args.device,
            "computeType": args.compute_type,
            "wordCount": len(words),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "wordsPath": str(words_path), "wordCount": len(words)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        multiprocessing.freeze_support()
        raise SystemExit(main())
    except Exception as error:
        print(f"Whisper transcription failed: {error}", file=sys.stderr)
        raise
