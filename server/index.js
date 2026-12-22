import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { adoptContentAddressedFile } from "./content-addressed-assets.js";
import "dotenv/config";
import express from "express";
import multer from "multer";

import { getDataDir, getDataSeedDir, getResourceOverlayDir, getRootDir, isInDataDir, resolveDataPath, toStoredDataPath } from "./app-paths.js";
import {
  addHistory,
  addVoice,
  findHistory,
  findVoice,
  listHistory,
  listVoices,
  removeHistory,
  removeHistoryMany,
  removeVoice,
  removeVoicesMany,
  replaceHistory,
  updateVoice,
} from "./store.js";
import { OmniVoiceService, OmniVoiceServiceError } from "./omnivoice-service.js";
import { WhisperService, WhisperServiceError } from "./whisper-service.js";
import {
  addPronunciationLibrary,
  addPronunciation,
  addPronunciations,
  applyPronunciations,
  listPronunciationLibraries,
  listPronunciations,
  PronunciationStoreError,
  removePronunciationLibrary,
  removePronunciation,
  removePronunciationsMany,
  updatePronunciationLibrary,
  updatePronunciation,
} from "./pronunciation-store.js";
import { LocalRuntimeController, RuntimeFeatureDisabledError } from "./local-runtime.js";
import { detectHardwareProfile } from "./hardware.js";
import { getResourceManager } from "./resource-manager.js";
import { splitSpeechText, pauseForSpeechBoundary } from "./speech-chunking.js";
import { wordErrorRate } from "../shared/text-metrics.js";
import { looksVietnamese, normalizeVietnameseText } from "../shared/vietnamese-text.js";
import { concatenateWavFiles } from "./wav-utils.js";
import { writeStoredZipArchive } from "./zip.js";
import { buildSubtitleCues, normalizeSubtitleCues, normalizeSubtitleSettings } from "../shared/subtitles.js";
import { normalizeReferenceText, normalizeVoiceLanguage, resolveVoiceLanguage, VoiceLanguageError } from "../shared/voice-language.js";
import {
  DEFAULT_SYNTHESIS_CHUNK_CHARACTERS,
  DEFAULT_SYNTHESIS_CHUNK_PAUSE_MS,
  DEFAULT_SYNTHESIS_CLAUSE_PAUSE_MS,
  DEFAULT_SYNTHESIS_PARAGRAPH_PAUSE_MS,
  DEFAULT_SYNTHESIS_SPEAKER_PAUSE_MS,
  DEFAULT_GUIDANCE_SCALE,
  DEFAULT_SYNTHESIS_STEPS,
  MAX_SPEECH_CHARACTERS,
} from "../shared/speech.js";

const rootDir = getRootDir();
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
const dataDir = getDataDir();
const dataSeedDir = getDataSeedDir();
const resourceOverlayDir = getResourceOverlayDir();
const outputDir = path.join(dataDir, "outputs");
const voiceAssetDir = path.join(dataDir, "voice-assets");
const nativeVoiceReferenceDir = path.join(voiceAssetDir, "native");
const distDir = path.join(rootDir, "dist");
const distIndex = path.join(distDir, "index.html");
function integerEnv(name, fallback, minimum, maximum) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}

const MAX_SYNTHESIS_CHUNK_CHARACTERS = integerEnv(
  "SPEECH_MAX_CHUNK_CHARACTERS",
  DEFAULT_SYNTHESIS_CHUNK_CHARACTERS,
  120,
  4000,
);
const SYNTHESIS_CHUNK_PAUSE_MS = integerEnv(
  "SPEECH_CHUNK_PAUSE_MS",
  DEFAULT_SYNTHESIS_CHUNK_PAUSE_MS,
  0,
  2000,
);
const SYNTHESIS_PARAGRAPH_PAUSE_MS = integerEnv(
  "SPEECH_PARAGRAPH_PAUSE_MS",
  DEFAULT_SYNTHESIS_PARAGRAPH_PAUSE_MS,
  SYNTHESIS_CHUNK_PAUSE_MS,
  3000,
);
const SYNTHESIS_CLAUSE_PAUSE_MS = integerEnv(
  "SPEECH_CLAUSE_PAUSE_MS",
  DEFAULT_SYNTHESIS_CLAUSE_PAUSE_MS,
  0,
  SYNTHESIS_CHUNK_PAUSE_MS,
);
const SYNTHESIS_SPEAKER_PAUSE_MS = integerEnv(
  "SPEECH_SPEAKER_PAUSE_MS",
  DEFAULT_SYNTHESIS_SPEAKER_PAUSE_MS,
  SYNTHESIS_CHUNK_PAUSE_MS,
  3000,
);
const requestContext = new AsyncLocalStorage();
const progressById = new Map();
const PROGRESS_RETENTION_MS = 60_000;
// Tốc độ đọc tham chiếu (ký tự/giây) để phát hiện đoạn bị cụt hoặc kéo dài bất thường.
const SPEECH_CHARACTERS_PER_SECOND = 14;
const MAX_CHUNK_RETRIES = 2;

function throwIfCancelled() {
  if (requestContext.getStore()?.signal.aborted) {
    throw new ApiError(499, "request_cancelled", "Đã huỷ tạo giọng nói.");
  }
}

function reportProgress(delta, total = null) {
  const progress = requestContext.getStore()?.progress;
  if (!progress) return;
  if (total !== null) progress.total = total;
  progress.done = Math.min(progress.total || Infinity, progress.done + delta);
}

function startProgress(progressId) {
  const id = String(progressId || "").trim().slice(0, 64);
  if (!id) return null;
  const progress = { done: 0, total: 0, finished: false, updatedAt: Date.now() };
  progressById.set(id, progress);
  for (const [key, value] of progressById) {
    if (Date.now() - value.updatedAt > 10 * 60_000) progressById.delete(key);
  }
  return { id, progress };
}

function finishProgress(started) {
  if (!started) return;
  started.progress.finished = true;
  started.progress.updatedAt = Date.now();
  setTimeout(() => progressById.delete(started.id), PROGRESS_RETENTION_MS).unref?.();
}

const VARIANT_COUNT_OPTIONS = new Set([1, 2, 4]);
const VARIANT_CONFIGS = [
  { positionTemperature: 4.5, classTemperature: 0 },
  { positionTemperature: 6, classTemperature: 0.1 },
  { positionTemperature: 5.25, classTemperature: 0.05 },
  { positionTemperature: 6.5, classTemperature: 0.15 },
];

function historyAudioUrls(record) {
  return [
    record?.audioUrl,
    record?.speakerArchiveUrl,
    ...(Array.isArray(record?.speakers) ? record.speakers.map((speaker) => speaker?.audioUrl) : []),
  ].filter(Boolean);
}

function removeHistoryAssets(records) {
  const remainingAudioUrls = new Set(listHistory().flatMap(historyAudioUrls));
  for (const record of records) {
    for (const value of historyAudioUrls(record)) {
      const audioUrl = String(value || "");
      const match = audioUrl.match(/^\/outputs\/([^/]+)$/u);
      if (!match || remainingAudioUrls.has(audioUrl) || match[1] === "." || match[1] === "..") continue;

      const outputPath = path.join(outputDir, match[1]);
      if (path.dirname(outputPath) !== outputDir) continue;
      try {
        fs.rmSync(outputPath, { force: true });
      } catch (error) {
        console.warn(`Không xoá được file output ${match[1]}: ${error.message}`);
      }
    }
  }
}

const voiceAssetFields = ["refAudioPath", "voiceClonePromptPath"];
const voiceAssetRoots = [
  voiceAssetDir,
  path.join(dataDir, "voice-prompts"),
  ...(dataSeedDir ? [
    path.join(dataSeedDir, "voice-assets"),
    path.join(dataSeedDir, "voice-prompts"),
  ] : []),
  path.join(resourceOverlayDir, "seed-data", "voice-assets"),
  path.join(resourceOverlayDir, "seed-data", "voice-prompts"),
];

function resolveVoiceAssetPath(value) {
  const assetPath = String(value || "").trim();
  if (!assetPath) return null;

  const resolvedPath = resolveDataPath(assetPath);
  const isAllowed = voiceAssetRoots.some((root) => resolvedPath === root || resolvedPath.startsWith(`${root}${path.sep}`));
  return isAllowed ? resolvedPath : null;
}

function removeVoiceAssets(records) {
  const remainingAssetPaths = new Set(
    listVoices().flatMap((voice) => voiceAssetFields.map((field) => resolveVoiceAssetPath(voice[field])).filter(Boolean)),
  );

  for (const record of records) {
    for (const field of voiceAssetFields) {
      const assetPath = resolveVoiceAssetPath(record[field]);
      if (!assetPath || !isInDataDir(assetPath) || remainingAssetPaths.has(assetPath)) continue;
      try {
        fs.rmSync(assetPath, { force: true });
      } catch (error) {
        console.warn(`Không xoá được asset voice ${path.relative(rootDir, assetPath)}: ${error.message}`);
      }
    }
  }
}

fs.mkdirSync(outputDir, { recursive: true });
fs.mkdirSync(voiceAssetDir, { recursive: true });

const app = express();
const omnivoice = new OmniVoiceService(rootDir);
const whisper = new WhisperService(rootDir);
const resources = getResourceManager(rootDir);
const runtime = new LocalRuntimeController({
  apiPort: port,
  host,
  webPort: Number(process.env.WEB_PORT || process.env.VITE_PORT || 5173),
  services: {
    speech: omnivoice,
  },
  rootDir,
});

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use("/outputs", express.static(outputDir, { maxAge: "1h" }));
app.use("/voice-references/native", express.static(nativeVoiceReferenceDir, { maxAge: "1h", immutable: true }));
if (dataSeedDir) {
  app.use("/voice-references/native", express.static(path.join(dataSeedDir, "voice-assets", "native"), { maxAge: "1h", immutable: true }));
}
app.use("/voice-references/native", express.static(path.join(resourceOverlayDir, "seed-data", "voice-assets", "native"), { maxAge: "1h", immutable: true }));
app.use(express.static(distDir, {
  maxAge: "1h",
  setHeaders: (response, filePath) => {
    if (path.basename(filePath) === "index.html") {
      response.setHeader("Cache-Control", "no-store, max-age=0");
    }
  },
}));

const upload = multer({
  storage: multer.diskStorage({
    destination: voiceAssetDir,
    filename: (_request, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase() || ".wav";
      callback(null, `${crypto.randomUUID()}${extension}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    const audioExtension = /\.(wav|mp3|m4a|flac|ogg|webm)$/i.test(file.originalname);
    if (file.mimetype.startsWith("audio/") || audioExtension) {
      callback(null, true);
      return;
    }
    callback(new Error("Chỉ nhận file âm thanh WAV, MP3, M4A, FLAC, OGG hoặc WEBM."));
  },
});

const agentTools = [
  {
    name: "voices.list",
    description: "Liệt kê các voice preset và voice clone đang có trong VoiceNgon.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, language: { type: "string" } },
    },
  },
  {
    name: "speech.health",
    description: "Kiểm tra trạng thái OmniVoice worker và model.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "speech.synthesize",
    description: `Tạo file WAV từ văn bản bằng voice đã chọn. Văn bản dài sẽ tự động chia thành các đoạn tối đa ${MAX_SYNTHESIS_CHUNK_CHARACTERS} ký tự tại cuối câu/đoạn rồi ghép với khoảng lặng tự nhiên.`,
    inputSchema: {
      type: "object",
      anyOf: [{ required: ["text", "voiceId"] }, { required: ["segments"] }],
      properties: {
        text: { type: "string", maxLength: MAX_SPEECH_CHARACTERS },
        voiceId: { type: "string" },
        segments: {
          type: "array",
          description: "Các đoạn thoại theo thứ tự; mỗi đoạn có text và voiceId.",
          items: { type: "object", required: ["text", "voiceId"], properties: { text: { type: "string" }, voiceId: { type: "string" } } },
        },
        language: { type: "string", description: "Tuỳ chọn kiểm tra: phải trùng ngôn ngữ voice. Bỏ trống để dùng ngôn ngữ của từng voice; không hỗ trợ cross-language." },
        speed: { type: "number", minimum: 0.5, maximum: 1.5 },
        steps: { type: "integer", minimum: 8, maximum: 64 },
        duration: { type: ["number", "null"], minimum: 0.1 },
        normalizeText: { type: "boolean" },
        subtitles: { type: "object", description: "Tạo phụ đề bằng Whisper sau khi có WAV.", properties: { enabled: { type: "boolean" }, wordsPerCue: { type: "integer" }, maxCharactersPerCue: { type: "integer" }, minDurationMs: { type: "integer" }, maxDurationMs: { type: "integer" }, pauseThresholdMs: { type: "integer" }, maxLines: { type: "integer" }, maxCharactersPerLine: { type: "integer" }, format: { type: "string", enum: ["srt", "vtt", "txt", "json"] } } },
      },
    },
  },
  {
    name: "speech.synthesize_variants",
    description: `Tạo 1, 2 hoặc 4 biến thể WAV để so sánh; văn bản dài được chia thành các đoạn tối đa ${MAX_SYNTHESIS_CHUNK_CHARACTERS} ký tự và ghép với khoảng lặng tự nhiên. Với nhiều segments, các voice được ghép theo thứ tự.`,
    inputSchema: {
      type: "object",
      anyOf: [{ required: ["text", "voiceId"] }, { required: ["segments"] }],
      properties: {
        text: { type: "string", maxLength: MAX_SPEECH_CHARACTERS },
        voiceId: { type: "string" },
        segments: {
          type: "array",
          description: "Các đoạn thoại theo thứ tự; mỗi đoạn có text và voiceId.",
          items: { type: "object", required: ["text", "voiceId"], properties: { text: { type: "string" }, voiceId: { type: "string" } } },
        },
        language: { type: "string", description: "Tuỳ chọn kiểm tra: phải trùng ngôn ngữ voice. Bỏ trống để dùng ngôn ngữ của từng voice; không hỗ trợ cross-language." },
        speed: { type: "number", minimum: 0.5, maximum: 1.5 },
        steps: { type: "integer", minimum: 8, maximum: 64 },
        duration: { type: ["number", "null"], minimum: 0.1 },
        normalizeText: { type: "boolean" },
        pronunciationLibraryId: { type: ["string", "null"], description: "Thư viện phát âm cần áp dụng; null để không dùng thư viện." },
        variantCount: { type: "integer", enum: [1, 2, 4], default: 1 },
        subtitles: { type: "object", description: "Tạo phụ đề bằng Whisper sau khi có WAV.", properties: { enabled: { type: "boolean" }, wordsPerCue: { type: "integer" }, maxCharactersPerCue: { type: "integer" }, minDurationMs: { type: "integer" }, maxDurationMs: { type: "integer" }, pauseThresholdMs: { type: "integer" }, maxLines: { type: "integer" }, maxCharactersPerLine: { type: "integer" }, format: { type: "string", enum: ["srt", "vtt", "txt", "json"] } } },
      },
    },
  },
  {
    name: "pronunciations.list",
    description: "Liệt kê quy tắc phiên âm đang có theo ngôn ngữ.",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string", description: "ISO code, ví dụ vi hoặc en." },
        libraryId: { type: "string", description: "Chỉ liệt kê quy tắc trong thư viện này." },
      },
    },
  },
];

function publicVoice(voice) {
  if (!voice) return null;
  const {
    refAudioPath: _refAudioPath,
    voiceClonePromptPath: _voiceClonePromptPath,
    ...safeVoice
  } = voice;
  if (!safeVoice.previewUrl && voice.refAudioPath) {
    safeVoice.previewUrl = `/api/voices/${encodeURIComponent(voice.id)}/preview`;
  }
  return safeVoice;
}

const VOICE_LIBRARY_FIELDS = [
  "id",
  "name",
  "descriptor",
  "description",
  "language",
  "languageCode",
  "preferredSeed",
  "omnivoiceLanguageCode",
  "languagePolicy",
  "accent",
  "mode",
  "refText",
  "source",
  "sourceType",
  "provider",
  "gender",
  "age",
  "useCase",
  "category",
  "favorite",
  "avatar",
  "previewUrl",
  "referenceAudioUrl",
  "previewDurationSeconds",
];

function publicVoiceLibrarySummary(voice) {
  if (!voice) return null;
  const summary = Object.fromEntries(
    VOICE_LIBRARY_FIELDS
      .filter((field) => voice[field] !== undefined)
      .map((field) => [field, voice[field]]),
  );
  if (!summary.previewUrl && voice.refAudioPath) {
    summary.previewUrl = `/api/voices/${encodeURIComponent(voice.id)}/preview`;
  }
  return summary;
}

function voiceProfileHash(values) {
  let hash = 2166136261;
  for (const character of values) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function parseOptionalNumber(value, fallback = null) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeSpeechSegments(payload) {
  const rawSegments = Array.isArray(payload.segments)
    ? payload.segments
    : [{ text: payload.text, voiceId: payload.voiceId }];
  const segments = rawSegments
    .map((segment) => ({
      id: String(segment?.id || "").trim() || null,
      text: String(segment?.text || "").trim(),
      voiceId: String(segment?.voiceId || "").trim(),
    }))
    .filter((segment) => segment.text);

  if (!segments.length) {
    throw new ApiError(400, "empty_text", "Nhập nội dung trước khi tạo giọng nói.");
  }
  if (segments.reduce((total, segment) => total + segment.text.length, 0) > MAX_SPEECH_CHARACTERS) {
    throw new ApiError(400, "text_too_long", `Tổng nội dung tối đa là ${MAX_SPEECH_CHARACTERS.toLocaleString("vi-VN")} ký tự.`);
  }
  return segments;
}

async function attachSubtitles(record, inputSettings) {
  const settings = normalizeSubtitleSettings(inputSettings);
  try {
    const outputPath = path.join(outputDir, path.basename(record.audioUrl || ""));
    const result = await whisper.transcribe({
      audioPath: outputPath,
      text: record.text,
      language: record.language,
    });
    const wordTimings = Array.isArray(result.wordTimings) ? result.wordTimings : [];
    const cues = normalizeSubtitleCues(buildSubtitleCues(record.text, wordTimings, settings));
    record.subtitles = {
      status: cues.length ? "ready" : "error",
      provider: result.backend,
      runtime: result.runtime,
      model: result.model,
      language: result.language || record.language || "auto",
      settings,
      wordTimings,
      cues,
      ...(cues.length ? {} : { message: "Whisper không trả về timestamp đủ để tạo phụ đề." }),
    };
  } catch (error) {
    const message = error instanceof WhisperServiceError
      ? error.message
      : "Whisper không thể tạo timestamp cho file audio này.";
    console.warn(`VoiceNgon: không tạo được phụ đề cho ${record.id}: ${message}`);
    record.subtitles = {
      status: "error",
      provider: "whisper",
      settings,
      message,
    };
  }
  return record;
}

async function createSubtitlesForHistory(id, inputSettings) {
  const current = findHistory(id);
  if (!current) throw new ApiError(404, "history_not_found", "Không tìm thấy file voice cần tạo phụ đề.");
  const audioUrl = String(current.audioUrl || "");
  const match = audioUrl.match(/^\/outputs\/([^/]+\.wav)$/u);
  const audioPath = match ? path.join(outputDir, match[1]) : null;
  if (!audioPath || path.dirname(audioPath) !== outputDir || !fs.existsSync(audioPath)) {
    throw new ApiError(404, "audio_not_found", "File WAV của bản voice này không còn tồn tại.");
  }

  const record = structuredClone(current);
  await attachSubtitles(record, inputSettings);
  replaceHistory(id, record);
  return record;
}

function renderSubtitles(payload) {
  const text = String(payload.text || "");
  if (!text.trim()) throw new ApiError(400, "subtitle_text_required", "Cần có văn bản gốc để dựng phụ đề.");
  if (text.length > MAX_SPEECH_CHARACTERS) {
    throw new ApiError(400, "subtitle_text_too_long", `Văn bản phụ đề tối đa là ${MAX_SPEECH_CHARACTERS.toLocaleString("vi-VN")} ký tự.`);
  }
  const wordTimings = Array.isArray(payload.wordTimings)
    ? payload.wordTimings
    : Array.isArray(payload.timings) ? payload.timings : [];
  if (!wordTimings.length) throw new ApiError(400, "subtitle_timings_required", "Chưa có timestamp Whisper để dựng phụ đề.");
  const settings = normalizeSubtitleSettings(payload.settings);
  const cues = normalizeSubtitleCues(buildSubtitleCues(text, wordTimings, settings));
  return {
    status: cues.length ? "ready" : "error",
    provider: payload.provider || "whisper",
    model: payload.model || null,
    language: payload.language || "auto",
    settings,
    wordTimings,
    cues,
  };
}

function deriveChunkSeed(seed, index) {
  if (seed === null || seed === undefined) return null;
  const modulus = 2147483647;
  return ((Math.round(seed) + (index * 104729)) % modulus) || 1;
}

function resolveSpeechOptions(payload, voice) {
  const speed = clamp(parseOptionalNumber(payload.speed, 1) ?? 1, 0.5, 1.5);
  const steps = Math.round(clamp(parseOptionalNumber(payload.steps, DEFAULT_SYNTHESIS_STEPS) ?? DEFAULT_SYNTHESIS_STEPS, 8, 64));
  const duration = parseOptionalNumber(payload.duration, null);
  if (duration !== null && (duration <= 0 || duration > 600)) {
    throw new ApiError(400, "invalid_duration", "Duration phải nằm trong khoảng 0,1 đến 600 giây.");
  }

  const seed = payload.seed === undefined || payload.seed === null
    ? null
    : Math.round(clamp(parseOptionalNumber(payload.seed, 0) ?? 0, 0, 2147483647));
  const positionTemperature = clamp(parseOptionalNumber(payload.positionTemperature, 5) ?? 5, 0, 10);
  const classTemperature = clamp(parseOptionalNumber(payload.classTemperature, 0) ?? 0, 0, 2);
  const guidanceScale = clamp(parseOptionalNumber(payload.guidanceScale, DEFAULT_GUIDANCE_SCALE) ?? DEFAULT_GUIDANCE_SCALE, 1, 4);
  const language = resolveVoiceLanguage(voice, payload.language);
  const refAudioPath = voice.refAudioPath ? resolveVoiceAssetPath(voice.refAudioPath) : null;
  const voiceClonePromptPath = voice.voiceClonePromptPath ? resolveVoiceAssetPath(voice.voiceClonePromptPath) : null;

  if (voice.mode === "clone" && (!refAudioPath || !fs.existsSync(refAudioPath))) {
    throw new ApiError(409, "voice_asset_missing", "File tham chiếu của voice clone không còn tồn tại.");
  }
  if (voice.mode === "clone" && voiceClonePromptPath && !fs.existsSync(voiceClonePromptPath)) {
    throw new ApiError(409, "voice_prompt_missing", "Voice clone prompt của voice này không còn tồn tại.");
  }

  return {
    speed,
    steps,
    duration,
    seed,
    positionTemperature,
    classTemperature,
    guidanceScale,
    language,
    refAudioPath,
    voiceClonePromptPath,
  };
}

function isImplausibleChunk(text, duration, options) {
  const characters = Array.from(text.replace(/\s+/gu, "")).length;
  if (characters < 12 || options.duration !== null || !(duration > 0)) return false;
  const expected = characters / (SPEECH_CHARACTERS_PER_SECOND * options.speed);
  const ratio = duration / expected;
  return ratio < 0.35 || ratio > 3;
}

async function synthesizeSpeechChunk(payload, {
  text,
  voice,
  outputPath,
  options,
  seed = options.seed,
  duration = options.duration,
} = {}) {
  let result;
  let retries = 0;
  let attemptSeed = seed;
  for (;;) {
    try {
      result = await omnivoice.synthesize({
        text,
        language: options.language,
        voiceLanguage: voice.languageCode,
        mode: voice.mode || "auto",
        instruct: voice.instruct || null,
        refAudio: options.refAudioPath,
        refText: voice.refText || null,
        voiceClonePromptPath: options.voiceClonePromptPath,
        speed: options.speed,
        duration,
        steps: options.steps,
        normalizeText: Boolean(payload.normalizeText),
        seed: attemptSeed,
        positionTemperature: options.positionTemperature,
        classTemperature: options.classTemperature,
        guidanceScale: options.guidanceScale,
        outputPath,
      });
    } catch (error) {
      if (error instanceof OmniVoiceServiceError) throw error;
      throw new OmniVoiceServiceError("Tạo giọng nói thất bại.", "synthesis_failed", error.message);
    }
    // Đoạn quá ngắn/dài so với số chữ thường là bị cụt, lặp hoặc im lặng: thử lại với seed khác.
    if (retries >= MAX_CHUNK_RETRIES || !isImplausibleChunk(text, result.duration, options)) break;
    throwIfCancelled();
    retries += 1;
    attemptSeed = deriveChunkSeed(seed ?? crypto.randomInt(1, 2147483647), 1000 + retries);
  }
  reportProgress(1);

  return {
    result,
    text,
    voiceId: voice.id,
    voiceName: voice.name,
    language: options.language || "auto",
    speed: options.speed,
    steps: options.steps,
    seed: attemptSeed,
    retries,
    outputPath,
  };
}

function createSpeechRecord(payload, {
  outputId,
  text,
  voice,
  options,
  chunks,
  outputInfo,
  pausesMs = [],
  pronunciationMatches = [],
  speechText = text,
} = {}) {
  const record = {
    id: outputId,
    title: text.slice(0, 58) + (text.length > 58 ? "…" : ""),
    text,
    voiceId: voice.id,
    voiceName: voice.name,
    language: options.language || "auto",
    speed: options.speed,
    steps: options.steps,
    duration: Math.round((outputInfo.duration || 0) * 1000) / 1000,
    sampleRate: outputInfo.sampleRate || 24000,
    audioUrl: `/outputs/${outputId}.wav`,
    provider: "omnivoice",
    ...(Object.prototype.hasOwnProperty.call(payload, "pronunciationLibraryId")
      ? { pronunciationLibraryId: payload.pronunciationLibraryId || null }
      : {}),
    ...(pronunciationMatches.length ? {
      pronunciationMatches,
      synthesisText: speechText,
    } : {}),
    ...(chunks.length > 1 ? {
      chunkCount: chunks.length,
      chunking: {
        enabled: true,
        maxCharacters: MAX_SYNTHESIS_CHUNK_CHARACTERS,
        boundaryTypes: chunks.slice(0, -1).map((chunk) => chunk.breakType),
        pausesMs,
      },
    } : {}),
    ...(payload.batchId ? { batchId: String(payload.batchId) } : {}),
    ...(payload.variantIndex ? { variantIndex: Number(payload.variantIndex) } : {}),
    ...(options.seed !== null ? {
      seed: options.seed,
      positionTemperature: options.positionTemperature,
      classTemperature: options.classTemperature,
    } : {}),
    createdAt: new Date().toISOString(),
  };
  return record;
}

async function synthesizeTextWithVoice(payload, text, voice, { persistHistory = true } = {}) {
  const options = resolveSpeechOptions(payload, voice);
  // Thư viện phát âm áp dụng trên cả văn bản trước khi chia đoạn để cụm nhiều từ không bị cắt giữa chừng.
  const pronunciationOptions = Object.prototype.hasOwnProperty.call(payload, "pronunciationLibraryId")
    ? { libraryId: payload.pronunciationLibraryId }
    : {};
  const pronunciationResult = applyPronunciations(text, options.language, pronunciationOptions);
  const speechText = payload.normalizeText && looksVietnamese(pronunciationResult.text, options.language)
    ? normalizeVietnameseText(pronunciationResult.text)
    : pronunciationResult.text;
  const chunks = splitSpeechText(speechText, MAX_SYNTHESIS_CHUNK_CHARACTERS);
  const outputId = crypto.randomUUID();
  const outputPath = path.join(outputDir, `${outputId}.wav`);
  const chunkPaths = chunks.length > 1
    ? chunks.map(() => path.join(outputDir, `${crypto.randomUUID()}.wav`))
    : [outputPath];
  const chunkResults = [];
  const totalCharacters = Math.max(1, Array.from(speechText).length);
  const pausesMs = chunks.slice(0, -1).map((chunk) => pauseForSpeechBoundary(chunk.breakType, {
    chunkPauseMs: SYNTHESIS_CHUNK_PAUSE_MS,
    paragraphPauseMs: SYNTHESIS_PARAGRAPH_PAUSE_MS,
    clausePauseMs: SYNTHESIS_CLAUSE_PAUSE_MS,
  }));
  let completed = false;

  try {
    for (let index = 0; index < chunks.length; index += 1) {
      throwIfCancelled();
      const chunk = chunks[index];
      const chunkDuration = options.duration === null
        ? null
        : Math.max(0.1, options.duration * Array.from(chunk.text).length / totalCharacters);
      chunkResults.push(await synthesizeSpeechChunk(payload, {
        text: chunk.text,
        voice,
        outputPath: chunkPaths[index],
        options,
        seed: chunks.length > 1 ? deriveChunkSeed(options.seed, index) : options.seed,
        duration: chunkDuration,
      }));
    }

    const outputInfo = chunks.length > 1
      ? concatenateWavFiles(chunkPaths, outputPath, {
        sampleRate: chunkResults[0]?.result.sampleRate,
        pausesMs,
      })
      : {
        duration: chunkResults[0]?.result.duration || 0,
        sampleRate: chunkResults[0]?.result.sampleRate || 24000,
      };
    const record = createSpeechRecord(payload, {
      outputId,
      text,
      voice,
      options,
      chunks,
      outputInfo,
      pausesMs,
      pronunciationMatches: pronunciationResult.applied,
      speechText,
    });

    if (payload.subtitles?.enabled === true) await attachSubtitles(record, payload.subtitles);
    if (persistHistory) addHistory(record);
    completed = true;
    return record;
  } finally {
    for (const chunkPath of chunkPaths) {
      if (chunkPath !== outputPath) fs.rmSync(chunkPath, { force: true });
    }
    if (!completed) fs.rmSync(outputPath, { force: true });
  }
}

async function combineSpeakerSegments(payload, segments, segmentRecords, { persistHistory = true, replaceHistoryId = null } = {}) {
  const outputId = crypto.randomUUID();
  const outputFileName = `${outputId}.wav`;
  const outputPath = path.join(outputDir, outputFileName);
  const speakerArchiveFileName = `${outputId}-speakers.zip`;
  const speakerArchivePath = path.join(outputDir, speakerArchiveFileName);
  let completed = false;

  try {
    const outputInfo = concatenateWavFiles(
      segmentRecords.map((record) => path.join(outputDir, path.basename(record.audioUrl))),
      outputPath,
      {
        sampleRate: segmentRecords[0]?.sampleRate,
        pauseMs: SYNTHESIS_SPEAKER_PAUSE_MS,
      },
    );
    const speakerArchiveUrl = createSpeakerArchive(outputId, segmentRecords);

    const combinedText = segments.map((segment) => segment.text).join("\n\n");
    const pronunciationMatches = segmentRecords.flatMap((record, index) => (record.pronunciationMatches || []).map((match) => ({
      ...match,
      segmentIndex: index + 1,
    })));
    const totalChunkCount = segmentRecords.reduce((total, record) => total + (record.chunkCount || 1), 0);
    const record = {
      id: outputId,
      title: combinedText.slice(0, 58) + (combinedText.length > 58 ? "…" : ""),
      text: combinedText,
      voiceId: segments.length === 1 ? segmentRecords[0].voiceId : null,
      voiceName: segments.length === 1 ? segmentRecords[0].voiceName : `${segments.length} speakers`,
      language: new Set(segmentRecords.map((record) => record.language)).size === 1
        ? segmentRecords[0].language : "auto",
      speed: segmentRecords[0].speed,
      steps: segmentRecords[0].steps,
      duration: Math.round(outputInfo.duration * 1000) / 1000,
      sampleRate: outputInfo.sampleRate || 24000,
      audioUrl: `/outputs/${outputFileName}`,
      speakerArchiveUrl,
      provider: "omnivoice",
      ...(Object.prototype.hasOwnProperty.call(payload, "pronunciationLibraryId")
        ? { pronunciationLibraryId: payload.pronunciationLibraryId || null }
        : {}),
      speakerCount: segments.length,
      speakers: segments.map((segment, index) => ({
        ...(segment.id ? { id: segment.id } : {}),
        index: index + 1,
        text: segment.text,
        voiceId: segmentRecords[index].voiceId,
        voiceName: segmentRecords[index].voiceName,
        language: segmentRecords[index].language,
        duration: segmentRecords[index].duration,
        sampleRate: segmentRecords[index].sampleRate || 24000,
        audioUrl: segmentRecords[index].audioUrl,
        ...(segmentRecords[index].chunkCount ? { chunkCount: segmentRecords[index].chunkCount } : {}),
      })),
      ...(totalChunkCount > segments.length ? {
        chunkCount: totalChunkCount,
        chunking: {
          enabled: true,
          maxCharacters: MAX_SYNTHESIS_CHUNK_CHARACTERS,
          speakerPauseMs: SYNTHESIS_SPEAKER_PAUSE_MS,
        },
      } : {}),
      ...(pronunciationMatches.length ? { pronunciationMatches } : {}),
      ...(payload.batchId ? { batchId: String(payload.batchId) } : {}),
      ...(payload.variantIndex ? { variantIndex: Number(payload.variantIndex) } : {}),
      createdAt: new Date().toISOString(),
    };

    if (payload.subtitles?.enabled === true) await attachSubtitles(record, payload.subtitles);
    if (replaceHistoryId) replaceHistory(replaceHistoryId, record);
    else if (persistHistory) addHistory(record);
    completed = true;
    return record;
  } finally {
    if (!completed) {
      fs.rmSync(outputPath, { force: true });
      fs.rmSync(speakerArchivePath, { force: true });
    }
  }
}

async function synthesizeMultiSpeaker(payload, segments, { persistHistory = true } = {}) {
  for (const segment of segments) {
    const voice = findVoice(segment.voiceId);
    if (!voice) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice của một trong các speaker.");
    }
    // Validate the entire request before generating any partial audio.
    resolveSpeechOptions(payload, voice);
  }

  const segmentRecords = [];
  let completed = false;
  try {
    const segmentSeed = payload.seed === undefined || payload.seed === null
      ? null
      : Math.round(clamp(parseOptionalNumber(payload.seed, 0) ?? 0, 0, 2147483647));
    for (const [index, segment] of segments.entries()) {
      throwIfCancelled();
      const record = await synthesizeSpeech({
        ...payload,
        segments: undefined,
        text: segment.text,
        voiceId: segment.voiceId,
        batchId: undefined,
        variantIndex: undefined,
        seed: segmentSeed === null ? crypto.randomInt(1, 2147483647) : deriveChunkSeed(segmentSeed, index),
        subtitles: undefined,
      }, { persistHistory: false });
      segmentRecords.push(record);
    }
    const record = await combineSpeakerSegments(payload, segments, segmentRecords, { persistHistory });
    completed = true;
    return record;
  } finally {
    if (!completed) {
      for (const segmentRecord of segmentRecords) {
        fs.rmSync(path.join(outputDir, path.basename(segmentRecord.audioUrl)), { force: true });
      }
    }
  }
}

function createSpeakerArchive(outputId, records) {
  const archiveFileName = `${outputId}-speakers.zip`;
  const archivePath = path.join(outputDir, archiveFileName);
  try {
    writeStoredZipArchive(
      archivePath,
      records.map((record, index) => ({
        archiveName: `speaker_${String(index + 1).padStart(2, "0")}.wav`,
        filePath: path.join(outputDir, path.basename(record.audioUrl)),
      })),
    );
    return `/outputs/${archiveFileName}`;
  } catch (error) {
    fs.rmSync(archivePath, { force: true });
    throw error;
  }
}

async function synthesizeSpeech(payload, { persistHistory = true, includeSpeakerArchive = false } = {}) {
  runtime.assertEnabled("speech");
  const segments = normalizeSpeechSegments(payload);
  if (segments.length > 1) return synthesizeMultiSpeaker(payload, segments, { persistHistory });

  const text = segments[0].text;
  const voice = findVoice(segments[0].voiceId);
  if (!voice) {
    throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này trong thư viện.");
  }
  const record = await synthesizeTextWithVoice(payload, text, voice, {
    persistHistory: includeSpeakerArchive ? false : persistHistory,
  });
  if (!includeSpeakerArchive) return record;

  try {
    const archivedRecord = {
      ...record,
      speakerArchiveUrl: createSpeakerArchive(record.id, [record]),
    };
    if (persistHistory) addHistory(archivedRecord);
    return archivedRecord;
  } catch (error) {
    fs.rmSync(path.join(outputDir, path.basename(record.audioUrl)), { force: true });
    throw error;
  }
}

async function synthesizeVariants(payload) {
  runtime.assertEnabled("speech");
  const segments = normalizeSpeechSegments(payload);
  const variantCount = Number(payload.variantCount ?? 1);
  if (!Number.isInteger(variantCount) || !VARIANT_COUNT_OPTIONS.has(variantCount)) {
    throw new ApiError(400, "invalid_variant_count", "Số bản tạo chỉ được là 1, 2 hoặc 4.");
  }
  const batchId = crypto.randomUUID();
  const seeds = new Set();
  const preferredSeed = Number(findVoice(segments[0]?.voiceId)?.preferredSeed) || null;
  const variants = VARIANT_CONFIGS.slice(0, variantCount).map((config, index) => {
    // Bản đầu tiên dùng seed đã ghim của voice (nếu có) để tái tạo đúng giọng ưng ý.
    let seed = index === 0 && preferredSeed ? preferredSeed : crypto.randomInt(1, 2147483647);
    while (seeds.has(seed)) seed = crypto.randomInt(1, 2147483647);
    seeds.add(seed);
    return { ...config, variantIndex: index + 1, seed };
  });
  reportProgress(0, variantCount * segments.reduce(
    (total, segment) => total + Math.max(1, splitSpeechText(segment.text, MAX_SYNTHESIS_CHUNK_CHARACTERS).length),
    0,
  ));
  const generations = [];
  for (const variant of variants) {
    throwIfCancelled();
    const generationPayload = { ...payload, ...variant, batchId };
    generations.push(segments.length > 1
      ? await synthesizeMultiSpeaker(generationPayload, segments)
      : await synthesizeSpeech(generationPayload, { includeSpeakerArchive: true }));
  }
  return { batchId, variantCount, generations };
}

async function regenerateSpeakerSegment(parentId, payload) {
  runtime.assertEnabled("speech");
  const parent = findHistory(parentId);
  if (!parent) throw new ApiError(404, "history_not_found", "Không tìm thấy bản ghép cần cập nhật.");
  if (!Array.isArray(parent.speakers) || parent.speakers.length < 2) {
    throw new ApiError(409, "segment_audio_unavailable", "Bản tạo này chưa lưu audio riêng cho từng phân đoạn. Hãy tạo toàn bộ một lần bằng phiên bản mới.");
  }

  const requestedId = String(payload.segmentId || "").trim();
  const requestedIndex = Number(payload.segmentIndex);
  const segmentIndex = requestedId
    ? parent.speakers.findIndex((speaker) => speaker.id === requestedId)
    : Number.isInteger(requestedIndex) ? requestedIndex : -1;
  if (segmentIndex < 0 || segmentIndex >= parent.speakers.length) {
    throw new ApiError(400, "segment_not_found", "Không tìm thấy phân đoạn cần tạo lại trong bản ghép.");
  }

  const segments = parent.speakers.map((speaker, index) => ({
    id: speaker.id || null,
    text: index === segmentIndex ? String(payload.text || "").trim() : String(speaker.text || "").trim(),
    voiceId: index === segmentIndex ? String(payload.voiceId || "").trim() : String(speaker.voiceId || "").trim(),
  }));
  if (!segments[segmentIndex].text || !segments[segmentIndex].voiceId) {
    throw new ApiError(400, "segment_invalid", "Phân đoạn cần có nội dung và voice trước khi tạo lại.");
  }

  const segmentRecords = parent.speakers.map((speaker) => {
    const audioUrl = String(speaker.audioUrl || "");
    const match = audioUrl.match(/^\/outputs\/([^/]+)$/u);
    const audioPath = match ? path.join(outputDir, match[1]) : null;
    if (!match || !audioPath || path.dirname(audioPath) !== outputDir || !fs.existsSync(audioPath)) {
      throw new ApiError(409, "segment_audio_missing", "Một file audio phân đoạn không còn tồn tại. Hãy tạo lại toàn bộ bài.");
    }
    return {
      text: speaker.text,
      voiceId: speaker.voiceId,
      voiceName: speaker.voiceName,
      language: speaker.language || findVoice(speaker.voiceId)?.omnivoiceLanguageCode || parent.language,
      duration: speaker.duration,
      sampleRate: speaker.sampleRate || parent.sampleRate || 24000,
      audioUrl,
      chunkCount: speaker.chunkCount,
    };
  });

  let replacement = null;
  try {
    replacement = await synthesizeSpeech({
      ...payload,
      segments: undefined,
      text: segments[segmentIndex].text,
      voiceId: segments[segmentIndex].voiceId,
      batchId: undefined,
      variantIndex: undefined,
      subtitles: undefined,
    }, { persistHistory: false });
    segmentRecords[segmentIndex] = replacement;
    const record = await combineSpeakerSegments({
      ...payload,
      batchId: parent.batchId,
      variantIndex: parent.variantIndex,
      language: payload.language || parent.language,
    }, segments, segmentRecords, { replaceHistoryId: parent.id });
    removeHistoryAssets([parent]);
    return { record, segmentIndex };
  } catch (error) {
    if (replacement?.audioUrl) fs.rmSync(path.join(outputDir, path.basename(replacement.audioUrl)), { force: true });
    throw error;
  }
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

app.get("/api/health", async (_request, response) => {
  response.json({
    name: "VoiceNgon",
    version: "0.1.0",
    engine: omnivoice.status(),
    speech: {
      maxCharacters: MAX_SPEECH_CHARACTERS,
      maxCharactersPerChunk: MAX_SYNTHESIS_CHUNK_CHARACTERS,
      chunkPauseMs: SYNTHESIS_CHUNK_PAUSE_MS,
      paragraphPauseMs: SYNTHESIS_PARAGRAPH_PAUSE_MS,
      clausePauseMs: SYNTHESIS_CLAUSE_PAUSE_MS,
      speakerPauseMs: SYNTHESIS_SPEAKER_PAUSE_MS,
    },
    subtitles: whisper.status(),
    hardware: detectHardwareProfile(),
    resources: resources.status(),
    api: "ready",
  });
});

app.get("/api/resources", (_request, response) => {
  response.json(resources.status());
});

app.post("/api/resources/repair", async (request, response, next) => {
  try {
    const requestedIds = Array.isArray(request.body?.resourceIds) ? request.body.resourceIds.map(String) : null;
    const manifest = resources.loadManifest();
    const resourceIds = requestedIds?.length
      ? requestedIds
      : manifest?.resources.filter((resource) => resource.critical).map((resource) => resource.id);
    response.json(await resources.verify({ resourceIds, full: true, repair: true }));
  } catch (error) {
    next(error);
  }
});

app.get("/api/runtime", async (_request, response, next) => {
  try {
    response.json(await runtime.snapshot());
  } catch (error) {
    next(error);
  }
});

app.patch("/api/runtime/:id", async (request, response, next) => {
  try {
    if (typeof request.body?.enabled !== "boolean") {
      throw new ApiError(400, "runtime_enabled_invalid", "enabled phải là true hoặc false.");
    }
    response.json(await runtime.setEnabled(request.params.id, request.body.enabled));
  } catch (error) {
    next(error);
  }
});

app.post("/api/runtime/reset", async (_request, response, next) => {
  try {
    response.json(await runtime.reset());
  } catch (error) {
    next(error);
  }
});

app.get("/api/voices", (request, response) => {
  const serializeVoice = request.query.view === "library" ? publicVoiceLibrarySummary : publicVoice;
  response.json({
    voices: listVoices({ query: request.query.q, language: request.query.language }).map(serializeVoice),
  });
});

app.get("/api/voices/:id/preview", (request, response, next) => {
  try {
    const voice = findVoice(request.params.id);
    if (!voice) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này.");
    }

    const previewPath = resolveVoiceAssetPath(voice.refAudioPath);
    if (!previewPath || !fs.existsSync(previewPath)) {
      throw new ApiError(404, "voice_preview_not_found", "Không tìm thấy file nghe thử của voice này.");
    }

    response.sendFile(previewPath);
  } catch (error) {
    next(error);
  }
});

app.get("/api/pronunciations", (request, response, next) => {
  try {
    response.json({ pronunciations: listPronunciations({ language: request.query.language, libraryId: request.query.libraryId }) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/pronunciation-libraries", (request, response, next) => {
  try {
    response.json({ libraries: listPronunciationLibraries({ language: request.query.language }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/pronunciation-libraries", (request, response, next) => {
  try {
    response.status(201).json({ library: addPronunciationLibrary(request.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/pronunciation-libraries/:id", (request, response, next) => {
  try {
    response.json({ library: updatePronunciationLibrary(request.params.id, request.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/pronunciation-libraries/:id", (request, response, next) => {
  try {
    response.json({ library: removePronunciationLibrary(request.params.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/pronunciations", (request, response, next) => {
  try {
    response.status(201).json({ pronunciation: addPronunciation(request.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/pronunciations/bulk", (request, response, next) => {
  try {
    const payload = addPronunciations(request.body || {});
    response.status(201).json({ pronunciations: payload.entries, library: payload.library });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/pronunciations/:id", (request, response, next) => {
  try {
    response.json({ pronunciation: updatePronunciation(request.params.id, request.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/pronunciations", (request, response, next) => {
  try {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids : [];
    if (!ids.length) {
      throw new ApiError(400, "pronunciation_ids_required", "Cần có ít nhất một id quy tắc phiên âm để xoá.");
    }

    const removed = removePronunciationsMany(ids);
    if (!removed.length) {
      throw new ApiError(404, "pronunciation_not_found", "Không tìm thấy quy tắc phiên âm đã chọn.");
    }

    response.json({ removedIds: removed.map((entry) => entry.id), count: removed.length });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/pronunciations/:id", (request, response, next) => {
  try {
    response.json({ pronunciation: removePronunciation(request.params.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/synthesize", async (request, response, next) => {
  try {
    const record = await synthesizeSpeech(request.body || {}, { includeSpeakerArchive: true });
    response.status(201).json(record);
  } catch (error) {
    next(error);
  }
});

app.post("/api/synthesize/variants", async (request, response, next) => {
  let started = null;
  try {
    const controller = new AbortController();
    started = startProgress(request.body?.progressId);
    response.on("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    const payload = await requestContext.run({ signal: controller.signal, progress: started?.progress }, () => synthesizeVariants(request.body || {}));
    response.status(201).json(payload);
  } catch (error) {
    next(error);
  } finally {
    finishProgress(started);
  }
});

app.get("/api/synthesize/progress/:id", (request, response) => {
  const progress = progressById.get(String(request.params.id).slice(0, 64));
  response.json(progress ? { done: progress.done, total: progress.total, finished: progress.finished } : { done: 0, total: 0, finished: true });
});

app.post("/api/synthesize/:id/segments/regenerate", async (request, response, next) => {
  try {
    response.status(201).json(await regenerateSpeakerSegment(request.params.id, request.body || {}));
  } catch (error) {
    next(error);
  }
});

app.post("/api/subtitles/render", (request, response, next) => {
  try {
    response.json({ subtitles: renderSubtitles(request.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/history/:id/subtitles", async (request, response, next) => {
  try {
    const record = await createSubtitlesForHistory(request.params.id, request.body?.settings || request.body || {});
    response.status(201).json({ record, subtitles: record.subtitles });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voices/clone", upload.single("audio"), (request, response, next) => {
  try {
    if (!request.file) {
      throw new ApiError(400, "audio_required", "Chọn file âm thanh tham chiếu trước.");
    }

    const name = String(request.body.name || "").trim();
    const language = String(request.body.language || "").trim();
    const languageCode = String(request.body.languageCode || "").trim().toLowerCase();
    const gender = String(request.body.gender || "").trim().toLowerCase();
    const age = String(request.body.age || "").trim().toLowerCase();
    const accent = String(request.body.accent || "").trim();
    const category = String(request.body.category || "").trim().toLowerCase();
    const descriptor = String(request.body.descriptor || "").trim();
    const description = String(request.body.description || "").trim();
    const refText = normalizeReferenceText(request.body.refText);
    const permissionConfirmed = request.body.permissionConfirmed === "true";
    if (!name || !language || !languageCode || !gender || !age || !accent || !category || !descriptor || !description || !refText || !permissionConfirmed) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_metadata_required", "Cần điền đầy đủ hồ sơ voice và xác nhận quyền sử dụng file tham chiếu.");
    }
    if (!/^[a-z]{2,3}$/u.test(languageCode)) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_language_invalid", "Mã ngôn ngữ phải là ISO như vi hoặc en.");
    }
    if (!["female", "male", "neutral"].includes(gender)) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_gender_invalid", "Giới tính voice không hợp lệ.");
    }
    if (!["young", "middle_aged", "old"].includes(age)) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_age_invalid", "Nhóm tuổi voice không hợp lệ.");
    }
    if (!["narration", "conversation", "education", "commercial", "podcast", "character", "professional"].includes(category)) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_category_invalid", "Mục đích sử dụng voice không hợp lệ.");
    }
    if (description.length < 20) {
      fs.rmSync(request.file.path, { force: true });
      throw new ApiError(400, "clone_description_too_short", "Mô tả voice cần ít nhất 20 ký tự.");
    }

    const avatarSeed = [name, languageCode, gender, age, accent, category, descriptor]
      .map((value) => value.toLocaleLowerCase())
      .join("|");
    const storedAudio = adoptContentAddressedFile(request.file.path, voiceAssetDir);
    const voice = addVoice({
      id: `clone-${crypto.randomUUID()}`,
      name,
      descriptor,
      description,
      language,
      languageCode,
      accent,
      gender,
      age,
      category,
      mode: "clone",
      refText,
      refAudioPath: toStoredDataPath(storedAudio.path),
      source: "local",
      sourceType: "local-voice-clone",
      favorite: false,
      avatar: "generated-" + voiceProfileHash(avatarSeed),
    });

    response.status(201).json({ voice: publicVoice(voice) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/voices/:id", (request, response, next) => {
  try {
    const currentVoice = findVoice(request.params.id);
    if (!currentVoice) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này.");
    }

    const body = request.body || {};
    const name = String(body.name ?? currentVoice.name ?? "").trim();
    const language = String(body.language ?? currentVoice.language ?? "").trim();
    const languageCode = String(body.languageCode ?? currentVoice.languageCode ?? "").trim().toLowerCase();
    const gender = String(body.gender ?? currentVoice.gender ?? "").trim().toLowerCase();
    const age = String(body.age ?? currentVoice.age ?? "").trim().toLowerCase();
    const accent = String(body.accent ?? currentVoice.accent ?? "").trim();
    const category = String(body.category ?? currentVoice.category ?? "").trim().toLowerCase();
    const descriptor = String(body.descriptor ?? currentVoice.descriptor ?? "").trim();
    const description = String(body.description ?? currentVoice.description ?? "").trim();
    const refText = normalizeReferenceText(body.refText ?? currentVoice.refText);
    if (normalizeVoiceLanguage(languageCode) !== normalizeVoiceLanguage(currentVoice.languageCode)) {
      throw new ApiError(400, "voice_language_locked", "Ngôn ngữ gắn với audio mẫu và không thể đổi. Hãy tạo voice mới với mẫu đúng ngôn ngữ.");
    }

    if (!name || !language || !languageCode || !gender || !age || !accent || !category || !descriptor || !description || !refText) {
      throw new ApiError(400, "voice_metadata_required", "Cần điền đầy đủ hồ sơ voice trước khi lưu.");
    }
    if (!/^[a-z]{2,3}$/u.test(languageCode)) {
      throw new ApiError(400, "voice_language_invalid", "Mã ngôn ngữ phải là ISO như vi hoặc en.");
    }
    if (!["female", "male", "neutral"].includes(gender)) {
      throw new ApiError(400, "voice_gender_invalid", "Giới tính voice không hợp lệ.");
    }
    if (!["young", "middle_aged", "old"].includes(age)) {
      throw new ApiError(400, "voice_age_invalid", "Nhóm tuổi voice không hợp lệ.");
    }
    const allowedCategories = new Set(["narration", "conversation", "education", "commercial", "podcast", "character", "professional"]);
    if (currentVoice.category) allowedCategories.add(currentVoice.category);
    if (!allowedCategories.has(category)) {
      throw new ApiError(400, "voice_category_invalid", "Mục đích sử dụng voice không hợp lệ.");
    }
    if (description.length < 20) {
      throw new ApiError(400, "voice_description_too_short", "Mô tả voice cần ít nhất 20 ký tự.");
    }

    const avatarSeed = [name, languageCode, gender, age, accent, category, descriptor]
      .map((value) => value.toLocaleLowerCase())
      .join("|");
    const voice = updateVoice(currentVoice.id, {
      name,
      descriptor,
      description,
      language,
      languageCode,
      accent,
      gender,
      age,
      category,
      refText,
      avatar: "generated-" + voiceProfileHash(avatarSeed),
    });

    response.json({ voice: publicVoice(voice) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/voices/:id/verify-reference", async (request, response, next) => {
  try {
    const voice = findVoice(request.params.id);
    if (!voice?.refAudioPath) throw new ApiError(404, "voice_not_found", "Không tìm thấy voice clone này.");
    const audioPath = resolveVoiceAssetPath(voice.refAudioPath);
    if (!audioPath || !fs.existsSync(audioPath)) {
      throw new ApiError(409, "voice_asset_missing", "File tham chiếu của voice clone không còn tồn tại.");
    }
    const result = await whisper.transcribe({ audioPath, text: voice.refText, language: voice.languageCode });
    const vietnamese = looksVietnamese(voice.refText, voice.languageCode);
    const prepare = (value) => (vietnamese ? normalizeVietnameseText(value) : value);
    const wer = wordErrorRate(prepare(voice.refText), prepare(result.asrText));
    const durationSeconds = result.durationSeconds || null;
    const warnings = [];
    if (durationSeconds && durationSeconds < 3) warnings.push("Bản ghi ngắn hơn 3 giây nên khó clone ổn định.");
    if (durationSeconds && durationSeconds > 15) warnings.push("Bản ghi dài hơn 15 giây; 5–10 giây thường đủ và nhanh hơn.");
    if (wer > 0.3) warnings.push("Văn bản tham chiếu lệch nhiều so với lời trong audio; hãy sửa lại cho khớp từng chữ.");
    response.json({ wer: Math.round(wer * 1000) / 1000, durationSeconds, transcript: result.asrText, warnings });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/voices/:id/preferred-seed", (request, response, next) => {
  try {
    const voice = findVoice(request.params.id);
    if (!voice) throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này.");
    const raw = request.body?.seed;
    const seed = raw === null || raw === undefined ? null : Math.round(Number(raw));
    if (seed !== null && (!Number.isInteger(seed) || seed < 1 || seed > 2147483647)) {
      throw new ApiError(400, "invalid_seed", "Seed phải là số nguyên từ 1 đến 2147483647.");
    }
    response.json({ voice: publicVoice(updateVoice(voice.id, { preferredSeed: seed })) });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/voices/:id/favorite", (request, response, next) => {
  try {
    const currentVoice = findVoice(request.params.id);
    if (!currentVoice) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này.");
    }
    if (typeof request.body?.favorite !== "boolean") {
      throw new ApiError(400, "voice_favorite_invalid", "Trạng thái yêu thích không hợp lệ.");
    }

    const voice = updateVoice(currentVoice.id, { favorite: request.body.favorite });
    response.json({ voice: publicVoice(voice) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/voices", (request, response, next) => {
  try {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids : [];
    if (!ids.length) {
      throw new ApiError(400, "voice_ids_required", "Cần có ít nhất một id voice để xoá.");
    }

    const removed = removeVoicesMany(ids);
    if (!removed.length) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice đã chọn.");
    }

    removeVoiceAssets(removed);
    response.json({ removedIds: removed.map((voice) => voice.id), count: removed.length });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/voices/:id", (request, response, next) => {
  try {
    const removed = removeVoice(request.params.id);
    if (!removed) {
      throw new ApiError(404, "voice_not_found", "Không tìm thấy voice này.");
    }

    removeVoiceAssets([removed]);
    response.json({ removedIds: [removed.id], count: 1 });
  } catch (error) {
    next(error);
  }
});

app.get("/api/history", (_request, response) => {
  response.json({ history: listHistory() });
});

app.delete("/api/history", (request, response, next) => {
  try {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids : [];
    if (!ids.length) {
      throw new ApiError(400, "history_ids_required", "Cần có ít nhất một id history để xoá.");
    }

    const removed = removeHistoryMany(ids);
    if (!removed.length) {
      throw new ApiError(404, "history_not_found", "Không tìm thấy bản ghi history đã chọn.");
    }

    removeHistoryAssets(removed);
    response.json({ removedIds: removed.map((record) => record.id), count: removed.length });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/history/:id", (request, response, next) => {
  try {
    const removed = removeHistory(request.params.id);
    if (!removed) {
      throw new ApiError(404, "history_not_found", "Không tìm thấy bản ghi history này.");
    }

    removeHistoryAssets([removed]);
    response.json({ removedIds: [removed.id], count: 1 });
  } catch (error) {
    next(error);
  }
});

app.get("/api/agent/manifest", (_request, response) => {
  response.json({
    name: "VoiceNgon Agent",
    version: "0.1.0",
    protocol: "twelvelabs-agent/1",
    transport: "HTTP+JSON",
    endpoint: "/api/agent/rpc",
    localOnly: true,
    tools: agentTools,
  });
});

async function callAgentTool(name, args = {}) {
  if (name === "voices.list") {
    return { voices: listVoices(args).map(publicVoice) };
  }
  if (name === "speech.health") {
    return { engine: omnivoice.status() };
  }
  if (name === "speech.synthesize") {
    return { audio: await synthesizeSpeech(args) };
  }
  if (name === "speech.synthesize_variants") {
    return await synthesizeVariants(args);
  }
  if (name === "pronunciations.list") {
    return { pronunciations: listPronunciations(args) };
  }
  throw new ApiError(404, "tool_not_found", `Agent tool không tồn tại: ${name}`);
}

app.post("/api/agent/rpc", async (request, response) => {
  const body = request.body || {};
  const id = Object.prototype.hasOwnProperty.call(body, "id") ? body.id : null;
  const fail = (code, message, data = undefined) =>
    response.json({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });

  if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    fail(-32600, "Request phải là JSON-RPC 2.0 và có method.");
    return;
  }

  try {
    if (body.method === "initialize") {
      response.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2026-01-01",
          serverInfo: { name: "VoiceNgon Agent", version: "0.1.0" },
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (body.method === "tools/list") {
      response.json({ jsonrpc: "2.0", id, result: { tools: agentTools } });
      return;
    }

    if (body.method === "tools/call") {
      const name = body.params?.name;
      if (!name) {
        fail(-32602, "tools/call cần params.name.");
        return;
      }
      const result = await callAgentTool(name, body.params?.arguments || {});
      response.json({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        },
      });
      return;
    }

    fail(-32601, `Method không được hỗ trợ: ${body.method}`);
  } catch (error) {
    const statusError = error instanceof ApiError ? error : null;
    fail(statusError?.status === 404 ? -32601 : -32000, error.message, {
      code: error.code || "agent_error",
    });
  }
});

app.use((request, response, next) => {
  if (request.method === "GET" && fs.existsSync(distIndex) && !request.path.startsWith("/api/") && !request.path.startsWith("/outputs/") && !request.path.startsWith("/voice-references/")) {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.sendFile(distIndex, { cacheControl: false });
    return;
  }
  next();
});

app.use((error, _request, response, _next) => {
  const unavailableCodes = new Set([
    "python_not_found",
    "omnivoice_not_installed",
    "omnivoice_import_error",
    "model_load_error",
    "worker_stopped",
    "whisper_runtime_unavailable",
    "whisper_model_missing",
    "whisper_python_not_found",
    "whisper_worker_stopped",
  ]);
  const status = error instanceof ApiError || error instanceof VoiceLanguageError || error instanceof RuntimeFeatureDisabledError || error instanceof PronunciationStoreError
    ? error.status
    : error instanceof multer.MulterError || error.message?.startsWith("Chỉ nhận file audio hoặc video")
      ? 400
        : error instanceof OmniVoiceServiceError
          ? (unavailableCodes.has(error.code) ? 503 : 422)
          : error instanceof WhisperServiceError
            ? (unavailableCodes.has(error.code) ? 503 : 422)
            : Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
              ? error.status
              : 500;
  const code = error.code || (error instanceof multer.MulterError ? "upload_error" : "internal_error");
  const message = error.message || "Có lỗi xảy ra ở VoiceNgon.";
  response.status(status).json({ error: { code, message } });
});

function warmupVoiceRequest() {
  try {
    const lastVoiceId = listHistory()[0]?.voiceId;
    const voice = (lastVoiceId && findVoice(lastVoiceId))
      || listVoices({}).find((candidate) => candidate.mode === "clone" && candidate.languageCode === "vi");
    const refAudio = voice?.mode === "clone" && voice.refAudioPath ? resolveVoiceAssetPath(voice.refAudioPath) : null;
    if (!refAudio || !fs.existsSync(refAudio)) return {};
    return { refAudio, refText: voice.refText, language: voice.languageCode, voiceLanguage: voice.languageCode };
  } catch {
    return {};
  }
}

const server = app.listen(port, host, () => {
  console.log(`VoiceNgon API: http://${host}:${port}`);
  omnivoice.start().catch((error) => console.warn(`VoiceNgon: không khởi động được OmniVoice: ${error.message}`));

  if (process.env.RUNTIME_PRELOAD_SPEECH !== "false") {
    omnivoice.preload(warmupVoiceRequest())
      .then(() => console.log("VoiceNgon: OmniVoice đã được nạp sẵn."))
      .catch((error) => console.warn(`VoiceNgon: không nạp sẵn được OmniVoice: ${error.message}`));
  }
});

function shutdown(signal) {
  console.log(`\n${signal}: shutting down VoiceNgon`);
  omnivoice.shutdown();
  whisper.shutdown();
  server.close(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
