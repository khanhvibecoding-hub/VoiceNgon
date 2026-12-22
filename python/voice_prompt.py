"""Native-language prompt validation and lossless library migration (no model loads)."""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import unicodedata
import zipfile

import numpy as np

PROMPT_VERSION = 1
END_PUNCTUATION = ".!?;:。！？…"


def normalize_reference_text(value):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(value or ""))).strip()


def native_language(value):
    code = str(value or "").strip().lower().replace("_", "-").split("-")[0]
    code = {"arb": "ar", "tl": "fil", "nb": "no", "vie": "vi", "eng": "en"}.get(code, code)
    if code in {"auto", "none", "detect"} or not re.fullmatch(r"[a-z]{2,3}", code):
        raise ValueError("Prompt giọng cần một ngôn ngữ cụ thể, không dùng auto.")
    return code


def model_language(value):
    code = native_language(value)
    return "arb" if code == "ar" else code


def validate_prompt_language(stored, requested):
    if native_language(stored) != native_language(requested):
        raise ValueError(f"Ngôn ngữ prompt ({stored}) không khớp ngôn ngữ voice ({requested}).")


def canonical_tokens(value):
    tokens = np.asarray(value)
    if tokens.ndim != 2:
        raise ValueError(f"Prompt phải có 2 chiều, nhận {tokens.shape}")
    if tokens.shape[0] == 8 and tokens.shape[1] != 8:
        tokens = tokens.T
    if tokens.shape[1] != 8 or not tokens.shape[0]:
        raise ValueError(f"Prompt cần 8 codebook và ít nhất 1 frame, nhận {tokens.shape}")
    if not np.issubdtype(tokens.dtype, np.integer) or tokens.min() < 0 or tokens.max() >= 1024:
        raise ValueError("Prompt có audio token không hợp lệ.")
    return tokens.astype(np.int32, copy=False)


def load_prompt(path, ref_text, language):
    with np.load(path, allow_pickle=False) as payload:
        if "language" not in payload:
            raise ValueError("Prompt chưa được chuẩn hoá ngôn ngữ. Chạy voice_prompt.py --apply trước.")
        validate_prompt_language(str(payload["language"].item()), language)
        tokens = canonical_tokens(payload["ref_audio_tokens"])
        # The current profile transcript is authoritative after a user correction.
        text = normalize_reference_text(ref_text or str(payload["ref_text"].item()))
        rms = float(payload["ref_rms"].item()) if "ref_rms" in payload else None
    if not text:
        raise ValueError("Transcript tham chiếu trống.")
    if rms is not None and (not np.isfinite(rms) or rms < 0):
        raise ValueError("RMS của prompt không hợp lệ.")
    return tokens, text, rms


def audit_library(root):
    root = root.resolve()
    voices = json.loads((root / "data/voices.json").read_text())
    counts = collections.Counter()
    warnings, errors, plans = [], [], []
    seen = {}
    for voice in voices:
        try:
            language = native_language(voice.get("languageCode"))
            text = normalize_reference_text(voice.get("refText"))
            if not text:
                raise ValueError("Transcript trống")
            reference = (root / voice["refAudioPath"]).resolve()
            if not reference.is_file():
                raise ValueError("Thiếu audio tham chiếu")
            counts[language] += 1
            voice.update(languageCode=language, omnivoiceLanguageCode=model_language(language),
                         languagePolicy="native-only", refText=text)
            stored = voice.get("voiceClonePromptPath")
            if not stored:
                warnings.append({"id": voice["id"], "reason": "encode_on_first_use"})
                continue
            path = (root / stored).resolve()
            if not path.is_relative_to(root / "data/voice-prompts") or path.suffix != ".npz":
                raise ValueError("Prompt nằm ngoài data/voice-prompts hoặc không phải NPZ")
            identity = (language, text)
            if path in seen:
                if seen[path] != identity:
                    raise ValueError("Prompt dùng chung nhưng khác ngôn ngữ/transcript")
                continue
            seen[path] = identity
            with np.load(path, allow_pickle=False) as source:
                payload = {key: source[key] for key in source.files}
            tokens = canonical_tokens(payload["ref_audio_tokens"])
            previous = normalize_reference_text(str(payload["ref_text"].item()))
            if previous.rstrip(END_PUNCTUATION) != text.rstrip(END_PUNCTUATION):
                raise ValueError("Transcript NPZ khác hồ sơ; cần đối chiếu audio, không tự viết lại")
            if "language" in payload:
                validate_prompt_language(str(payload["language"].item()), language)
            rms = float(payload["ref_rms"].item()) if "ref_rms" in payload else None
            if rms is not None and (not np.isfinite(rms) or rms < 0):
                raise ValueError("RMS không hợp lệ")
            duration = len(tokens) / 25
            if not 3 <= duration <= 10:
                warnings.append({"id": voice["id"], "language": language,
                                 "reason": "reference_duration", "seconds": duration})
            changes = ("language" not in payload or "prompt_version" not in payload
                       or str(payload["ref_text"].item()) != text
                       or payload["ref_audio_tokens"].shape != tokens.shape
                       or payload["ref_audio_tokens"].dtype != np.int32)
            if changes:
                plans.append((path, text, language, hashlib.sha256(tokens.tobytes()).hexdigest()))
        except Exception as error:
            errors.append({"id": voice.get("id"), "error": str(error)})
    return voices, plans, {"voices": len(voices), "prompts": len(seen), "languages": dict(counts),
                           "promptsToNormalize": len(plans), "warnings": warnings, "errors": errors}


def prune_plan(root, voices, warnings):
    root = root.resolve()
    ids = {item["id"] for item in warnings if item["reason"] == "reference_duration"}
    removed = [voice for voice in voices if voice["id"] in ids]
    retained = [voice for voice in voices if voice["id"] not in ids]
    fields = ("refAudioPath", "voiceClonePromptPath")
    protected = {(root / voice[field]).resolve() for voice in retained for field in fields if voice.get(field)}
    candidates = {(root / voice[field]).resolve() for voice in removed for field in fields if voice.get(field)}
    allowed_roots = [(root / "data" / directory).resolve() for directory in ("voice-assets", "voice-prompts")]
    assets = []
    for path in sorted(candidates - protected):
        if not path.is_file() or not any(path.is_relative_to(folder) for folder in allowed_roots):
            raise ValueError(f"Không thể xác nhận file cần dọn: {path}")
        assets.append(path)
    # Previews are not currently present; don't guess names or remove history WAVs.
    if (root / "data/voice-previews").exists():
        raise ValueError("Có thư mục preview; cần kiểm kê tham chiếu trước khi dọn.")
    return retained, removed, assets


def migrate(root, report_path, apply=False, prune=False, expected_prune_count=None):
    voices, plans, report = audit_library(root)
    report["applied"] = False
    removed, assets = [], []
    if prune and not report["errors"]:
        voices, removed, assets = prune_plan(root, voices, report["warnings"])
        retained_paths = {(root / voice["voiceClonePromptPath"]).resolve() for voice in voices if voice.get("voiceClonePromptPath")}
        plans = [plan for plan in plans if plan[0] in retained_paths]
        report.update(removedVoices=len(removed), retainedVoices=len(voices),
                      removedIds=[voice["id"] for voice in removed], removedFiles=len(assets),
                      removedBytes=sum(path.stat().st_size for path in assets),
                      retainedLanguages=dict(collections.Counter(voice["languageCode"] for voice in voices)),
                      promptsToNormalize=len(plans))
        if apply and (expected_prune_count is None or len(removed) != expected_prune_count):
            report["errors"].append({"error": "Số giọng loại không khớp số lượng đã kiểm kê"})
    if apply and not report["errors"]:
        # One recoverable archive outside the checkout; never duplicate audio assets.
        trash = Path.home() / ".Trash"
        if prune and not trash.is_dir():
            raise ValueError("Không tìm thấy Thùng rác của người dùng")
        backup_dir = Path(tempfile.mkdtemp(prefix="VoiceNgon-prompts-", dir=trash if prune else None))
        backup_path = backup_dir / "before-normalization.zip"
        voices_path = root / "data/voices.json"
        with zipfile.ZipFile(backup_path, "w", compression=zipfile.ZIP_DEFLATED) as backup:
            backup.write(voices_path, "data/voices.json")
            for path, _, _, _ in plans:
                backup.write(path, str(path.relative_to(root)))
        report["backup"] = str(backup_path)
        report["trashDirectory"] = str(backup_dir) if prune else None
        (backup_dir / "removed-voices.json").write_text(json.dumps(removed, ensure_ascii=False, indent=2) + "\n")
        for path in assets:
            destination = backup_dir / path.relative_to(root)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(path), str(destination))
        for path, text, language, digest in plans:
            with np.load(path, allow_pickle=False) as source:
                payload = {key: source[key] for key in source.files}
            payload.update(ref_audio_tokens=canonical_tokens(payload["ref_audio_tokens"]),
                           ref_text=np.asarray(text), language=np.asarray(language),
                           prompt_version=np.asarray(PROMPT_VERSION, dtype=np.int32))
            temporary = path.with_suffix(f".{os.getpid()}.tmp")
            try:
                with temporary.open("wb") as output:
                    np.savez_compressed(output, **payload)
                tokens, _, _ = load_prompt(temporary, text, language)
                if hashlib.sha256(tokens.tobytes()).hexdigest() != digest:
                    raise ValueError("Audio tokens thay đổi ngoài dự kiến")
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        temporary = voices_path.with_suffix(f".{os.getpid()}.tmp")
        temporary.write_text(json.dumps(voices, ensure_ascii=False, separators=(",", ":")) + "\n")
        os.replace(temporary, voices_path)
        report["applied"] = True
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({**{k: v for k, v in report.items() if k not in {"warnings", "errors", "removedIds"}},
                      "warnings": len(report["warnings"]), "errors": report["errors"],
                      "report": str(report_path)}, ensure_ascii=False))
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--prune-outside-range", action="store_true")
    parser.add_argument("--expected-prune-count", type=int)
    args = parser.parse_args()
    raise SystemExit(migrate(args.root.resolve(), args.report, args.apply, args.prune_outside_range, args.expected_prune_count))
