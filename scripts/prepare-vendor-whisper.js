#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { whisperModelFolderName, whisperModelName, whisperModelRepo } from "../shared/whisper-model.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const currentTarget = `${process.platform}-${process.arch}`;
const target = process.argv[2] || process.env.VOICE_NGON_WHISPER_PLATFORM || currentTarget;
const vendorDir = path.join(rootDir, "vendor", "whisper");
const buildDir = path.join(rootDir, "build", "whisper", target);
const specPath = path.join(rootDir, "python", "whisper_transcribe.spec");
const modelSize = whisperModelName();
const modelFolder = whisperModelFolderName(modelSize);

const targets = {
  "darwin-arm64": { binary: "whisper-transcribe" },
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || rootDir,
    env: { ...process.env, ...(options.env || {}) },
    stdio: options.stdio || "inherit",
    shell: false,
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
  return result;
}

function output(command, args) {
  const result = spawnSync(command, args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return result.status === 0 ? String(result.stdout || "").trim() : "";
}

function findBuildPython() {
  const candidates = [
    process.env.PYTHON && { command: process.env.PYTHON, args: [], label: process.env.PYTHON },
    { command: "python3.12", args: [], label: "python3.12" },
    { command: "python3.11", args: [], label: "python3.11" },
    { command: "python3.10", args: [], label: "python3.10" },
    { command: "python3", args: [], label: "python3" },
    { command: "python", args: [], label: "python" },
  ].filter(Boolean);
  for (const candidate of candidates) {
    const version = output(candidate.command, [...candidate.args, "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"]);
    const [major, minor] = version.split(".").map(Number);
    if (major === 3 && minor >= 10 && minor <= 12) return candidate;
  }
  throw new Error("Cần Python 3.10–3.12 để build Whisper runtime. Đặt PYTHON=/absolute/path/to/python rồi chạy lại.");
}

function runtimePaths() {
  const venvDir = path.join(buildDir, "venv");
  const binDir = "bin";
  const pythonName = "python";
  const pyinstallerName = "pyinstaller";
  return {
    venvDir,
    python: path.join(venvDir, binDir, pythonName),
    pyinstaller: path.join(venvDir, binDir, pyinstallerName),
  };
}

function ensureBuildEnvironment(buildPython) {
  const { venvDir, python } = runtimePaths();
  if (!fs.existsSync(python)) {
    fs.mkdirSync(buildDir, { recursive: true });
    run(buildPython.command, [...buildPython.args, "-m", "venv", venvDir]);
  }
  run(python, ["-m", "pip", "install", "--upgrade", "pip", "wheel", "setuptools"]);
  run(python, ["-m", "pip", "install", "faster-whisper==1.2.1", "pyinstaller==6.15.0"]);
}

function buildRuntime() {
  const { pyinstaller } = runtimePaths();
  const distDir = path.join(buildDir, "dist");
  const workDir = path.join(buildDir, "pyinstaller");
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.rmSync(workDir, { recursive: true, force: true });
  // The spec owns the onedir EXE/COLLECT layout. PyInstaller rejects
  // makespec-only flags such as --onedir and --specpath when a .spec is given.
  run(pyinstaller, [
    "--clean",
    "--noconfirm",
    "--distpath", distDir,
    "--workpath", workDir,
    specPath,
  ]);
  const runtimeDir = path.join(distDir, "whisper-transcribe");
  if (!fs.existsSync(path.join(runtimeDir, "_internal"))) {
    throw new Error(`Whisper onedir build thiếu thư mục _internal: ${runtimeDir}`);
  }
  return path.join(runtimeDir, targets[target].binary);
}

function assertPortableLinks(root) {
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      if (!entry.isSymbolicLink()) continue;
      const resolvedTarget = path.resolve(path.dirname(fullPath), fs.readlinkSync(fullPath));
      if (resolvedTarget !== root && !resolvedTarget.startsWith(`${root}${path.sep}`)) {
        throw new Error(`Whisper runtime chứa symlink ra ngoài gói: ${fullPath}`);
      }
    }
  };
  visit(root);
}

function copyRuntime(binaryPath) {
  const outputDir = path.join(vendorDir, target);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(outputDir), { recursive: true });
  fs.cpSync(path.dirname(binaryPath), outputDir, { recursive: true, verbatimSymlinks: true });
  if (!fs.existsSync(path.join(outputDir, "_internal"))) {
    throw new Error(`Whisper runtime không có _internal sau khi copy: ${outputDir}`);
  }
  assertPortableLinks(outputDir);
  try { fs.chmodSync(path.join(outputDir, targets[target].binary), 0o755); } catch {}
  return path.join(outputDir, targets[target].binary);
}

function downloadModel(binaryPath) {
  const modelDir = path.join(vendorDir, "models");
  fs.mkdirSync(modelDir, { recursive: true });
  // Truyền repo id thay vì alias để không phụ thuộc bảng alias trong binary đã build.
  run(binaryPath, [
    "--download-model",
    "--model-size", whisperModelRepo(modelSize),
    "--model-dir", modelDir,
    "--device", "cpu",
    "--compute-type", "int8",
  ]);
  const modelPath = path.join(modelDir, modelFolder);
  // Chỉ giữ checkpoint đang dùng; mọi thư mục trong models/ đều bị đóng vào DMG.
  for (const entry of fs.readdirSync(modelDir)) {
    if (entry !== modelFolder) {
      fs.rmSync(path.join(modelDir, entry), { recursive: true, force: true });
    }
  }
  if (!fs.existsSync(path.join(modelPath, "model.bin")) || !fs.existsSync(path.join(modelPath, "config.json"))) {
    throw new Error(`Không tạo được model Whisper portable tại ${modelPath}`);
  }
}

function runtimeReady() {
  return fs.existsSync(path.join(vendorDir, target, targets[target].binary))
    && fs.existsSync(path.join(vendorDir, target, "_internal"));
}

function modelReady() {
  const modelPath = path.join(vendorDir, "models", modelFolder);
  // Checkpoint mới dùng vocabulary.json, bản cũ dùng vocabulary.txt.
  return ["model.bin", "config.json", "tokenizer.json"].every((file) => fs.existsSync(path.join(modelPath, file)))
    && ["vocabulary.json", "vocabulary.txt"].some((file) => fs.existsSync(path.join(modelPath, file)));
}

function pruneOtherTargets() {
  if (!fs.existsSync(vendorDir)) return;
  for (const entry of fs.readdirSync(vendorDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== target && entry.name !== "models") {
      fs.rmSync(path.join(vendorDir, entry.name), { recursive: true, force: true });
    }
  }
}

function main() {
  if (!targets[target]) throw new Error(`Chưa hỗ trợ Whisper target: ${target}`);
  if (target !== currentTarget) {
    throw new Error(`Không thể build ${target} trên ${currentTarget}; hãy chạy script trên đúng máy phát hành.`);
  }
  if (runtimeReady()) {
    const binaryPath = path.join(vendorDir, target, targets[target].binary);
    run(binaryPath, ["--self-test"]);
    if (!modelReady()) {
      console.log(`Đang tải model Whisper ${modelSize}...`);
      downloadModel(binaryPath);
    }
    console.log(`Whisper runtime đã sẵn sàng: ${path.join(vendorDir, target)}`);
    return;
  }
  const buildPython = findBuildPython();
  console.log(`Đang đóng gói faster-whisper ${modelSize} cho ${target} bằng ${buildPython.label}...`);
  ensureBuildEnvironment(buildPython);
  const binaryPath = copyRuntime(buildRuntime());
  run(binaryPath, ["--self-test"]);
  downloadModel(binaryPath);
  pruneOtherTargets();
  console.log(`Whisper đã nằm trong source tại ${path.relative(rootDir, vendorDir)}.`);
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
}
