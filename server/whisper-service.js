import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";

import { alignSubtitleTimings } from "../shared/subtitles.js";
import { whisperModelFolderName, whisperModelName } from "../shared/whisper-model.js";
import { workerEnvironment } from "./acceleration-policy.js";
import { getDataDir, getRuntimeDir } from "./app-paths.js";
import { detectHardwareProfile, recommendedWhisperSettings } from "./hardware.js";
import { resolvePython } from "./omnivoice-service.js";
import { getResourceManager, resolveManagedResourcePath } from "./resource-manager.js";

const TARGET = `${process.platform}-${process.arch}`;

function executableName() {
  return "whisper-transcribe";
}

function runtimeWorkingDirectory(rootDir) {
  return rootDir.endsWith(".asar") ? `${rootDir}.unpacked` : rootDir;
}

async function pathExists(filePath) {
  try {
    await fsPromises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function spawnCollect(command, args, { cwd, env, timeoutMs = 20 * 60 * 1000, onSpawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, PYTHONUNBUFFERED: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    onSpawn?.(child);
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error("Whisper transcription timed out."));
    }, timeoutMs);
    timeout.unref?.();
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk.toString()}`.slice(-3000); });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(`Whisper exited with ${signal || `code ${code}`}${stderr ? `: ${stderr.trim()}` : ""}`));
    });
  });
}

export class WhisperServiceError extends Error {
  constructor(message, code = "whisper_error", details = undefined) {
    super(message);
    this.name = "WhisperServiceError";
    this.code = code;
    this.details = details;
  }
}

export class WhisperService {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.runtimeWorkingDirectory = runtimeWorkingDirectory(rootDir);
    const configuredVendorDir = process.env.WHISPER_VENDOR_DIR?.trim();
    this.vendorDir = configuredVendorDir
      ? path.resolve(configuredVendorDir)
      : path.join(getRuntimeDir(), "whisper");
    this.modelDir = path.join(this.vendorDir, "models");
    this.runtimePromise = null;
    this.runtimeState = "idle";
    this.lastError = null;
    this.activeProcesses = new Set();
    this.resourceManager = getResourceManager(rootDir);
  }

  bundledBinaryPath() {
    return resolveManagedResourcePath(this.rootDir, "whisper", path.posix.join(TARGET, executableName()))
      || path.join(this.vendorDir, TARGET, executableName());
  }

  bundledModelPath() {
    return path.join(this.bundledModelDir(), whisperModelFolderName(whisperModelName()));
  }

  bundledModelDir() {
    return resolveManagedResourcePath(this.rootDir, "whisper", "models") || this.modelDir;
  }

  pythonPath() {
    return process.env.WHISPER_PYTHON?.trim() || resolvePython(this.rootDir);
  }

  requiresBundledRuntime() {
    return process.env.WHISPER_REQUIRE_BUNDLED !== "false" || process.env.VOICE_NGON_PACKAGED === "true";
  }

  status() {
    const bundledBinary = this.bundledBinaryPath();
    const bundled = fs.existsSync(bundledBinary)
      && fs.existsSync(path.join(path.dirname(bundledBinary), "_internal"))
      && fs.existsSync(path.join(this.bundledModelPath(), "model.bin"));
    const hardware = detectHardwareProfile();
    return {
      provider: bundled ? "faster-whisper-bundled" : "faster-whisper",
      model: whisperModelName(),
      target: TARGET,
      bundled,
      state: this.runtimeState,
      ready: this.runtimeState === "ready",
      runtime: bundled ? this.bundledBinaryPath() : this.pythonPath(),
      error: this.lastError,
      hardware,
      acceleration: {
        backend: hardware.recommendations.whisperBackend,
        device: hardware.recommendations.whisperDevice,
        computeType: hardware.recommendations.whisperComputeType,
        cpuThreads: hardware.recommendations.whisperCpuThreads,
      },
      resourceIntegrity: this.resourceManager.status(),
      message: bundled
        ? "Whisper runtime và model đã nằm trong gói VoiceNgon."
        : "Chưa có runtime Whisper bundled; hãy chạy npm run prepare:vendor-whisper trước khi đóng app.",
    };
  }

  async candidateRuntimes() {
    const candidates = [];
    const configured = process.env.WHISPER_TRANSCRIBE?.trim();
    if (configured && !this.requiresBundledRuntime()) {
      candidates.push({ command: configured, args: [], label: "env:WHISPER_TRANSCRIBE", bundled: true });
    }

    const bundledBinary = this.bundledBinaryPath();
    if (await pathExists(bundledBinary) && await pathExists(path.join(path.dirname(bundledBinary), "_internal"))) {
      candidates.push({ command: bundledBinary, args: [], label: `bundled:${TARGET}`, bundled: true });
    }

    if (!this.requiresBundledRuntime()) {
      const scriptPath = path.join(this.rootDir, "python", "whisper_transcribe.py");
      if (await pathExists(scriptPath)) candidates.push({ command: this.pythonPath(), args: [scriptPath], label: "source-python", bundled: false });
    }
    return candidates;
  }

  async resolveRuntime() {
    if (this.runtimePromise) return this.runtimePromise;
    this.runtimePromise = (async () => {
      if (this.requiresBundledRuntime()) {
        const resources = await this.resourceManager.ensureCritical();
        if (!resources.healthy) {
          const error = new WhisperServiceError("Bundled resource integrity check failed.", "resource_integrity_error", JSON.stringify(resources, null, 2));
          this.runtimeState = "error";
          this.lastError = error.message;
          throw error;
        }
      }
      const candidates = await this.candidateRuntimes();
      const failures = [];
      for (const runtime of candidates) {
        try {
          this.runtimeState = "checking";
          await spawnCollect(runtime.command, [...runtime.args, "--self-test"], {
            cwd: this.runtimeWorkingDirectory,
            onSpawn: (child) => {
              this.activeProcesses.add(child);
              child.once("close", () => this.activeProcesses.delete(child));
            },
          });
          this.runtimeState = "ready";
          this.lastError = null;
          return runtime;
        } catch (error) {
          failures.push(`${runtime.label}: ${String(error?.message || error).slice(0, 600)}`);
        }
      }
      this.runtimeState = "error";
      const error = new WhisperServiceError(
        [
          "Whisper runtime unavailable.",
          `Expected bundled runtime at: ${this.bundledBinaryPath()}`,
          "Chạy: npm run prepare:vendor-whisper",
          failures.length ? `Checked:\n- ${failures.join("\n- ")}` : "",
        ].filter(Boolean).join("\n"),
        "whisper_runtime_unavailable",
      );
      this.lastError = error.message;
      throw error;
    })().catch((error) => {
      this.runtimePromise = null;
      throw error;
    });
    return this.runtimePromise;
  }

  async transcribe(payload) {
    const rawAudioPath = String(payload?.audioPath || "").trim();
    if (!rawAudioPath) throw new WhisperServiceError("Không tìm thấy file WAV để tạo phụ đề.", "audio_not_found");
    const audioPath = path.resolve(rawAudioPath);
    if (!fs.existsSync(audioPath)) throw new WhisperServiceError("Không tìm thấy file WAV để tạo phụ đề.", "audio_not_found");

    const runtime = await this.resolveRuntime();
    const tempRoot = path.join(getDataDir(), ".whisper-tmp");
    await fsPromises.mkdir(tempRoot, { recursive: true });
    const tempDir = await fsPromises.mkdtemp(path.join(tempRoot, `${crypto.randomUUID()}-`));
    const rawSrtPath = path.join(tempDir, "raw.srt");
    const wordsPath = path.join(tempDir, "words.json");
    const metadataPath = path.join(tempDir, "metadata.json");
    const modelSize = whisperModelName();
    const language = String(payload?.language || "auto").trim() || "auto";
    const hardware = recommendedWhisperSettings();
    const acceleration = detectHardwareProfile().acceleration;
    try {
      if (runtime.bundled && this.requiresBundledRuntime()) {
        const modelPath = path.join(this.bundledModelDir(), whisperModelFolderName(modelSize));
        if (!fs.existsSync(path.join(modelPath, "model.bin"))) {
          throw new WhisperServiceError(`Thiếu model Whisper bundled tại ${modelPath}.`, "whisper_model_missing");
        }
      }
      this.runtimeState = "transcribing";
      const result = await spawnCollect(runtime.command, [
        ...runtime.args,
        audioPath,
        "--output-srt", rawSrtPath,
        "--output-words", wordsPath,
        "--metadata", metadataPath,
        "--model-size", modelSize,
        "--model-dir", this.requiresBundledRuntime() ? this.bundledModelDir() : (process.env.WHISPER_MODEL_DIR || this.modelDir),
        "--language", language,
        "--device", hardware.device,
        "--compute-type", hardware.computeType,
      ], {
        cwd: this.runtimeWorkingDirectory,
        env: {
          ...workerEnvironment(acceleration),
          WHISPER_CPU_THREADS: String(hardware.cpuThreads || 0),
        },
        timeoutMs: 20 * 60 * 1000,
        onSpawn: (child) => {
          this.activeProcesses.add(child);
          child.once("close", () => this.activeProcesses.delete(child));
        },
      });
      const words = JSON.parse(await fsPromises.readFile(wordsPath, "utf8"));
      const metadata = JSON.parse(await fsPromises.readFile(metadataPath, "utf8").catch(() => "{}"));
      this.runtimeState = "ready";
      return {
        backend: runtime.bundled ? "faster-whisper-bundled" : "faster-whisper",
        runtime: runtime.label,
        model: metadata.modelSize || modelSize,
        language: metadata.language || language,
        wordTimings: alignSubtitleTimings(payload.text, words, Number(metadata.duration || 0) * 1000),
        asrText: words.map((item) => String(item.word ?? "").trim()).filter(Boolean).join(" "),
        durationSeconds: Number(metadata.duration || 0),
        log: result.stderr ? result.stderr.slice(-600) : "",
      };
    } catch (error) {
      this.runtimeState = "error";
      this.lastError = error.message;
      if (error instanceof WhisperServiceError) throw error;
      if (error.code === "ENOENT") throw new WhisperServiceError("Không khởi động được runtime Whisper bundled.", "whisper_runtime_unavailable", error.message);
      throw new WhisperServiceError(
        "Whisper không thể đọc file audio để tạo timestamp.",
        "whisper_transcription_error",
        error.message,
      );
    } finally {
      await fsPromises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      if (this.runtimeState === "transcribing") this.runtimeState = "ready";
    }
  }

  shutdown() {
    for (const child of this.activeProcesses) child.kill("SIGTERM");
    this.activeProcesses.clear();
    this.runtimePromise = null;
    this.runtimeState = "idle";
  }
}
