import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, "data");
const voicesFile = path.join(dataDir, "voices.json");
const apply = process.argv.includes("--apply");
const transcode = process.argv.includes("--transcode");
const targetBitrate = "48k";
const targetSampleRate = "24000";
const assetFields = ["refAudioPath", "voiceClonePromptPath"];
const publicVoiceFields = new Set([
  "id", "name", "descriptor", "description", "language", "languageCode",
  "omnivoiceLanguageCode", "accent", "mode", "refText", "refAudioPath",
  "voiceClonePromptPath", "source", "sourceType", "provider", "publicVoiceId",
  "gender", "age", "useCase", "category", "favorite", "avatar", "instruct",
  "previewDurationSeconds",
]);

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  const stack = [directory];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(entryPath);
      else if (entry.isFile()) files.push(entryPath);
    }
  }
  return files;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const descriptor = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    do {
      bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead);
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `${command} exit ${code}`)));
  });
}

async function mapLimit(items, concurrency, worker) {
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      await worker(items[index], index);
    }
  }));
}

async function transcodeMp3Files(files) {
  const result = { checked: files.length, transcoded: 0, originalBytes: 0, optimizedBytes: 0, savedBytes: 0 };
  let completed = 0;
  await mapLimit(files, Math.min(6, Math.max(2, os.availableParallelism?.() || os.cpus().length)), async (filePath) => {
    const originalBytes = fs.statSync(filePath).size;
    result.originalBytes += originalBytes;
    const probe = JSON.parse(await run("ffprobe", [
      "-v", "error", "-show_entries", "format=duration:stream=bit_rate,sample_rate,channels", "-of", "json", filePath,
    ]));
    const stream = probe.streams?.[0] || {};
    const bitrate = Number(stream.bit_rate || 0);
    const needsTranscode = bitrate > 52_000 || Number(stream.sample_rate || 0) > Number(targetSampleRate) || Number(stream.channels || 0) > 1;
    let finalBytes = originalBytes;
    if (needsTranscode && apply) {
      const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.tmp.mp3`);
      try {
        await run("ffmpeg", [
          "-hide_banner", "-loglevel", "error", "-y", "-i", filePath, "-map_metadata", "-1", "-vn",
          "-ac", "1", "-ar", targetSampleRate, "-codec:a", "libmp3lame", "-b:a", targetBitrate, temporary,
        ]);
        const verification = JSON.parse(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", temporary]));
        if (!(Number(verification.format?.duration) > 0)) throw new Error(`File tối ưu không có duration: ${filePath}`);
        const candidateBytes = fs.statSync(temporary).size;
        if (candidateBytes < originalBytes) {
          fs.renameSync(temporary, filePath);
          finalBytes = candidateBytes;
          result.transcoded += 1;
        } else {
          fs.rmSync(temporary, { force: true });
        }
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    }
    result.optimizedBytes += finalBytes;
    result.savedBytes += originalBytes - finalBytes;
    completed += 1;
    if (completed % 500 === 0 || completed === files.length) process.stderr.write(`audio ${completed}/${files.length}\n`);
  });
  return result;
}

function compactVoice(voice) {
  if (voice.sourceType === "elevenlabs-public-library-native") {
    return Object.fromEntries(Object.entries(voice).filter(([key, value]) => publicVoiceFields.has(key) && value !== undefined));
  }
  const compact = { ...voice };
  delete compact.verifiedLanguages;
  if (compact.referenceAudioUrl === compact.previewUrl) delete compact.referenceAudioUrl;
  return compact;
}

function resolveStoredPath(value) {
  const normalized = String(value || "").replaceAll("\\", "/");
  const relative = normalized.startsWith("data/") ? normalized.slice(5) : normalized;
  const resolved = path.resolve(dataDir, relative);
  return resolved === dataDir || resolved.startsWith(`${dataDir}${path.sep}`) ? resolved : null;
}

function storedPath(filePath) {
  return path.posix.join("data", path.relative(dataDir, filePath).split(path.sep).join("/"));
}

function deduplicateReferencedAssets(voices) {
  const references = new Map();
  for (const voice of voices) {
    for (const field of assetFields) {
      const filePath = resolveStoredPath(voice[field]);
      if (filePath && fs.existsSync(filePath)) {
        if (!references.has(filePath)) references.set(filePath, []);
        references.get(filePath).push({ voice, field });
      }
    }
  }
  const bySize = new Map();
  for (const filePath of references.keys()) {
    const size = fs.statSync(filePath).size;
    if (!bySize.has(size)) bySize.set(size, []);
    bySize.get(size).push(filePath);
  }
  const duplicateGroups = [];
  for (const group of bySize.values()) {
    if (group.length < 2) continue;
    const byHash = new Map();
    for (const filePath of group) {
      const digest = sha256File(filePath);
      if (!byHash.has(digest)) byHash.set(digest, []);
      byHash.get(digest).push(filePath);
    }
    duplicateGroups.push(...[...byHash.values()].filter((items) => items.length > 1));
  }

  let savedBytes = 0;
  let deletedFiles = 0;
  for (const group of duplicateGroups) {
    const canonical = group.toSorted((left, right) => left.length - right.length || left.localeCompare(right))[0];
    for (const duplicate of group) {
      if (duplicate === canonical) continue;
      for (const reference of references.get(duplicate) || []) reference.voice[reference.field] = storedPath(canonical);
      savedBytes += fs.statSync(duplicate).size;
      deletedFiles += 1;
      if (apply) fs.rmSync(duplicate, { force: true });
    }
  }
  return { duplicateGroups: duplicateGroups.length, deletedFiles, savedBytes };
}

function backupAndWrite(voices) {
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, "-");
  const backupDir = path.join(path.dirname(rootDir), "VoiceNgon-backups", stamp);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(voicesFile, path.join(backupDir, "voices.json"));
  const temporary = `${voicesFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(voices) + "\n", "utf8");
  JSON.parse(fs.readFileSync(temporary, "utf8"));
  fs.renameSync(temporary, voicesFile);
  return backupDir;
}

async function main() {
  const originalBytes = fs.statSync(voicesFile).size;
  let voices = JSON.parse(fs.readFileSync(voicesFile, "utf8"));
  const audioFiles = walk(path.join(dataDir, "voice-assets")).filter((filePath) => path.extname(filePath).toLowerCase() === ".mp3");
  const audio = transcode ? await transcodeMp3Files(audioFiles) : null;
  const deduplication = deduplicateReferencedAssets(voices);
  voices = voices.map(compactVoice);
  const optimizedBytes = Buffer.byteLength(JSON.stringify(voices) + "\n");
  let backupDir = null;
  if (apply) {
    backupDir = backupAndWrite(voices);
  }
  const missing = voices.flatMap((voice) => assetFields.map((field) => resolveStoredPath(voice[field])).filter((filePath) => filePath && !fs.existsSync(filePath)));
  if (missing.length) throw new Error(`Thiếu ${missing.length} asset sau tối ưu.`);
  console.log(JSON.stringify({ apply, transcode, voiceCount: voices.length, voicesJson: { originalBytes, optimizedBytes, savedBytes: originalBytes - optimizedBytes }, audio, deduplication, backupDir }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
