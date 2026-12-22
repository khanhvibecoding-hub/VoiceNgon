import crypto from "node:crypto";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import path from "node:path";

import { workerEnvironment } from "./acceleration-policy.js";
import { detectHardwareProfile } from "./hardware.js";
import { getResourceManager, resolveManagedResourcePath } from "./resource-manager.js";

const TARGET = `${process.platform}-${process.arch}`;
const DEFAULT_MLX_MODEL = "mlx-community/OmniVoice-bf16";

function runtimeWorkingDirectory(rootDir) {
  return rootDir.endsWith(".asar") ? `${rootDir}.unpacked` : rootDir;
}

export function resolvePython(rootDir) {
  const configured = process.env.OMNIVOICE_PYTHON?.trim();
  if (configured) return configured;

  const virtualenvPython = path.join(rootDir, ".venv", "bin", "python");
  return fs.existsSync(virtualenvPython) ? virtualenvPython : "python3";
}

export function resolveOmniVoiceRuntime(rootDir) {
  const packaged = process.env.VOICE_NGON_PACKAGED === "true";
  if (packaged) {
    const bundledRoot = resolveManagedResourcePath(rootDir, "omnivoice", TARGET);
    const bundledPython = bundledRoot && path.join(bundledRoot, "python", "bin", "python3.11");
    const bundledWorker = bundledRoot && path.join(bundledRoot, "mlx_omnivoice_worker.py");
    const bundledModel = resolveManagedResourcePath(rootDir, "omnivoice-model", "OmniVoice-bf16");
    const required = [
      bundledPython,
      bundledWorker,
      bundledModel,
      bundledModel && path.join(bundledModel, "model.safetensors"),
      bundledModel && path.join(bundledModel, "audio_tokenizer", "model.safetensors"),
    ].filter(Boolean);
    const missing = required.filter((filePath) => !fs.existsSync(filePath));
    return {
      command: bundledPython || "python3",
      args: [bundledWorker || path.join(rootDir, "python", "mlx_omnivoice_worker.py")],
      bundled: true,
      available: process.platform === "darwin" && process.arch === "arm64" && missing.length === 0,
      modelPath: bundledModel || DEFAULT_MLX_MODEL,
      backend: "mlx",
      missing,
    };
  }

  return {
    command: resolvePython(rootDir),
    args: [path.join(rootDir, "python", "mlx_omnivoice_worker.py")],
    bundled: false,
    available: process.platform === "darwin" && process.arch === "arm64",
    modelPath: process.env.OMNIVOICE_MLX_MODEL?.trim() || DEFAULT_MLX_MODEL,
    backend: "mlx",
    missing: process.platform === "darwin" && process.arch === "arm64" ? [] : ["Apple Silicon"],
  };
}

export class OmniVoiceServiceError extends Error {
  constructor(message, code = "omnivoice_error", details = undefined) {
    super(message);
    this.name = "OmniVoiceServiceError";
    this.code = code;
    this.details = details;
  }
}

export class OmniVoiceService {
  constructor(rootDir) {
    this.rootDir = rootDir;
    this.runtimeWorkingDirectory = runtimeWorkingDirectory(rootDir);
    this.worker = null;
    this.runtime = resolveOmniVoiceRuntime(rootDir);
    this.startupError = null;
    this.workerReady = false;
    this.workerState = "idle";
    this.lastError = null;
    this.lastLog = "";
    this.pending = new Map();
    this.resourceManager = getResourceManager(rootDir);
    this.startPromise = null;
    this.stopping = false;
    this.restartTimer = null;
    this.restartAttempts = 0;
    this.lastRestartAt = null;
  }

  status() {
    this.runtime = resolveOmniVoiceRuntime(this.rootDir);
    const hardware = detectHardwareProfile();
    const runtimeMissing = this.runtime.missing?.length
      ? ` Thiếu: ${this.runtime.missing.map((filePath) => path.basename(filePath)).join(", ")}.`
      : "";
    return {
      provider: "omnivoice",
      backend: "mlx",
      model: this.runtime.modelPath,
      target: TARGET,
      bundled: this.runtime.bundled,
      runtime: this.runtime.command,
      modelPath: this.runtime.modelPath,
      state: this.workerState,
      ready: this.workerReady,
      python: this.runtime.command,
      device: "metal",
      dtype: "bfloat16",
      hardware,
      resourceIntegrity: this.resourceManager.status(),
      restartAttempts: this.restartAttempts,
      lastRestartAt: this.lastRestartAt,
      error: this.lastError,
      message: this.workerReady
        ? "OmniVoice MLX is ready."
        : !this.runtime.available
          ? `OmniVoice MLX chỉ hỗ trợ Apple Silicon.${runtimeMissing}`
          : "MLX model is not loaded. Install the MLX dependencies and create the first recording to start the worker.",
    };
  }

  async start() {
    if (this.worker) return this.worker;
    if (this.startPromise) return this.startPromise;

    this.stopping = false;
    this.startPromise = (async () => {
      this.runtime = resolveOmniVoiceRuntime(this.rootDir);
      this.startupError = null;
      if (!this.runtime.available) {
        const details = this.runtime.missing.join("\n");
        this.workerState = "error";
        this.workerReady = false;
        this.lastError = "OmniVoice MLX chỉ hỗ trợ macOS Apple Silicon.";
        this.startupError = new OmniVoiceServiceError(this.lastError, "mlx_runtime_unavailable", details);
        return null;
      }

      const hardware = detectHardwareProfile();
      const env = {
        ...process.env,
        ...workerEnvironment(hardware.acceleration),
        OMNIVOICE_MLX_MODEL: this.runtime.modelPath,
        PYTHONUNBUFFERED: "1",
        PYTHONNOUSERSITE: "1",
        PYTHONDONTWRITEBYTECODE: "1",
      };

      this.workerState = "starting";
      this.lastError = null;
      const worker = spawn(this.runtime.command, this.runtime.args, {
        cwd: this.runtimeWorkingDirectory,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      this.worker = worker;
      this.workerState = "idle";
      const lineReader = createInterface({ input: worker.stdout });
      lineReader.on("line", (line) => {
        if (this.worker === worker) this.handleWorkerLine(line);
      });

      worker.stderr.on("data", (chunk) => {
        this.lastLog = chunk.toString().trim().slice(-1000);
      });

      worker.on("error", (error) => {
        if (this.worker !== worker) return;
        this.workerState = "error";
        this.workerReady = false;
        this.lastError = `${error.code || "worker_error"}: ${error.message}`;
        this.rejectPending(
          new OmniVoiceServiceError(
            "Không khởi động được OmniVoice worker. Kiểm tra runtime đã đóng gói đầy đủ.",
            error.code === "ENOENT" ? "python_not_found" : "worker_error",
            this.lastError,
          ),
        );
        this.scheduleRestart();
      });

      worker.on("exit", (code, signal) => {
        if (this.worker !== worker) return;
        const unexpected = !this.stopping;
        this.worker = null;
        this.workerReady = false;
        if (this.workerState !== "error") this.workerState = code === 0 ? "idle" : "error";
        if (code !== 0 && !this.lastError) this.lastError = `OmniVoice worker stopped (${signal || `exit ${code}`}).`;
        this.rejectPending(
          new OmniVoiceServiceError(
            "OmniVoice worker đã dừng trong khi xử lý. Xem log để biết chi tiết.",
            "worker_stopped",
            this.lastError,
          ),
        );
        if (unexpected) this.scheduleRestart();
      });
      return worker;
    })().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  scheduleRestart() {
    if (this.stopping || this.restartTimer || this.restartAttempts >= 4) return;
    this.restartAttempts += 1;
    this.lastRestartAt = new Date().toISOString();
    const delayMs = Math.min(10_000, 500 * (2 ** (this.restartAttempts - 1)));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start().catch((error) => {
        this.lastError = error.message;
        this.scheduleRestart();
      });
    }, delayMs);
    this.restartTimer.unref?.();
  }

  handleWorkerLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.lastLog = `Worker trả về dữ liệu không hợp lệ: ${line.slice(0, 200)}`;
      return;
    }

  if (message.type === "ready") {
      this.workerReady = true;
      this.workerState = "ready";
      this.restartAttempts = 0;
      return;
    }

    if (message.type === "event") {
      if (message.event === "loading") this.workerState = "loading";
      return;
    }

    if (message.type !== "response" || !message.id) return;
    const request = this.pending.get(message.id);
    if (!request) return;
    this.pending.delete(message.id);
    clearTimeout(request.timeout);

    if (message.ok) {
      request.resolve(message.result);
      return;
    }

    this.workerState = "error";
    this.workerReady = false;
    this.lastError = message.error?.message || "OmniVoice synthesis failed.";
    request.reject(
      new OmniVoiceServiceError(
        this.lastError,
        message.error?.code || "omnivoice_error",
        message.error?.details,
      ),
    );
  }

  rejectPending(error) {
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    this.pending.clear();
  }

  async request(payload) {
    await this.start();
    if (this.startupError) return Promise.reject(this.startupError);
    if (!this.worker) {
      return Promise.reject(new OmniVoiceServiceError(
        "Không khởi động được OmniVoice worker.",
        "worker_not_started",
      ));
    }

    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timeout = setTimeout(
        () => {
          this.pending.delete(id);
          reject(
            new OmniVoiceServiceError(
              "OmniVoice xử lý quá lâu. Kiểm tra model/device hoặc giảm số bước suy luận.",
              "synthesis_timeout",
            ),
          );
        },
        20 * 60 * 1000,
      );

      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.worker.stdin.write(JSON.stringify({ id, ...payload }) + "\n");
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(
          new OmniVoiceServiceError(
            "Không gửi được yêu cầu tới OmniVoice worker.",
            "worker_write_error",
            error.message,
          ),
        );
      }
    });
  }

  synthesize(payload) {
    return this.request({ type: "synthesize", ...payload });
  }

  preload(voiceRequest = {}) {
    return this.request({ type: "warmup", ...voiceRequest });
  }

  shutdown() {
    this.stopping = true;
    this.startupError = null;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (!this.worker) return;
    this.rejectPending(
      new OmniVoiceServiceError("OmniVoice worker đã được đóng.", "worker_shutdown"),
    );
    this.worker.kill();
    this.worker = null;
    this.workerReady = false;
    this.workerState = "idle";
  }
}
