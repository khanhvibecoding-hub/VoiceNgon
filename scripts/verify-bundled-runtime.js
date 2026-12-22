#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { whisperModelFolderName, whisperModelName } from "../shared/whisper-model.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const currentTarget = `${process.platform}-${process.arch}`;
const target = process.argv.slice(2).find((argument) => !argument.startsWith("--")) || process.env.VOICE_NGON_TARGET || currentTarget;
if (target !== "darwin-arm64") throw new Error(`VoiceNgon Mac chỉ hỗ trợ darwin-arm64: ${target}`);
const whisperBinary = "whisper-transcribe";
const whisperDir = path.join(rootDir, "vendor", "whisper");
const whisperModelDir = path.join(whisperDir, "models", whisperModelFolderName(whisperModelName()));
const omniVoiceDir = path.join(rootDir, "vendor", "omnivoice", target);
const omniVoiceModelDir = path.join(rootDir, "vendor", "omnivoice", "models", "OmniVoice-bf16");

function requiredFiles() {
  return [
    path.join(whisperDir, target, whisperBinary),
    path.join(whisperDir, target, "_internal"),
    path.join(whisperModelDir, "model.bin"),
    path.join(whisperModelDir, "config.json"),
    path.join(omniVoiceDir, "python", "bin", "python3.11"),
    path.join(omniVoiceDir, "mlx_omnivoice_worker.py"),
    path.join(omniVoiceDir, "voice_prompt.py"),
    path.join(omniVoiceModelDir, "model.safetensors"),
    path.join(omniVoiceModelDir, "audio_tokenizer", "model.safetensors"),
    path.join(omniVoiceModelDir, "tokenizer.json"),
  ];
}

function assertFiles() {
  const missing = requiredFiles().filter((filePath) => !fs.existsSync(filePath));
  if (missing.length) throw new Error(`Bundled runtime còn thiếu:\n- ${missing.join("\n- ")}`);
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}

async function assertResourceManifest() {
  const manifestPath = path.join(rootDir, "assets", "resource-manifest.json");
  if (!fs.existsSync(manifestPath)) throw new Error(`Thiếu resource manifest: ${manifestPath}`);
  const manifest = JSON.parse(await fsPromises.readFile(manifestPath, "utf8"));
  if (manifest.formatVersion !== 2) throw new Error("Resource manifest không đúng formatVersion=2.");
  if (manifest.target !== target) throw new Error(`Manifest target ${manifest.target} không khớp target hiện tại ${target}.`);
  for (const record of manifest.files || []) {
    const sourcePath = path.join(rootDir, record.sourcePath);
    const digest = await hashFile(sourcePath);
    if (digest.size !== record.size || digest.sha256 !== record.sha256) {
      throw new Error(`Checksum resource không khớp: ${record.sourcePath}`);
    }
  }
  return manifest.files?.length || 0;
}

function assertNoExternalSymlinks(directory) {
  if (!fs.existsSync(directory)) return;
  const visit = (currentDir) => {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      if (!entry.isSymbolicLink()) continue;
      const resolvedTarget = path.resolve(path.dirname(fullPath), fs.readlinkSync(fullPath));
      if (resolvedTarget !== directory && !resolvedTarget.startsWith(`${directory}${path.sep}`)) {
        throw new Error(`Runtime chứa symlink ra ngoài gói: ${fullPath}`);
      }
    }
  };
  visit(directory);
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    env: { ...process.env, ...env },
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
}

async function main() {
  assertFiles();
  assertNoExternalSymlinks(path.join(whisperDir, target));
  const manifestFileCount = await assertResourceManifest();

  const full = process.argv.includes("--full") || process.env.VOICE_NGON_RUNTIME_SMOKE === "true";
  if (full && target !== currentTarget) {
    throw new Error(`Không thể chạy full smoke test cho ${target} trên ${currentTarget}.`);
  }
  if (full) {
    run(path.join(whisperDir, target, whisperBinary), ["--self-test"]);
    run(path.join(omniVoiceDir, "python", "bin", "python3.11"), [
      path.join(omniVoiceDir, "mlx_omnivoice_worker.py"),
      "--self-test",
    ], {
      OMNIVOICE_MLX_MODEL: omniVoiceModelDir,
      PYTHONNOUSERSITE: "1",
      PYTHONDONTWRITEBYTECODE: "1",
    });
  }
  console.log(`Bundled runtime và resource manifest hợp lệ cho ${target}${full ? " (full smoke test)" : ""}; ${manifestFileCount} files đã được kiểm tra checksum.`);
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
