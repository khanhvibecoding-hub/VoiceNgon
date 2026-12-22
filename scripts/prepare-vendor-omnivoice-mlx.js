#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.env.VOICE_NGON_TARGET || `${process.platform}-${process.arch}`;
const expectedTarget = "darwin-arm64";
const modelId = "mlx-community/OmniVoice-bf16";
const mlxVersion = "0.33.0";
const mlxAudioVersion = "0.6.13";
const runtimeRoot = path.join(rootDir, "vendor", "omnivoice", target);
const modelRoot = path.join(rootDir, "vendor", "omnivoice", "models", "OmniVoice-bf16");
const pythonRoot = path.join(runtimeRoot, "python");
const sitePackages = path.join(pythonRoot, "lib", "python3.11", "site-packages");
const workerPath = path.join(runtimeRoot, "mlx_omnivoice_worker.py");
const promptPath = path.join(runtimeRoot, "voice_prompt.py");
const markerPath = path.join(runtimeRoot, ".build-info.json");

if (target !== expectedTarget || process.platform !== "darwin" || process.arch !== "arm64") {
  throw new Error(`OmniVoice MLX chỉ build cho ${expectedTarget}; hiện tại là ${process.platform}-${process.arch}, target=${target}.`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    env: { ...process.env, ...options.env },
    stdio: options.stdio || "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} thất bại với exit code ${result.status}.`);
  return result;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function resolvePython311() {
  const candidates = [
    process.env.VOICE_NGON_PYTHON311?.trim(),
    "/opt/homebrew/bin/python3.11",
    "/usr/local/bin/python3.11",
  ].filter(Boolean);

  const which = spawnSync("which", ["python3.11"], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) candidates.push(which.stdout.trim());

  for (const candidate of [...new Set(candidates)]) {
    if (!fs.existsSync(candidate)) continue;
    const result = spawnSync(candidate, ["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (result.status === 0 && result.stdout.trim() === "3.11") return candidate;
  }
  throw new Error("Không tìm thấy Python 3.11 arm64 để dựng runtime OmniVoice MLX.");
}

async function resolvePortablePythonBase() {
  const candidates = [process.env.VOICE_NGON_PYTHON_BASE?.trim()].filter(Boolean);
  const uvRoot = path.join(os.homedir(), ".local", "share", "uv", "python");
  if (fs.existsSync(uvRoot)) {
    const entries = await fsPromises.readdir(uvRoot);
    candidates.push(
      ...entries
        .filter((entry) => /^cpython-3\.11\.\d+-macos-aarch64-none$/u.test(entry))
        .sort()
        .reverse()
        .map((entry) => path.join(uvRoot, entry)),
    );
  }

  for (const candidate of [...new Set(candidates)]) {
    const base = path.resolve(candidate);
    if (
      fs.existsSync(path.join(base, "bin", "python3.11"))
      && fs.existsSync(path.join(base, "lib", "libpython3.11.dylib"))
      && fs.existsSync(path.join(base, "lib", "python3.11"))
    ) return base;
  }
  throw new Error(
    "Không tìm thấy Python 3.11 portable arm64 của uv. Đặt VOICE_NGON_PYTHON_BASE tới một runtime cpython-3.11.*-macos-aarch64-none rồi thử lại.",
  );
}

function modelCacheCandidates() {
  const configured = process.env.VOICE_NGON_OMNIVOICE_MODEL_DIR?.trim();
  const cacheRoot = path.join(os.homedir(), ".cache", "huggingface", "hub", "models--mlx-community--OmniVoice-bf16", "snapshots");
  return [configured, cacheRoot].filter(Boolean);
}

async function resolveModelSnapshot() {
  for (const candidate of modelCacheCandidates()) {
    const stat = await fsPromises.stat(candidate).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory() && path.basename(candidate) !== "snapshots") {
      if (fs.existsSync(path.join(candidate, "model.safetensors"))) return candidate;
    }
    if (!stat.isDirectory()) continue;
    const entries = (await fsPromises.readdir(candidate, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(candidate, entry.name))
      .sort();
    for (const snapshot of entries.reverse()) {
      if (fs.existsSync(path.join(snapshot, "model.safetensors"))) return snapshot;
    }
  }
  throw new Error(
    `Không tìm thấy model ${modelId}. Đặt VOICE_NGON_OMNIVOICE_MODEL_DIR tới thư mục snapshot đã tải về.`,
  );
}

async function copyDirectory(source, destination) {
  await fsPromises.rm(destination, { recursive: true, force: true });
  await fsPromises.mkdir(path.dirname(destination), { recursive: true });
  await fsPromises.cp(source, destination, { recursive: true, dereference: true, force: true });
}

async function writeWorkerFiles() {
  await fsPromises.mkdir(runtimeRoot, { recursive: true });
  await fsPromises.copyFile(path.join(rootDir, "python", "mlx_omnivoice_worker.py"), workerPath);
  await fsPromises.copyFile(path.join(rootDir, "python", "voice_prompt.py"), promptPath);
}

async function preparePython(python311, portableBase) {
  await copyDirectory(portableBase, pythonRoot);
  await fsPromises.rm(sitePackages, { recursive: true, force: true });
  await fsPromises.mkdir(sitePackages, { recursive: true });
  run(python311, [
    "-m",
    "pip",
    "install",
    "--disable-pip-version-check",
    "--no-input",
    "--no-compile",
    "--target",
    sitePackages,
    `mlx==${mlxVersion}`,
    `mlx-audio==${mlxAudioVersion}`,
  ]);
}

async function prunePythonCache() {
  async function visit(directory) {
    const entries = await fsPromises.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "__pycache__") {
          await fsPromises.rm(entryPath, { recursive: true, force: true });
          continue;
        }
        await visit(entryPath);
      } else if (entry.name.endsWith(".pyc") || entry.name.endsWith(".pyo")) {
        await fsPromises.rm(entryPath, { force: true });
      }
    }
  }
  await visit(sitePackages);
  await visit(runtimeRoot);
}

async function readMarker() {
  try {
    return JSON.parse(await fsPromises.readFile(markerPath, "utf8"));
  } catch {
    return null;
  }
}

async function build() {
  const workerHash = await sha256File(path.join(rootDir, "python", "mlx_omnivoice_worker.py"));
  const promptHash = await sha256File(path.join(rootDir, "python", "voice_prompt.py"));
  const previous = await readMarker();
  // Chỉ worker/prompt đổi: chép lại 2 file, không cần Python 3.11 hay cache Hugging Face.
  const runtimeIntact = previous
    && previous.formatVersion === 1
    && previous.target === target
    && previous.modelId === modelId
    && previous.mlxVersion === mlxVersion
    && previous.mlxAudioVersion === mlxAudioVersion
    && fs.existsSync(path.join(pythonRoot, "bin", "python3.11"))
    && fs.existsSync(path.join(sitePackages, "mlx"))
    && fs.existsSync(path.join(modelRoot, "model.safetensors"));
  if (runtimeIntact) {
    if (previous.workerHash !== workerHash || previous.promptHash !== promptHash) {
      await writeWorkerFiles();
      await fsPromises.writeFile(markerPath, `${JSON.stringify({ ...previous, workerHash, promptHash }, null, 2)}\n`, "utf8");
      console.log(`OmniVoice MLX worker đã cập nhật: ${path.relative(rootDir, runtimeRoot)}.`);
    } else {
      console.log(`OmniVoice MLX runtime đã sẵn sàng: ${path.relative(rootDir, runtimeRoot)}.`);
    }
    await prunePythonCache();
    return;
  }

  const python311 = await resolvePython311();
  const portableBase = await resolvePortablePythonBase();
  const modelSnapshot = await resolveModelSnapshot();
  const marker = {
    formatVersion: 1,
    target,
    modelId,
    modelSnapshot: path.basename(modelSnapshot),
    mlxVersion,
    mlxAudioVersion,
    workerHash,
    promptHash,
    pythonBase: path.basename(portableBase),
  };
  await fsPromises.rm(runtimeRoot, { recursive: true, force: true });
  await fsPromises.rm(modelRoot, { recursive: true, force: true });
  await fsPromises.mkdir(path.dirname(modelRoot), { recursive: true });
  console.log(`Dựng Python portable arm64 từ ${portableBase}...`);
  await preparePython(python311, portableBase);
  await writeWorkerFiles();
  console.log(`Copy model ${modelId} từ ${modelSnapshot}...`);
  await fsPromises.cp(modelSnapshot, modelRoot, { recursive: true, dereference: true, force: true });
  await prunePythonCache();
  await fsPromises.writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, "utf8");
  console.log(`OmniVoice MLX runtime đã chuẩn bị: ${path.relative(rootDir, runtimeRoot)}.`);
}

build().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
