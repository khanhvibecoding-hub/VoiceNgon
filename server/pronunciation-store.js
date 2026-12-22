import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDataDir } from "./app-paths.js";

const dataDir = getDataDir();
const pronunciationsFile = path.join(dataDir, "pronunciations.json");
const pronunciationLibrariesFile = path.join(dataDir, "pronunciation-libraries.json");

function ensureJsonFile(filePath, fallback) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2) + "\n", "utf8");
  }
}

function readJson(filePath, fallback) {
  ensureJsonFile(filePath, fallback);
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Không đọc được ${path.basename(filePath)}: ${error.message}`);
  }
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export class PronunciationStoreError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizePronunciationLanguage(value) {
  return String(value || "").trim().toLowerCase().replace(/_/gu, "-");
}

function normalizeTerm(value) {
  return String(value || "").trim();
}

function validateEntry(payload) {
  const language = normalizePronunciationLanguage(payload.language);
  const term = String(payload.term || "").trim();
  const pronunciation = String(payload.pronunciation || "").trim();

  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/u.test(language)) {
    throw new PronunciationStoreError(400, "invalid_language", "Ngôn ngữ phải là mã ISO như vi, en hoặc vi-vn.");
  }
  if (!term || term.length > 80) {
    throw new PronunciationStoreError(400, "invalid_term", "Từ hoặc cụm từ phải dài từ 1 đến 80 ký tự.");
  }
  if (!pronunciation || pronunciation.length > 120) {
    throw new PronunciationStoreError(400, "invalid_pronunciation", "Cách đọc phải dài từ 1 đến 120 ký tự.");
  }

  return { language, term, pronunciation };
}

function readStoredPronunciations() {
  const entries = readJson(pronunciationsFile, []);
  if (!Array.isArray(entries)) {
    throw new PronunciationStoreError(500, "invalid_pronunciation_store", "Thư viện phiên âm không đúng định dạng.");
  }
  return entries;
}

function readStoredLibraries() {
  const libraries = readJson(pronunciationLibrariesFile, []);
  if (!Array.isArray(libraries)) {
    throw new PronunciationStoreError(500, "invalid_pronunciation_library_store", "Danh sách thư viện phát âm không đúng định dạng.");
  }
  return libraries;
}

function defaultLibraryName(language) {
  return `${language.toUpperCase()} Default`;
}

function ensurePronunciationStructure() {
  const entries = readStoredPronunciations();
  const libraries = readStoredLibraries();
  let entriesChanged = false;
  let librariesChanged = false;

  for (const entry of entries) {
    if (entry.libraryId && libraries.some((library) => library.id === entry.libraryId)) continue;
    const language = normalizePronunciationLanguage(entry.language);
    let library = libraries.find((candidate) => normalizePronunciationLanguage(candidate.language) === language);
    if (!library) {
      const now = new Date().toISOString();
      library = {
        id: `pronlib-${crypto.randomUUID()}`,
        language,
        name: defaultLibraryName(language),
        createdAt: now,
        updatedAt: now,
      };
      libraries.push(library);
      librariesChanged = true;
    }
    entry.libraryId = library.id;
    entriesChanged = true;
  }

  if (entriesChanged) writeJson(pronunciationsFile, entries);
  if (librariesChanged) writeJson(pronunciationLibrariesFile, libraries);
  return { entries, libraries };
}

function validateLibrary(payload) {
  const language = normalizePronunciationLanguage(payload.language);
  const name = String(payload.name || "").trim();
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/u.test(language)) {
    throw new PronunciationStoreError(400, "invalid_language", "Ngôn ngữ phải là mã ISO như vi, en hoặc vi-vn.");
  }
  if (!name || name.length > 80) {
    throw new PronunciationStoreError(400, "invalid_library_name", "Tên thư viện phải dài từ 1 đến 80 ký tự.");
  }
  return { language, name };
}

export function listPronunciationLibraries(filters = {}) {
  const language = normalizePronunciationLanguage(filters.language);
  const { entries, libraries } = ensurePronunciationStructure();
  return libraries
    .filter((library) => !language || normalizePronunciationLanguage(library.language) === language)
    .map((library) => ({
      ...library,
      ruleCount: entries.filter((entry) => entry.libraryId === library.id).length,
      enabledRuleCount: entries.filter((entry) => entry.libraryId === library.id && entry.enabled !== false).length,
    }))
    .sort((first, second) => String(first.name).localeCompare(String(second.name), "vi-VN"));
}

export function addPronunciationLibrary(payload = {}) {
  const values = validateLibrary(payload);
  const { libraries } = ensurePronunciationStructure();
  if (libraries.some((library) => normalizePronunciationLanguage(library.language) === values.language && String(library.name).toLocaleLowerCase("vi-VN") === values.name.toLocaleLowerCase("vi-VN"))) {
    throw new PronunciationStoreError(409, "pronunciation_library_exists", `Thư viện “${values.name}” đã tồn tại.`);
  }
  const now = new Date().toISOString();
  const library = { id: `pronlib-${crypto.randomUUID()}`, ...values, createdAt: now, updatedAt: now };
  libraries.push(library);
  writeJson(pronunciationLibrariesFile, libraries);
  return { ...library, ruleCount: 0, enabledRuleCount: 0 };
}

export function updatePronunciationLibrary(id, payload = {}) {
  const { entries, libraries } = ensurePronunciationStructure();
  const index = libraries.findIndex((library) => library.id === id);
  if (index === -1) throw new PronunciationStoreError(404, "pronunciation_library_not_found", "Không tìm thấy thư viện phát âm này.");
  const current = libraries[index];
  const values = validateLibrary({ language: payload.language ?? current.language, name: payload.name ?? current.name });
  if (libraries.some((library) => library.id !== id && normalizePronunciationLanguage(library.language) === values.language && String(library.name).toLocaleLowerCase("vi-VN") === values.name.toLocaleLowerCase("vi-VN"))) {
    throw new PronunciationStoreError(409, "pronunciation_library_exists", `Thư viện “${values.name}” đã tồn tại.`);
  }
  const library = { ...current, ...values, updatedAt: new Date().toISOString() };
  libraries[index] = library;
  if (values.language !== current.language) {
    entries.forEach((entry) => {
      if (entry.libraryId === id) entry.language = values.language;
    });
    writeJson(pronunciationsFile, entries);
  }
  writeJson(pronunciationLibrariesFile, libraries);
  return {
    ...library,
    ruleCount: entries.filter((entry) => entry.libraryId === id).length,
    enabledRuleCount: entries.filter((entry) => entry.libraryId === id && entry.enabled !== false).length,
  };
}

export function removePronunciationLibrary(id) {
  const { entries, libraries } = ensurePronunciationStructure();
  const index = libraries.findIndex((library) => library.id === id);
  if (index === -1) throw new PronunciationStoreError(404, "pronunciation_library_not_found", "Không tìm thấy thư viện phát âm này.");
  const [library] = libraries.splice(index, 1);
  const removedRules = entries.filter((entry) => entry.libraryId === id);
  writeJson(pronunciationLibrariesFile, libraries);
  writeJson(pronunciationsFile, entries.filter((entry) => entry.libraryId !== id));
  return { ...library, removedRuleIds: removedRules.map((entry) => entry.id) };
}

function defaultLibraryForLanguage(language, libraries) {
  const candidates = languageCandidates(language);
  return libraries.find((library) => candidates.includes(normalizePronunciationLanguage(library.language))) || null;
}

export function listPronunciations(filters = {}) {
  const language = normalizePronunciationLanguage(filters.language);
  const libraryId = String(filters.libraryId || "").trim();
  const { entries } = ensurePronunciationStructure();
  return entries
    .filter((entry) => !language || normalizePronunciationLanguage(entry.language) === language)
    .filter((entry) => !libraryId || entry.libraryId === libraryId)
    .sort((first, second) => {
      const languageOrder = String(first.language).localeCompare(String(second.language));
      if (languageOrder !== 0) return languageOrder;
      return String(first.term).localeCompare(String(second.term), "vi-VN");
    });
}

export function addPronunciation(payload = {}) {
  const values = validateEntry(payload);
  const { entries, libraries } = ensurePronunciationStructure();
  const requestedLibraryId = String(payload.libraryId || "").trim();
  let library = requestedLibraryId
    ? libraries.find((candidate) => candidate.id === requestedLibraryId)
    : defaultLibraryForLanguage(values.language, libraries);
  if (!library) {
    library = addPronunciationLibrary({ language: values.language, name: defaultLibraryName(values.language) });
    libraries.push(library);
  }
  if (normalizePronunciationLanguage(library.language) !== values.language) {
    throw new PronunciationStoreError(400, "pronunciation_library_language_mismatch", "Thư viện phát âm không thuộc ngôn ngữ đã chọn.");
  }
  const duplicate = entries.find((entry) => entry.libraryId === library.id && normalizeTerm(entry.term) === normalizeTerm(values.term));
  if (duplicate) {
    throw new PronunciationStoreError(409, "pronunciation_exists", `Từ “${values.term}” đã có trong thư viện ${values.language}.`);
  }

  const now = new Date().toISOString();
  const entry = {
    id: `pron-${crypto.randomUUID()}`,
    ...values,
    libraryId: library.id,
    enabled: payload.enabled !== false,
    createdAt: now,
    updatedAt: now,
  };
  entries.push(entry);
  writeJson(pronunciationsFile, entries);
  return entry;
}

export function addPronunciations(payload = {}) {
  const rules = Array.isArray(payload.rules) ? payload.rules : [];
  if (!rules.length) {
    throw new PronunciationStoreError(400, "pronunciation_rules_required", "Cần có ít nhất một quy tắc phiên âm.");
  }
  if (rules.length > 100) {
    throw new PronunciationStoreError(400, "too_many_pronunciation_rules", "Mỗi lần chỉ được thêm tối đa 100 quy tắc phiên âm.");
  }

  const language = normalizePronunciationLanguage(payload.language);
  const values = rules.map((rule) => validateEntry({
    language,
    term: rule?.term,
    pronunciation: rule?.pronunciation,
  }));
  const { entries, libraries } = ensurePronunciationStructure();
  const requestedLibraryId = String(payload.libraryId || "").trim();
  let library = requestedLibraryId
    ? libraries.find((candidate) => candidate.id === requestedLibraryId)
    : defaultLibraryForLanguage(language, libraries);
  let createdLibrary = false;

  if (!library) {
    const now = new Date().toISOString();
    library = {
      id: `pronlib-${crypto.randomUUID()}`,
      language,
      name: defaultLibraryName(language),
      createdAt: now,
      updatedAt: now,
    };
    libraries.push(library);
    createdLibrary = true;
  }
  if (normalizePronunciationLanguage(library.language) !== language) {
    throw new PronunciationStoreError(400, "pronunciation_library_language_mismatch", "Thư viện phát âm không thuộc ngôn ngữ đã chọn.");
  }

  const existingTerms = new Set(
    entries
      .filter((entry) => entry.libraryId === library.id)
      .map((entry) => normalizeTerm(entry.term)),
  );
  const batchTerms = new Set();
  for (const value of values) {
    const normalizedTerm = normalizeTerm(value.term);
    if (batchTerms.has(normalizedTerm)) {
      throw new PronunciationStoreError(409, "pronunciation_exists", `Từ “${value.term}” bị lặp trong danh sách quy tắc.`);
    }
    if (existingTerms.has(normalizedTerm)) {
      throw new PronunciationStoreError(409, "pronunciation_exists", `Từ “${value.term}” đã có trong thư viện ${value.language}.`);
    }
    batchTerms.add(normalizedTerm);
  }

  const now = new Date().toISOString();
  const addedEntries = values.map((value) => ({
    id: `pron-${crypto.randomUUID()}`,
    ...value,
    libraryId: library.id,
    enabled: payload.enabled !== false,
    createdAt: now,
    updatedAt: now,
  }));
  entries.push(...addedEntries);
  if (createdLibrary) writeJson(pronunciationLibrariesFile, libraries);
  writeJson(pronunciationsFile, entries);
  return { library, entries: addedEntries };
}

export function updatePronunciation(id, payload = {}) {
  const { entries, libraries } = ensurePronunciationStructure();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new PronunciationStoreError(404, "pronunciation_not_found", "Không tìm thấy quy tắc phiên âm này.");
  }

  const current = entries[index];
  const values = validateEntry({
    language: payload.language ?? current.language,
    term: payload.term ?? current.term,
    pronunciation: payload.pronunciation ?? current.pronunciation,
  });
  const libraryId = String((payload.libraryId ?? current.libraryId) || "").trim();
  const library = libraries.find((candidate) => candidate.id === libraryId);
  if (!library) throw new PronunciationStoreError(404, "pronunciation_library_not_found", "Không tìm thấy thư viện phát âm này.");
  if (normalizePronunciationLanguage(library.language) !== values.language) {
    throw new PronunciationStoreError(400, "pronunciation_library_language_mismatch", "Thư viện phát âm không thuộc ngôn ngữ đã chọn.");
  }
  const duplicate = entries.find((entry) => entry.id !== id && entry.libraryId === libraryId && normalizeTerm(entry.term) === normalizeTerm(values.term));
  if (duplicate) {
    throw new PronunciationStoreError(409, "pronunciation_exists", `Từ “${values.term}” đã có trong thư viện ${values.language}.`);
  }

  const entry = {
    ...current,
    ...values,
    libraryId,
    enabled: payload.enabled === undefined ? current.enabled !== false : Boolean(payload.enabled),
    updatedAt: new Date().toISOString(),
  };
  entries[index] = entry;
  writeJson(pronunciationsFile, entries);
  return entry;
}

export function removePronunciation(id) {
  const { entries } = ensurePronunciationStructure();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new PronunciationStoreError(404, "pronunciation_not_found", "Không tìm thấy quy tắc phiên âm này.");
  }
  const [removed] = entries.splice(index, 1);
  writeJson(pronunciationsFile, entries);
  return removed;
}

export function removePronunciationsMany(ids) {
  const idSet = new Set(
    (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  );
  if (!idSet.size) return [];

  const { entries } = ensurePronunciationStructure();
  const removed = entries.filter((entry) => idSet.has(entry.id));
  if (!removed.length) return [];

  writeJson(pronunciationsFile, entries.filter((entry) => !idSet.has(entry.id)));
  return removed;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function languageCandidates(language) {
  const normalized = normalizePronunciationLanguage(language);
  if (!normalized) return [];
  const base = normalized.split("-")[0];
  return normalized === base ? [base] : [normalized, base];
}

export function applyPronunciations(text, language, options = {}) {
  const source = String(text);
  const candidates = languageCandidates(language);
  if (!candidates.length) return { text: source, applied: [] };

  let entries;
  if (Array.isArray(options)) {
    entries = options;
  } else {
    const explicitLibrary = Object.prototype.hasOwnProperty.call(options, "libraryId");
    if (explicitLibrary && !options.libraryId) return { text: source, applied: [] };
    const structure = ensurePronunciationStructure();
    const library = options.libraryId
      ? structure.libraries.find((candidate) => candidate.id === options.libraryId)
      : defaultLibraryForLanguage(language, structure.libraries);
    if (!library) return { text: source, applied: [] };
    entries = structure.entries.filter((entry) => entry.libraryId === library.id);
  }

  const activeEntries = entries
    .filter((entry) => entry.enabled !== false && candidates.includes(normalizePronunciationLanguage(entry.language)))
    .sort((first, second) => String(second.term).length - String(first.term).length);
  if (!activeEntries.length) return { text: source, applied: [] };

  const lookup = new Map(activeEntries.map((entry) => [normalizeTerm(entry.term), entry]));
  const alternatives = activeEntries.map((entry) => escapeRegExp(String(entry.term).trim())).join("|");
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${alternatives})(?=$|[^\\p{L}\\p{N}])`, "gu");
  const counts = new Map();
  const output = source.replace(pattern, (_match, prefix, term) => {
    const entry = lookup.get(normalizeTerm(term));
    if (!entry) return `${prefix}${term}`;
    counts.set(entry.id, (counts.get(entry.id) || 0) + 1);
    return `${prefix}${entry.pronunciation}`;
  });

  return {
    text: output,
    applied: activeEntries
      .filter((entry) => counts.has(entry.id))
      .map((entry) => ({
        id: entry.id,
        term: entry.term,
        pronunciation: entry.pronunciation,
        count: counts.get(entry.id),
      })),
  };
}
