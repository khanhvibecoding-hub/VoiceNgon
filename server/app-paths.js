import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sourceRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let initializedDataDir = null;

function configuredPath(name) {
  const value = String(process.env[name] || "").trim();
  return value ? path.resolve(value) : null;
}

function isInside(filePath, directory) {
  const resolvedFile = path.resolve(filePath);
  const resolvedDirectory = path.resolve(directory);
  return resolvedFile === resolvedDirectory || resolvedFile.startsWith(`${resolvedDirectory}${path.sep}`);
}

function dataRelativePath(value) {
  const normalized = String(value || "").trim().replace(/\\/gu, "/");
  if (normalized === "data") return "";
  if (normalized.startsWith("data/")) return normalized.slice("data/".length);
  return normalized;
}

function initializeDataDir(dataDir) {
  if (initializedDataDir === dataDir) return;
  fs.mkdirSync(dataDir, { recursive: true });

  const seedDir = configuredPath("VOICE_NGON_DATA_SEED_DIR");
  if (seedDir && seedDir !== dataDir && fs.existsSync(seedDir)) {
    // Copy only missing files. Packaged resources stay read-only; large voice
    // assets can continue to be served from the seed directory in place.
    for (const entry of fs.readdirSync(seedDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name === "gemini-settings.json") continue;
      const sourcePath = path.join(seedDir, entry.name);
      const targetPath = path.join(dataDir, entry.name);
      if (!fs.existsSync(targetPath)) fs.copyFileSync(sourcePath, targetPath);
    }
  }

  initializedDataDir = dataDir;
}

export function getRootDir() {
  return configuredPath("VOICE_NGON_APP_ROOT") || sourceRootDir;
}

export function getDataDir() {
  const dataDir = configuredPath("VOICE_NGON_DATA_DIR") || path.join(getRootDir(), "data");
  initializeDataDir(dataDir);
  return dataDir;
}

export function getDataSeedDir() {
  return configuredPath("VOICE_NGON_DATA_SEED_DIR");
}

export function getResourceOverlayDir() {
  return configuredPath("VOICE_NGON_RESOURCE_OVERLAY_DIR") || path.join(getDataDir(), ".resource-overlay");
}

export function getRuntimeDir() {
  return configuredPath("VOICE_NGON_RUNTIME_DIR") || path.join(getRootDir(), "vendor");
}

export function resolveDataPath(value) {
  const rawValue = String(value || "").trim();
  if (!rawValue) return null;
  if (path.isAbsolute(rawValue)) return path.resolve(rawValue);

  const relativePath = dataRelativePath(rawValue);
  const overlayDir = getResourceOverlayDir();
  const overlayPath = path.resolve(overlayDir, "seed-data", relativePath);
  if (fs.existsSync(overlayPath)) return overlayPath;
  const dataPath = path.resolve(getDataDir(), relativePath);
  if (fs.existsSync(dataPath)) return dataPath;

  const seedDir = getDataSeedDir();
  if (seedDir) {
    const seedPath = path.resolve(seedDir, relativePath);
    if (fs.existsSync(seedPath)) return seedPath;
  }
  return dataPath;
}

export function isInDataDir(filePath) {
  return Boolean(filePath) && isInside(filePath, getDataDir());
}

export function toStoredDataPath(filePath) {
  const resolvedPath = path.resolve(filePath);
  const dataDir = getDataDir();
  if (isInside(resolvedPath, dataDir)) {
    return path.posix.join("data", path.relative(dataDir, resolvedPath).split(path.sep).join("/"));
  }

  const seedDir = getDataSeedDir();
  if (seedDir && isInside(resolvedPath, seedDir)) {
    return path.posix.join("data", path.relative(seedDir, resolvedPath).split(path.sep).join("/"));
  }
  return path.relative(getRootDir(), resolvedPath).split(path.sep).join("/");
}
