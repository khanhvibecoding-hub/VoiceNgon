#!/usr/bin/env python3
"""MLX-only OmniVoice JSONL worker optimized for Apple Silicon."""

from __future__ import annotations

import json
import math
import os
import random
import re
import sys
import traceback
import types
from collections import OrderedDict
from pathlib import Path
from typing import Any

import numpy as np
from voice_prompt import canonical_tokens, load_prompt, model_language, normalize_reference_text, validate_prompt_language

MODEL = None
MX = None
MODEL_ID = ""


def _prompt_cache_limit() -> int:
    try:
        return max(1, int(os.getenv("OMNIVOICE_PROMPT_CACHE_SIZE", "32")))
    except ValueError:
        return 32


PROMPT_CACHE_LIMIT = _prompt_cache_limit()
VOICE_CLONE_PROMPTS: OrderedDict[str, Any] = OrderedDict()
MODEL_DTYPE = "bfloat16"
DEVICE = "metal"
END_PUNCTUATION = frozenset(".!?;:。！？…")
VIETNAMESE_LANGUAGE_CODES = frozenset({"vi", "vie", "vietnamese"})
VIETNAMESE_LETTERS = frozenset("ăâđêôơưĂÂĐÊÔƠƯ")
COMMON_UPPERCASE_ACRONYMS = frozenset({
    "AI", "API", "ASR", "CPU", "CSS", "CEO", "GPU", "HTML", "HTTP", "HTTPS",
    "JSON", "KPI", "LLM", "MCP", "MLX", "MP3", "MP4", "OCR", "OV", "PDF",
    "RAM", "SDK", "SFX", "SQL", "SRT", "STT", "TTS", "URL", "USB", "UX",
    "UI", "VTT", "WAV", "XML",
})


class _TokenizerResult:
    def __init__(self, input_ids: Any):
        self.input_ids = input_ids


class _MlxTextTokenizer:
    """Minimal Hugging Face-compatible wrapper backed by tokenizers only."""

    def __init__(self, tokenizer_path: Path):
        from tokenizers import Tokenizer

        self._tokenizer = Tokenizer.from_file(str(tokenizer_path))

    def __call__(self, text: str, add_special_tokens: bool = True, return_tensors: str | None = None):
        token_ids = self._tokenizer.encode(str(text), add_special_tokens=add_special_tokens).ids
        if return_tensors == "np":
            return _TokenizerResult(np.asarray([token_ids], dtype=np.int64))
        return _TokenizerResult(token_ids)


def _mlx_post_load_hook(model: Any, model_path: Path) -> Any:
    """Load both tokenizers without importing Transformers or PyTorch."""
    import mlx_audio
    from mlx_audio.codec.models.higgs_audio.higgs_audio import HiggsAudioTokenizer

    # mlx-audio's ``stt.models`` package eagerly imports every ASR architecture,
    # including optional Transformers/PyTorch models. Higgs only needs wav2vec,
    # so expose the package path without executing that broad __init__ module.
    models_package = "mlx_audio.stt.models"
    if models_package not in sys.modules:
        namespace = types.ModuleType(models_package)
        namespace.__package__ = models_package
        namespace.__path__ = [str(Path(mlx_audio.__file__).resolve().parent / "stt" / "models")]
        sys.modules[models_package] = namespace

    model.text_tokenizer = _MlxTextTokenizer(Path(model_path) / "tokenizer.json")
    model.audio_tokenizer = HiggsAudioTokenizer.from_pretrained(str(model_path))
    return model


class WorkerFailure(Exception):
    def __init__(self, message: str, code: str = "omnivoice_error", details: Any = None):
        super().__init__(message)
        self.code = code
        self.details = details


def emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(message: str) -> None:
    print(f"[VoiceNgon MLX worker] {message}", file=sys.stderr, flush=True)


def _is_vietnamese_context(text: str, language: Any = None) -> bool:
    language_code = str(language if language is not None else "").strip().lower().replace("_", "-")
    if language_code in {"", "auto", "detect"}:
        return any(character in VIETNAMESE_LETTERS for character in text)
    return language_code in VIETNAMESE_LANGUAGE_CODES or language_code.startswith("vi-")


def _starts_sentence(text: str, start: int) -> bool:
    prefix = text[:start].rstrip()
    return not prefix or prefix[-1] in ".!?…:。！？"


def prepare_synthesis_text(value: Any, language: Any = None) -> str:
    """Preserve Vietnamese casing semantics while flattening paragraph breaks."""
    text = str(value if value is not None else "").strip()
    if _is_vietnamese_context(text, language):
        replacements: list[tuple[int, int, str]] = []
        for match in re.finditer(r"\S+", text):
            token = match.group(0)
            if "[" in token or "]" in token or any(character.isdigit() for character in token):
                continue
            letters = [character for character in token if character.isalpha() and character.lower() != character.upper()]
            core = "".join(character for character in token if character.isalpha())
            if len(letters) < 2 or not all(character.isupper() for character in letters) or core.upper() in COMMON_UPPERCASE_ACRONYMS:
                continue
            normalized = token.lower()
            if _starts_sentence(text, match.start()):
                for index, character in enumerate(normalized):
                    if character.isalpha():
                        normalized = normalized[:index] + character.upper() + normalized[index + 1:]
                        break
            replacements.append((match.start(), match.end(), normalized))
        for start, end, replacement in reversed(replacements):
            text = text[:start] + replacement + text[end:]
    return re.sub(r"[\r\n]+", " ", text)


def _configure_mlx_memory(mlx_core: Any) -> None:
    """Wire MLX buffers (48GB RAM) so weights are not paged out between requests."""
    try:
        info = mlx_core.device_info() if hasattr(mlx_core, "device_info") else mlx_core.metal.device_info()
        limit = int(info["max_recommended_working_set_size"])
        mlx_core.set_wired_limit(limit)
        log(f"MLX wired limit={limit / 1024 ** 3:.1f}GB")
    except Exception as error:  # an unsupported MLX build must not block loading
        log(f"MLX wired limit skipped: {error}")


def load_model():
    global MODEL, MX, MODEL_ID
    if MODEL is not None:
        return MODEL

    emit({"type": "event", "event": "loading"})
    try:
        import mlx.core as mlx_core
        from mlx_audio.tts.utils import load
        from mlx_audio.tts.models.omnivoice.omnivoice import Model as MlxOmniVoiceModel
    except ModuleNotFoundError as error:
        raise WorkerFailure(
            "Chưa cài MLX-Audio trong Python environment. Cài mlx-audio vào runtime Apple Silicon rồi thử lại.",
            "mlx_not_installed",
            str(error),
        ) from error
    except Exception as error:
        raise WorkerFailure(
            "Không import được MLX-Audio. Kiểm tra phiên bản mlx/mlx-audio.",
            "mlx_import_error",
            str(error),
        ) from error

    _configure_mlx_memory(mlx_core)
    configured_model = os.getenv("OMNIVOICE_MLX_MODEL", "").strip()
    model_id = configured_model or "mlx-community/OmniVoice-bf16"
    log(f"loading MLX-Audio model={model_id}")
    try:
        original_post_load_hook = MlxOmniVoiceModel.post_load_hook
        MlxOmniVoiceModel.post_load_hook = staticmethod(_mlx_post_load_hook)
        try:
            model = load(model_id, lazy=False)
        finally:
            MlxOmniVoiceModel.post_load_hook = original_post_load_hook
    except Exception as error:
        raise WorkerFailure(
            "Không load được model OmniVoice MLX. Kiểm tra model cache/Hugging Face và phiên bản MLX-Audio.",
            "mlx_model_load_error",
            str(error),
        ) from error

    if getattr(model, "text_tokenizer", None) is None or getattr(model, "audio_tokenizer", None) is None:
        raise WorkerFailure(
            "Model OmniVoice MLX chưa có đủ text/audio tokenizer.",
            "mlx_tokenizer_missing",
        )

    MODEL = model
    MX = mlx_core
    MODEL_ID = model_id
    emit({
        "type": "ready",
        "backend": "mlx",
        "model": MODEL_ID,
        "sampleRate": MODEL.sample_rate,
        "device": DEVICE,
        "dtype": MODEL_DTYPE,
    })
    return MODEL


def _prompt_cache_key(ref_audio: str, ref_text: str) -> str:
    try:
        stat = Path(ref_audio).stat()
        return f"{os.path.abspath(ref_audio)}:{stat.st_mtime_ns}:{stat.st_size}:{ref_text}"
    except OSError:
        return f"{os.path.abspath(ref_audio)}:{ref_text}"


def _cache_voice_clone_prompt(key: str, prompt: Any) -> Any:
    VOICE_CLONE_PROMPTS[key] = prompt
    VOICE_CLONE_PROMPTS.move_to_end(key)
    while len(VOICE_CLONE_PROMPTS) > PROMPT_CACHE_LIMIT:
        VOICE_CLONE_PROMPTS.popitem(last=False)
    return prompt


def _add_reference_punctuation(value: str) -> str:
    """Keep the reference transcript aligned with OmniVoice prompt handling."""
    text = normalize_reference_text(value)
    if text and text[-1] not in END_PUNCTUATION:
        text += "."
    return text


def _prompt_payload(tokens: Any, ref_text: str, ref_rms: Any = None) -> dict[str, Any]:
    """Normalize a prompt to the MLX [time, codebook] layout."""
    prompt_tokens = MX.array(canonical_tokens(tokens))
    MX.eval(prompt_tokens)
    try:
        normalized_rms = float(ref_rms) if ref_rms is not None else None
    except (TypeError, ValueError):
        normalized_rms = None
    return {
        "tokens": prompt_tokens,
        "ref_text": _add_reference_punctuation(ref_text),
        "ref_rms": normalized_rms,
    }


def _load_serialized_voice_clone_prompt(prompt_path: str, fallback_ref_text: str, language: str) -> dict[str, Any]:
    """Load a compact NumPy prompt without importing PyTorch."""
    resolved_path = os.path.abspath(prompt_path)
    if not os.path.isfile(resolved_path):
        raise WorkerFailure("Voice clone prompt không còn tồn tại.", "voice_prompt_missing", resolved_path)

    try:
        tokens, ref_text, ref_rms = load_prompt(resolved_path, fallback_ref_text, language)
        return _prompt_payload(tokens, ref_text, ref_rms)
    except WorkerFailure:
        raise
    except Exception as error:
        raise WorkerFailure(
            "Không đọc được VoiceClonePrompt dùng chung của OmniVoice.",
            "mlx_voice_prompt_error",
            str(error),
        ) from error


def _load_reference_voice_clone_prompt(ref_audio: str, ref_text: str, language: str) -> dict[str, Any]:
    """Encode a reference with MLX and cache the prompt in memory."""
    model = load_model()
    resolved_audio = os.path.abspath(str(ref_audio))
    if not os.path.isfile(resolved_audio):
        raise WorkerFailure(
            "File tham chiếu của voice clone không còn tồn tại.",
            "voice_reference_missing",
            resolved_audio,
        )

    key = f"audio:{language}:{_prompt_cache_key(resolved_audio, ref_text)}"
    cached = VOICE_CLONE_PROMPTS.get(key)
    if cached is not None:
        VOICE_CLONE_PROMPTS.move_to_end(key)
        return cached

    try:
        from mlx_audio.audio_io import read as audio_read
        from mlx_audio.resample import sinc_resample
        from mlx_audio.tts.models.omnivoice.utils import _remove_silence

        audio, sample_rate = audio_read(resolved_audio, dtype="float32", always_2d=True)
        mono = audio.mean(axis=1).astype(np.float32)
        if sample_rate != 24000:
            mono = np.asarray(sinc_resample(MX.array(mono), sample_rate, 24000), dtype=np.float32)
        ref_rms = float(np.sqrt(np.mean(mono**2)))
        if 0 < ref_rms < 0.1:
            mono = mono * (0.1 / ref_rms)
        mono = _remove_silence(mono, 24000, mid_sil=200, lead_sil=100, trail_sil=200)
        prompt = model.audio_tokenizer.encode(MX.array(mono)[None, :, None])[0]
        MX.eval(prompt)
        prompt = _prompt_payload(prompt, ref_text, ref_rms)
    except Exception as error:
        raise WorkerFailure(
            "Không encode được reference voice bằng MLX-Audio.",
            "mlx_voice_prompt_error",
            str(error),
        ) from error

    return _cache_voice_clone_prompt(key, prompt)


def load_voice_clone_prompt(ref_audio: str, ref_text: str, language: str, prompt_path: str | None = None) -> dict[str, Any]:
    """Prefer a precomputed MLX prompt, then encode the reference once."""
    load_model()
    if prompt_path and prompt_path.lower().endswith(".npz"):
        key = f"file:{language}:{_prompt_cache_key(prompt_path, ref_text)}"
        cached = VOICE_CLONE_PROMPTS.get(key)
        if cached is not None:
            VOICE_CLONE_PROMPTS.move_to_end(key)
            return cached
        prompt = _load_serialized_voice_clone_prompt(prompt_path, ref_text, language)
        return _cache_voice_clone_prompt(key, prompt)
    return _load_reference_voice_clone_prompt(ref_audio, ref_text, language)


def _post_process_audio(audio: np.ndarray, ref_rms: float | None, sample_rate: int) -> np.ndarray:
    """Apply OmniVoice's standard output cleanup."""
    from mlx_audio.tts.models.omnivoice.utils import _remove_silence

    processed = np.asarray(audio, dtype=np.float32).reshape(-1)
    if processed.size:
        processed = _remove_silence(processed, sample_rate, mid_sil=500, lead_sil=100, trail_sil=100)
    if ref_rms is not None and ref_rms < 0.1:
        processed = processed * (ref_rms / 0.1)
    elif ref_rms is None and processed.size:
        peak = float(np.max(np.abs(processed)))
        if peak > 1e-6:
            processed = processed / peak * 0.5

    if not processed.size:
        return processed
    # Short edge fades: long ones swallow Vietnamese final consonants, and Node adds its own
    # pause between chunks, so the padding here only needs to avoid clicks.
    fade_samples = min(int(0.025 * sample_rate), processed.size // 2)
    if fade_samples > 0:
        processed = processed.copy()
        processed[:fade_samples] *= np.linspace(0, 1, fade_samples, dtype=np.float32)
        processed[-fade_samples:] *= np.linspace(1, 0, fade_samples, dtype=np.float32)
    pad_samples = int(0.03 * sample_rate)
    if pad_samples > 0:
        processed = np.pad(processed, (pad_samples, pad_samples))
    return processed


def _seed(value: Any) -> int | None:
    if value is None:
        return None
    seed = int(value)
    random.seed(seed)
    try:
        MX.random.seed(seed)
    except (AttributeError, RuntimeError, TypeError):
        pass
    return seed


def _estimate_target_tokens(
    text: str,
    ref_text: str | None,
    ref_tokens: Any,
    speed: float,
) -> int:
    """Estimate target audio tokens from the selected voice reference."""
    from mlx_audio.tts.models.omnivoice.duration import RuleDurationEstimator

    estimator = RuleDurationEstimator()
    estimate_ref_text = ref_text or "Nice to meet you."
    estimate_ref_duration = int(ref_tokens.shape[0]) if ref_tokens is not None else 25
    estimated_tokens = estimator.estimate_duration(
        text,
        estimate_ref_text,
        estimate_ref_duration,
        low_threshold=None,
    )
    if speed > 0 and speed != 1.0:
        estimated_tokens /= speed
    return max(1, int(estimated_tokens))


def _duration_scale() -> float:
    """Optional calibration hook; 1.0 preserves the model estimate."""
    try:
        return min(max(float(os.getenv("OMNIVOICE_MLX_DURATION_SCALE", "1.0")), 0.75), 1.25)
    except ValueError:
        return 1.0


def _split_oversized_text(value: str, maximum: int) -> list[str]:
    """Split one oversized sentence on word boundaries without dropping text."""
    words = value.split()
    if not words:
        return [value[index:index + maximum] for index in range(0, len(value), maximum)]
    chunks: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if current and len(candidate) > maximum:
            chunks.append(current)
            current = word
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _chunk_text_at_punctuation(text: str, maximum: int) -> list[str]:
    """Merge sentence-like spans into bounded chunks for stable MLX inference."""
    spans = [part.strip() for part in re.findall(r".+?(?:[.!?;:。！？…]+|$)", text, flags=re.DOTALL) if part.strip()]
    pieces: list[str] = []
    for span in spans or [text]:
        pieces.extend(_split_oversized_text(span, maximum) if len(span) > maximum else [span])

    chunks: list[str] = []
    current = ""
    for piece in pieces:
        candidate = f"{current} {piece}".strip()
        if current and len(candidate) > maximum:
            chunks.append(current)
            current = piece
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _cross_fade_chunks(
    chunks: list[np.ndarray],
    sample_rate: int,
    silence_duration: float = 0.3,
) -> np.ndarray:
    """Join generated chunks with a short faded pause at each boundary."""
    if len(chunks) == 1:
        return chunks[0]
    total_samples = int(silence_duration * sample_rate)
    fade_samples = total_samples // 3
    silence_samples = fade_samples
    merged = chunks[0].copy()
    for chunk in chunks[1:]:
        fade_out_count = min(fade_samples, merged.shape[-1])
        if fade_out_count:
            merged[..., -fade_out_count:] *= np.linspace(1, 0, fade_out_count, dtype=np.float32)[None, :]
        fade_in = chunk.copy()
        fade_in_count = min(fade_samples, fade_in.shape[-1])
        if fade_in_count:
            fade_in[..., :fade_in_count] *= np.linspace(0, 1, fade_in_count, dtype=np.float32)[None, :]
        merged = np.concatenate([
            merged,
            np.zeros((merged.shape[0], silence_samples), dtype=np.float32),
            fade_in,
        ], axis=-1)
    return merged


def _generate_audio_chunks(
    model: Any,
    kwargs: dict[str, Any],
    text: str,
    target_tokens: int,
    raw_target_tokens: int,
    ref_text: str | None,
    ref_tokens: Any,
    speed: float,
) -> np.ndarray:
    """Generate long text in bounded chunks to avoid omissions and repeats."""
    frame_rate = model.sample_rate / 960
    target_duration = target_tokens / frame_rate
    try:
        chunk_threshold = max(float(os.getenv("OMNIVOICE_MLX_CHUNK_THRESHOLD", "30")), 1.0)
        chunk_duration = max(float(os.getenv("OMNIVOICE_MLX_CHUNK_DURATION", "15")), 1.0)
    except ValueError:
        chunk_threshold = 30.0
        chunk_duration = 15.0

    chunks = [text]
    if target_duration > chunk_threshold and text:
        average_tokens_per_character = target_tokens / max(1, len(text))
        chunk_length = max(3, int(chunk_duration * frame_rate / average_tokens_per_character))
        chunks = _chunk_text_at_punctuation(text, chunk_length) or [text]
        log(
            f"MLX long-text chunking: {len(chunks)} chunks, "
            f"target={target_duration:.2f}s, chunk≈{chunk_duration:.2f}s"
        )

    target_ratio = target_tokens / max(1, raw_target_tokens)
    generated_chunks: list[np.ndarray] = []
    for chunk in chunks:
        chunk_kwargs = dict(kwargs)
        chunk_kwargs["text"] = chunk
        if len(chunks) == 1:
            chunk_tokens = target_tokens
        else:
            chunk_raw_tokens = _estimate_target_tokens(
                chunk,
                ref_text,
                ref_tokens,
                speed,
            )
            chunk_tokens = max(1, int(chunk_raw_tokens * target_ratio))
        chunk_kwargs["duration_s"] = chunk_tokens / frame_rate
        result = next(model.generate(**chunk_kwargs))
        generated_chunks.append(np.asarray(result.audio, dtype=np.float32).reshape(-1))
        MX.synchronize()

    if len(generated_chunks) == 1:
        return generated_chunks[0]

    channel_chunks = [chunk[None, :] for chunk in generated_chunks]
    return np.asarray(
        _cross_fade_chunks(channel_chunks, model.sample_rate),
        dtype=np.float32,
    ).reshape(-1)


def generate(request: dict[str, Any]) -> dict[str, Any]:
    mode = request.get("mode") or "auto"
    language = request.get("language") or "None"
    if mode == "clone":
        try:
            native = request.get("voiceLanguage")
            if request.get("language"):
                validate_prompt_language(native, request["language"])
            language = model_language(native)
        except ValueError as error:
            raise WorkerFailure(str(error), "voice_language_mismatch") from error
    model = load_model()
    from mlx_audio.audio_io import write as audio_write

    text = prepare_synthesis_text(request.get("text", ""), language)
    if not text:
        raise WorkerFailure("Nội dung tổng hợp đang trống.", "empty_text")

    seed = _seed(request.get("seed"))
    kwargs: dict[str, Any] = {
        "text": text,
        "language": language,
        "num_steps": int(request.get("steps", 24)),
        "guidance_scale": float(request.get("guidanceScale", 2.0)),
        "position_temperature": float(request.get("positionTemperature", 5.0)),
        "class_temperature": float(request.get("classTemperature", 0.0)),
        "tokenizer": model.audio_tokenizer,
        "text_tokenizer": model.text_tokenizer,
    }

    duration = request.get("duration")
    speed = float(request.get("speed", 1.0))
    ref_text_for_estimate = None
    ref_tokens_for_estimate = None
    ref_rms = None

    if mode == "clone":
        ref_audio = str(request.get("refAudio") or "").strip()
        ref_text = normalize_reference_text(request.get("refText"))
        if not ref_audio or not ref_text:
            raise WorkerFailure(
                "Voice clone cần file tham chiếu và transcript tương ứng.",
                "clone_reference_required",
            )
        prompt = load_voice_clone_prompt(
            ref_audio,
            ref_text,
            language,
            str(request.get("voiceClonePromptPath") or "").strip() or None,
        )
        kwargs["ref_text"] = prompt["ref_text"]
        kwargs["ref_tokens"] = prompt["tokens"]
        ref_text_for_estimate = prompt["ref_text"]
        ref_tokens_for_estimate = prompt["tokens"]
        ref_rms = prompt["ref_rms"]
    elif mode == "design":
        instruct = str(request.get("instruct") or "").strip()
        if instruct:
            kwargs["instruct"] = instruct
    elif mode != "auto":
        raise WorkerFailure(f"Chế độ OmniVoice không hợp lệ: {mode}", "invalid_mode")

    raw_target_tokens = _estimate_target_tokens(
        text,
        ref_text_for_estimate,
        ref_tokens_for_estimate,
        speed,
    )
    frame_rate = model.sample_rate / 960
    target_tokens = (
        max(1, math.ceil(float(duration) * frame_rate))
        if duration is not None
        else max(1, int(raw_target_tokens * _duration_scale()))
    )

    try:
        audio = _generate_audio_chunks(
            model,
            kwargs,
            text,
            target_tokens,
            raw_target_tokens,
            ref_text_for_estimate,
            ref_tokens_for_estimate,
            speed,
        )
    except Exception as error:
        raise WorkerFailure(
            "OmniVoice MLX không tạo được audio cho nội dung này.",
            "mlx_generation_error",
            str(error),
        ) from error

    if not audio.size or not np.isfinite(audio).all():
        raise WorkerFailure("OmniVoice MLX trả về audio không hợp lệ.", "invalid_audio")

    audio = _post_process_audio(audio, ref_rms, model.sample_rate)
    output_path = os.path.abspath(str(request["outputPath"]))
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    audio_write(output_path, audio, model.sample_rate, format="wav")
    duration_seconds = len(audio) / model.sample_rate
    return {
        "outputPath": output_path,
        "sampleRate": model.sample_rate,
        "duration": round(duration_seconds, 3),
        "device": DEVICE,
        "dtype": MODEL_DTYPE,
        "backend": "mlx",
        "model": MODEL_ID,
        "seed": seed,
    }


def warmup() -> dict[str, Any]:
    model = load_model()
    try:
        result = next(model.generate(
            text="VoiceNgon warmup.",
            language="en",
            duration_s=1.0,
            num_steps=int(os.getenv("OMNIVOICE_WARMUP_STEPS", "8")),
            tokenizer=model.audio_tokenizer,
            text_tokenizer=model.text_tokenizer,
        ))
        np.asarray(result.audio)
        MX.synchronize()
    except Exception as error:
        raise WorkerFailure(
            "MLX warm-up thất bại.",
            "mlx_warmup_error",
            str(error),
        ) from error
    return {
        "ready": True,
        "backend": "mlx",
        "model": MODEL_ID,
        "sampleRate": model.sample_rate,
        "device": DEVICE,
        "dtype": MODEL_DTYPE,
    }


def warmup_voice(request: dict[str, Any]) -> dict[str, Any]:
    """Warm the clone path (reference encoding and prompt cache) with a real voice."""
    import tempfile

    with tempfile.TemporaryDirectory() as directory:
        output_path = os.path.join(directory, "warmup.wav")
        generate({
            "mode": "clone",
            "language": request.get("language") or "vi",
            "voiceLanguage": request.get("voiceLanguage"),
            "text": "Xin chào các bạn.",
            "refAudio": request["refAudio"],
            "refText": request.get("refText"),
            "voiceClonePromptPath": request.get("voiceClonePromptPath"),
            "steps": int(os.getenv("OMNIVOICE_WARMUP_STEPS", "8")),
            "outputPath": output_path,
        })
    model = load_model()
    return {"ready": True, "backend": "mlx", "model": MODEL_ID, "sampleRate": model.sample_rate, "device": DEVICE, "dtype": MODEL_DTYPE}


def _warmup_with_fallback(request: dict[str, Any]) -> dict[str, Any]:
    if request.get("refAudio"):
        try:
            return warmup_voice(request)
        except Exception as error:  # a broken voice must not stop the generic warm-up
            log(f"voice warm-up skipped: {error}")
    return warmup()


def handle(request: dict[str, Any]) -> None:
    request_id = request.get("id")
    try:
        request_type = request.get("type")
        if request_type == "synthesize":
            result = generate(request)
        elif request_type == "warmup":
            result = _warmup_with_fallback(request)
        else:
            raise WorkerFailure("MLX worker chỉ hỗ trợ type=synthesize hoặc type=warmup.", "unsupported_request")
        emit({"type": "response", "id": request_id, "ok": True, "result": result})
    except WorkerFailure as error:
        log(f"{error.code}: {error}")
        emit({
            "type": "response",
            "id": request_id,
            "ok": False,
            "error": {"code": error.code, "message": str(error), "details": error.details},
        })
    except Exception as error:  # pragma: no cover - defensive process boundary
        log(traceback.format_exc())
        emit({
            "type": "response",
            "id": request_id,
            "ok": False,
            "error": {"code": "mlx_worker_unhandled_error", "message": "Lỗi không xác định trong MLX worker.", "details": str(error)},
        })


def self_test() -> None:
    model = load_model()
    print(json.dumps({
        "ok": True,
        "runtime": "omnivoice-mlx",
        "model": MODEL_ID,
        "sampleRate": model.sample_rate,
        "device": DEVICE,
        "dtype": MODEL_DTYPE,
        "torchLoaded": "torch" in sys.modules,
    }, ensure_ascii=False), flush=True)


def main() -> None:
    log("started; waiting for MLX JSONL requests")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            handle(json.loads(line))
        except json.JSONDecodeError as error:
            emit({
                "type": "response",
                "id": None,
                "ok": False,
                "error": {"code": "invalid_json", "message": str(error)},
            })


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        try:
            self_test()
        except WorkerFailure as error:
            detail = f" details={error.details}" if error.details else ""
            print(f"MLX OmniVoice self-test failed: {error}{detail}", file=sys.stderr, flush=True)
            traceback.print_exc(file=sys.stderr)
            raise SystemExit(1) from error
        except Exception as error:
            print(f"MLX OmniVoice self-test failed: {error}", file=sys.stderr, flush=True)
            traceback.print_exc(file=sys.stderr)
            raise SystemExit(1) from error
    else:
        main()
