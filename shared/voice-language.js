// A clone's native language is authoritative, including for previews and API calls.
export function normalizeVoiceLanguage(value) {
  const code = String(value || "").trim().toLowerCase().replaceAll("_", "-").split("-")[0];
  if (["", "auto", "none", "detect"].includes(code)) return null;
  return { arb: "ar", tl: "fil", nb: "no", vie: "vi", eng: "en" }[code] || code;
}

export function normalizeReferenceText(value) {
  return String(value || "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

export class VoiceLanguageError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = 400;
  }
}

export function resolveVoiceLanguage(voice, requestedLanguage) {
  const native = normalizeVoiceLanguage(voice?.languageCode);
  if (!native || !/^[a-z]{2,3}$/u.test(native)) {
    throw new VoiceLanguageError("voice_language_missing", "Voice chưa có ngôn ngữ hợp lệ. Hãy cập nhật hồ sơ voice.");
  }
  const requested = normalizeVoiceLanguage(requestedLanguage);
  if (requested && requested !== native) {
    throw new VoiceLanguageError("voice_language_mismatch", `Giọng “${voice.name || voice.id}” chỉ tạo tiếng ${voice.language || native} (${native}). Hãy chọn giọng đúng ngôn ngữ; không hỗ trợ đổi sang ${requested}.`);
  }
  // Arabic uses the explicit Modern Standard Arabic ID in OmniVoice.
  return native === "ar" ? "arb" : native;
}

export function normalizeVoiceProfile(voice) {
  const languageCode = normalizeVoiceLanguage(voice.languageCode);
  return {
    ...voice,
    languageCode,
    omnivoiceLanguageCode: resolveVoiceLanguage({ ...voice, languageCode }),
    languagePolicy: "native-only",
    refText: normalizeReferenceText(voice.refText),
  };
}
