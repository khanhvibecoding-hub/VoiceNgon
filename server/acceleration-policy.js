// Cấu hình cố định cho máy chạy VoiceNgon: Apple M5 Pro, 48GB RAM.
// Model OmniVoice chỉ ~1.6GB nên RAM dư dùng để giữ nhiều prompt clone và wire
// bộ nhớ Metal; Whisper chạy CPU int8 trên toàn bộ lõi Super + Performance.
const PROMPT_CACHE_SIZE = 32;

function text(value) {
  const normalized = String(value ?? "").trim();
  return normalized || null;
}

function positiveInteger(value, fallback = null) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Build one explicit acceleration policy for the Node API and Python workers.
 *
 * OmniVoice runs through MLX-Audio on Metal. faster-whisper/CTranslate2 does
 * not accept `mps`, so Whisper stays on the CPU/Accelerate path.
 */
export function buildAccelerationPlan({
  platform = process.platform,
  arch = process.arch,
  cpuCount = 1,
  performanceCores = null,
  env = process.env,
} = {}) {
  const whisperCpuThreads = positiveInteger(env.WHISPER_CPU_THREADS, positiveInteger(performanceCores, cpuCount));

  return {
    target: `${platform}-${arch}`,
    omnivoice: {
      backend: "mlx",
      device: "metal",
      dtype: "bfloat16",
      promptCacheSize: PROMPT_CACHE_SIZE,
    },
    whisper: {
      backend: "faster-whisper",
      device: "cpu",
      computeType: text(env.WHISPER_COMPUTE_TYPE) || "int8",
      cpuThreads: whisperCpuThreads,
    },
  };
}

export function workerEnvironment(plan, sourceEnv = process.env) {
  return {
    OMP_NUM_THREADS: sourceEnv.OMP_NUM_THREADS || String(plan.whisper.cpuThreads),
    VECLIB_MAXIMUM_THREADS: sourceEnv.VECLIB_MAXIMUM_THREADS || String(plan.whisper.cpuThreads),
    OMNIVOICE_PROMPT_CACHE_SIZE: sourceEnv.OMNIVOICE_PROMPT_CACHE_SIZE || String(plan.omnivoice.promptCacheSize),
  };
}
