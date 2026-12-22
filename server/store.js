import fs from "node:fs";
import path from "node:path";
import { getDataDir } from "./app-paths.js";
import { normalizeVoiceProfile } from "../shared/voice-language.js";

const dataDir = getDataDir();
const voicesFile = path.join(dataDir, "voices.json");
const historyFile = path.join(dataDir, "history.json");
const jsonCache = new Map();

function ensureJsonFile(filePath, fallback) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2) + "\n", "utf8");
  }
}

function readJson(filePath, fallback) {
  ensureJsonFile(filePath, fallback);
  try {
    const stats = fs.statSync(filePath);
    const cached = jsonCache.get(filePath);
    if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) return cached.value;
    const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
    jsonCache.set(filePath, { size: stats.size, mtimeMs: stats.mtimeMs, value });
    return value;
  } catch (error) {
    throw new Error(`Không đọc được ${path.basename(filePath)}: ${error.message}`);
  }
}

function writeJson(filePath, value) {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(value) + "\n", "utf8");
  fs.renameSync(temporaryPath, filePath);
  const stats = fs.statSync(filePath);
  jsonCache.set(filePath, { size: stats.size, mtimeMs: stats.mtimeMs, value });
}

ensureJsonFile(voicesFile, []);
ensureJsonFile(historyFile, []);

export function listVoices(filters = {}) {
  const query = String(filters.query || "").trim().toLocaleLowerCase("vi-VN");
  const language = String(filters.language || "").trim().toLocaleLowerCase("vi-VN");
  const voices = readJson(voicesFile, []);

  return voices.filter((voice) => {
    const searchable = [
      voice.name,
      voice.descriptor,
      voice.description,
      voice.language,
      voice.accent,
      voice.gender,
      voice.age,
      voice.category,
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("vi-VN");

    const matchesQuery = !query || searchable.includes(query);
    const matchesLanguage = !language || [
      voice.languageCode,
      voice.language,
      voice.sourceLanguage,
      voice.targetLanguage,
    ]
      .filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase("vi-VN") === language);
    return matchesQuery && matchesLanguage;
  });
}

export function findVoice(id) {
  return readJson(voicesFile, []).find((voice) => voice.id === id) || null;
}

export function addVoice(voice) {
  voice = normalizeVoiceProfile(voice);
  const voices = readJson(voicesFile, []);
  voices.push(voice);
  writeJson(voicesFile, voices);
  return voice;
}

export function updateVoice(id, values) {
  const voices = readJson(voicesFile, []);
  const index = voices.findIndex((voice) => voice.id === id);
  if (index === -1) return null;

  const updated = normalizeVoiceProfile({ ...voices[index], ...values, id: voices[index].id });
  voices[index] = updated;
  writeJson(voicesFile, voices);
  return updated;
}

export function removeVoice(id) {
  const voices = readJson(voicesFile, []);
  const index = voices.findIndex((voice) => voice.id === id);
  if (index === -1) return null;

  const [removed] = voices.splice(index, 1);
  writeJson(voicesFile, voices);
  return removed;
}

export function removeVoicesMany(ids) {
  const idSet = new Set(
    (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  );
  if (!idSet.size) return [];

  const voices = readJson(voicesFile, []);
  const removed = voices.filter((voice) => idSet.has(voice.id));
  if (!removed.length) return [];

  writeJson(voicesFile, voices.filter((voice) => !idSet.has(voice.id)));
  return removed;
}

export function listHistory() {
  return readJson(historyFile, []).filter((record) => !["music", "song", "sound-effect"].includes(record.mediaType)).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export function findHistory(id) {
  return readJson(historyFile, []).find((record) => record.id === id) || null;
}

export function addHistory(record) {
  const history = readJson(historyFile, []);
  history.unshift(record);
  writeJson(historyFile, history.slice(0, 100));
  return record;
}

export function replaceHistory(id, record) {
  const history = readJson(historyFile, []);
  const index = history.findIndex((item) => item.id === id);
  if (index === -1) return null;
  history[index] = record;
  writeJson(historyFile, history.slice(0, 100));
  return record;
}

export function removeHistory(id) {
  const history = readJson(historyFile, []);
  const index = history.findIndex((record) => record.id === id);
  if (index === -1) return null;

  const [removed] = history.splice(index, 1);
  writeJson(historyFile, history);
  return removed;
}

export function removeHistoryMany(ids) {
  const idSet = new Set(
    (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  );
  if (!idSet.size) return [];

  const history = readJson(historyFile, []);
  const removed = history.filter((record) => idSet.has(record.id));
  if (!removed.length) return [];

  writeJson(historyFile, history.filter((record) => !idSet.has(record.id)));
  return removed;
}
