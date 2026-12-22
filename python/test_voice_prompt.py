import json
from pathlib import Path
import tempfile
import unittest
import unicodedata
from unittest.mock import patch

import numpy as np
import mlx_omnivoice_worker as worker
from voice_prompt import audit_library, canonical_tokens, load_prompt, normalize_reference_text, prune_plan, validate_prompt_language


class VoicePromptTests(unittest.TestCase):
    def test_tokens_preserved_and_transposed_only_when_needed(self):
        original = np.arange(800).reshape(8, 100)
        result = canonical_tokens(original)
        np.testing.assert_array_equal(result, original.T)
        self.assertEqual(result.dtype, np.int32)

    def test_invalid_tokens_rejected(self):
        for tokens in [np.zeros((8, 10), dtype=float), np.zeros((0, 8), dtype=int),
                       np.full((10, 8), 1024), np.zeros((10, 7), dtype=int)]:
            with self.assertRaises(ValueError):
                canonical_tokens(tokens)

    def test_unicode_transcript(self):
        self.assertEqual(normalize_reference_text(unicodedata.normalize("NFD", "  Tiếng\nViệt! ")), "Tiếng Việt!")

    def test_language_alias_and_mismatch(self):
        validate_prompt_language("ar", "arb")
        validate_prompt_language("vi", "vi-VN")
        for stored, requested in [("vi", "en"), ("", "vi"), ("auto", "vi")]:
            with self.assertRaises(ValueError):
                validate_prompt_language(stored, requested)

    def test_current_transcript_is_authoritative_and_language_is_checked(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "prompt.npz"
            np.savez(path, ref_audio_tokens=np.zeros((100, 8), dtype=np.int32),
                     ref_text="Xin chào.", ref_rms=np.float32(0.1), language="vi")
            _, text, _ = load_prompt(path, " Xin\nchào bạn. ", "vi")
            self.assertEqual(text, "Xin chào bạn.")
            with self.assertRaises(ValueError):
                load_prompt(path, "Hello.", "en")

    def test_legacy_prompt_needs_migration(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "prompt.npz"
            np.savez(path, ref_audio_tokens=np.zeros((100, 8), dtype=np.int32), ref_text="Xin chào.")
            with self.assertRaises(ValueError):
                load_prompt(path, "Xin chào.", "vi")

    def test_worker_rejects_cross_language_before_loading_model(self):
        with patch.object(worker, "load_model") as load:
            with self.assertRaises(worker.WorkerFailure):
                worker.generate({"mode": "clone", "voiceLanguage": "vi", "language": "en"})
            load.assert_not_called()

    def test_prompt_cache_key_includes_transcript(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "prompt.npz"
            path.touch()
            worker.VOICE_CLONE_PROMPTS.clear()
            with patch.object(worker, "load_model"), patch.object(worker, "_load_serialized_voice_clone_prompt", side_effect=[{"ref_text": "old"}, {"ref_text": "new"}]) as read:
                worker.load_voice_clone_prompt("unused", "old", "vi", str(path))
                worker.load_voice_clone_prompt("unused", "new", "vi", str(path))
                worker.load_voice_clone_prompt("unused", "new", "vi", str(path))
                self.assertEqual(read.call_count, 2)
            worker.VOICE_CLONE_PROMPTS.clear()

    def test_prune_preserves_shared_reference_and_3_10_second_boundaries(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "data/voice-prompts").mkdir(parents=True)
            (root / "data/voice-assets").mkdir()
            (root / "data/voice-assets/shared.wav").touch()
            voices = []
            for index, frames in enumerate([74, 75, 250, 251]):
                prompt = f"data/voice-prompts/{index}.npz"
                np.savez(root / prompt, ref_audio_tokens=np.zeros((frames, 8), dtype=np.int32), ref_text="Xin chào.")
                voices.append({"id": str(index), "languageCode": "vi", "refText": "Xin chào.",
                               "refAudioPath": "data/voice-assets/shared.wav", "voiceClonePromptPath": prompt})
            (root / "data/voices.json").write_text(json.dumps(voices))
            normalized, _, report = audit_library(root)
            self.assertEqual(report["errors"], [])
            retained, removed, assets = prune_plan(root, normalized, report["warnings"])
            self.assertEqual([v["id"] for v in removed], ["0", "3"])
            self.assertEqual(len(retained), 2)
            self.assertEqual(len(assets), 2)
            self.assertTrue(all(path.suffix == ".npz" for path in assets))


if __name__ == "__main__":
    unittest.main()
