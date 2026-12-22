

export function formatTime(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function serializeSpeakerSegments(segments) {
  return JSON.stringify(
    segments.map(({ text: segmentText, voiceId }) => ({
      voiceId: String(voiceId || ""),
      text: String(segmentText || ""),
    })),
    null,
    2,
  );
}

export function parseSpeakerJson(value, voices) {
  let parsed;
  try {
    parsed = JSON.parse(String(value || ""));
  } catch {
    throw new Error("JSON không hợp lệ. Hãy kiểm tra dấu ngoặc kép, dấu phẩy và dấu ngoặc.");
  }

  const rawSegments = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && (Array.isArray(parsed.speakers) || Array.isArray(parsed.segments))
      ? parsed.speakers || parsed.segments
      : null;
  if (!rawSegments?.length) {
    throw new Error("JSON phải là một mảng speaker hoặc một object có trường speakers.");
  }

  const segments = rawSegments.map((segment, index) => {
    if (!segment || typeof segment !== "object" || Array.isArray(segment)) {
      throw new Error(`Speaker ${index + 1} phải là một object.`);
    }
    const voiceId = String(segment.voiceId ?? segment.voice_id ?? "").trim();
    const text = String(segment.text ?? "").trim();
    if (!voiceId) throw new Error(`Speaker ${index + 1} chưa có voiceId.`);
    if (!text) throw new Error(`Speaker ${index + 1} chưa có text.`);
    return {
      id: index === 0 ? PRIMARY_SPEAKER_ID : `speaker-${index + 1}`,
      text,
      voiceId,
    };
  });

  if (voices.length) {
    const unknownVoiceIds = [...new Set(segments
      .map((segment) => segment.voiceId)
      .filter((voiceId) => !voices.some((voice) => voice.id === voiceId)))];
    if (unknownVoiceIds.length) {
      throw new Error(`Không tìm thấy voiceId trong Voice Library: ${unknownVoiceIds.join(", ")}`);
    }
  }
  return segments;
}

export function speakerArchiveDownloadName(item, index = 0) {
  const variant = Number(item?.variantIndex || index + 1);
  return `voicengon-speakers-${String(variant).padStart(2, "0")}.zip`;
}

export const VOICE_FILTER_CONFIG = [
  { key: "language", label: "Language" },
  { key: "accent", label: "Accent" },
  { key: "category", label: "Category" },
  { key: "gender", label: "Gender" },
  { key: "age", label: "Age" },
];

export const LANGUAGE_LABELS = {
  ar: "Arabic",
  bg: "Bulgarian",
  cs: "Czech",
  da: "Danish",
  de: "German",
  el: "Greek",
  en: "English",
  es: "Spanish",
  fi: "Finnish",
  fil: "Filipino",
  fr: "French",
  hi: "Hindi",
  hr: "Croatian",
  hu: "Hungarian",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  ms: "Malay",
  nl: "Dutch",
  no: "Norwegian",
  pl: "Polish",
  pt: "Portuguese",
  ro: "Romanian",
  ru: "Russian",
  sk: "Slovak",
  sv: "Swedish",
  ta: "Tamil",
  te: "Telugu",
  th: "Thai",
  tr: "Turkish",
  uk: "Ukrainian",
  vi: "Vietnamese",
  zh: "Chinese",
};

export function normalizeFilterValue(value) {
  return String(value || "").trim().toLocaleLowerCase("vi-VN").replace(/[\s_-]+/gu, " ");
}

export function displayFilterValue(value, options) {
  return options.find((option) => option.value === value)?.label || value;
}

export function previewTextForVoice(voice) {
  const sourceText = String(voice?.refText || "").trim();
  if (sourceText.length <= 240) return sourceText;
  const shortened = sourceText.slice(0, 240).replace(/\s+\S*$/u, "").trim();
  return shortened || sourceText.slice(0, 240);
}

export const PRIMARY_SPEAKER_ID = "primary-speaker";

export function boundedNumber(value, minimum, maximum, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
}

export function resizeScriptEditor(element) {
  if (!element) return;
  element.style.height = "auto";
  element.style.height = `${element.scrollHeight}px`;
}
