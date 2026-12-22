// Checkpoint Whisper dùng chung cho server, script đóng gói và benchmark.
// large-v3-turbo nhận dạng tiếng Việt chính xác hơn nhiều so với small mà vẫn đủ
// nhanh trên CPU int8 của chip M đời mới.
export const DEFAULT_WHISPER_MODEL = "large-v3-turbo";

// Alias không thuộc Systran/faster-whisper-<alias> trên Hugging Face.
const MODEL_REPOS = {
  "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
};

export function whisperModelName(env = process.env) {
  return env.WHISPER_MODEL?.trim() || DEFAULT_WHISPER_MODEL;
}

export function whisperModelRepo(modelSize) {
  const normalized = String(modelSize || DEFAULT_WHISPER_MODEL).trim();
  return normalized.includes("/") ? normalized : MODEL_REPOS[normalized] || `Systran/faster-whisper-${normalized}`;
}

// Khớp safe_model_dir_name() trong python/whisper_transcribe.py.
export function whisperModelFolderName(modelSize) {
  const normalized = String(modelSize || DEFAULT_WHISPER_MODEL).replace(/\\/gu, "/").replace(/\/+$/u, "");
  return (normalized.includes("/") ? normalized.split("/").pop() : `faster-whisper-${normalized}`).replace(/:/gu, "-");
}
