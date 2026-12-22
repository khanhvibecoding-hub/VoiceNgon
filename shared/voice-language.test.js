import assert from "node:assert/strict";
import test from "node:test";
import { normalizeReferenceText, normalizeVoiceProfile, resolveVoiceLanguage } from "./voice-language.js";

const vi = { id: "vi-test", name: "Đức", language: "Vietnamese", languageCode: "vi" };
test("native language wins when omitted, auto or a regional alias is supplied", () => {
  for (const language of [undefined, null, "", "auto", "vi", "vi-VN", "vie"]) {
    assert.equal(resolveVoiceLanguage(vi, language), "vi");
  }
});
test("cross-language calls fail, including stale API settings", () => {
  for (const language of ["en", "zh", "fr-FR"]) {
    assert.throws(() => resolveVoiceLanguage(vi, language), { code: "voice_language_mismatch", status: 400 });
  }
});
test("OmniVoice aliases remain native-only and cannot be overridden by stale metadata", () => {
  assert.equal(resolveVoiceLanguage({ languageCode: "ar", omnivoiceLanguageCode: "en" }, "arb"), "arb");
  assert.equal(resolveVoiceLanguage({ languageCode: "fil" }, "tl"), "fil");
  assert.equal(resolveVoiceLanguage({ languageCode: "no" }, "nb"), "no");
  assert.equal(resolveVoiceLanguage({ ...vi, omnivoiceLanguageCode: "en" }), "vi");
});
test("missing/automatic voice languages are rejected", () => {
  for (const languageCode of [undefined, "auto", "vi<|lang_end|>"]) {
    assert.throws(() => resolveVoiceLanguage({ languageCode }), { code: "voice_language_missing" });
  }
});
test("reference normalization changes formatting only, not spoken words or control tags", () => {
  const text = "Tiếng Việt. [laughter] Năm 1643!";
  assert.equal(normalizeReferenceText(` \n${text.normalize("NFD")}\t `), text);
  const normalized = normalizeVoiceProfile({ ...vi, refText: "  Xin\nchào! ", omnivoiceLanguageCode: "en" });
  assert.equal(normalized.refText, "Xin chào!");
  assert.equal(normalized.languagePolicy, "native-only");
  assert.equal(normalized.omnivoiceLanguageCode, "vi");
});
