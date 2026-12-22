const SENTENCE_ENDINGS = new Set([".", "!", "?", "…", "。", "！", "？"]);
const CLAUSE_ENDINGS = new Set([",", ";", ":", "，", "；", "：", "、"]);
const CLOSING_MARKS = new Set(["\"", "'", "\u201c", "\u201d", "\u2018", "\u2019", ")", "]", "}", "》", "」", "』", "】"]);
const ABBREVIATIONS = new Set([
  "mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "rev.", "st.", "ave.",
  "blvd.", "rd.", "mt.", "ft.", "no.", "jan.", "feb.", "mar.", "apr.", "aug.",
  "sep.", "sept.", "oct.", "nov.", "dec.", "i.e.", "e.g.", "vs.", "etc.",
]);

function isWhitespace(value) {
  return /\s/u.test(value || "");
}

function isParagraphBoundary(characters, end) {
  if (characters[end] === "\r" && characters[end + 1] === "\n") {
    return characters[end + 2] === "\r" && characters[end + 3] === "\n";
  }
  return characters[end] === "\n" && characters[end + 1] === "\n";
}

function isAbbreviation(characters, punctuationIndex) {
  const prefix = characters.slice(0, punctuationIndex + 1).join("");
  const match = prefix.match(/(?:^|\s)([^\s]+)$/u);
  return Boolean(match && ABBREVIATIONS.has(match[1].toLocaleLowerCase("en-US")));
}

function sentenceBoundaryEnd(characters, punctuationIndex) {
  const punctuation = characters[punctuationIndex];
  if (!SENTENCE_ENDINGS.has(punctuation)) return null;
  if (punctuation === "." && isAbbreviation(characters, punctuationIndex)) return null;
  if (punctuation === "." && /\d/u.test(characters[punctuationIndex - 1] || "") && /\d/u.test(characters[punctuationIndex + 1] || "")) {
    return null;
  }

  let end = punctuationIndex + 1;
  while (end < characters.length && SENTENCE_ENDINGS.has(characters[end])) end += 1;
  while (end < characters.length && CLOSING_MARKS.has(characters[end])) end += 1;
  if (end < characters.length && !isWhitespace(characters[end])) return null;
  return end;
}

function paragraphBoundaryEnd(characters, index) {
  if (!isParagraphBoundary(characters, index)) return null;
  let end = index;
  while (end < characters.length && isWhitespace(characters[end])) end += 1;
  return end;
}

function findBoundary(characters, start, hardEnd) {
  let sentence = null;
  let clause = null;
  let whitespace = null;
  let paragraph = null;

  for (let index = start + 1; index <= hardEnd; index += 1) {
    const paragraphEnd = paragraphBoundaryEnd(characters, index - 1);
    if (paragraphEnd !== null && paragraphEnd <= hardEnd) {
      paragraph = { end: paragraphEnd, type: "paragraph" };
      continue;
    }

    const sentenceEnd = sentenceBoundaryEnd(characters, index - 1);
    if (sentenceEnd !== null && sentenceEnd <= hardEnd) {
      sentence = { end: sentenceEnd, type: "sentence" };
      continue;
    }

    if (CLAUSE_ENDINGS.has(characters[index - 1])) {
      clause = { end: index, type: "clause" };
      continue;
    }
    if (isWhitespace(characters[index - 1])) whitespace = { end: index, type: "word" };
  }

  return paragraph || sentence || clause || whitespace || { end: hardEnd, type: "hard" };
}

export function splitSpeechText(input, maxCharacters) {
  const source = String(input || "").trim();
  if (!source) return [];

  const characters = Array.from(source);
  const limit = Math.max(1, Math.floor(Number(maxCharacters) || 0));
  if (characters.length <= limit) return [{ text: source, breakType: "none" }];

  const chunks = [];
  let start = 0;
  while (start < characters.length) {
    while (start < characters.length && isWhitespace(characters[start])) start += 1;
    if (start >= characters.length) break;

    const hardEnd = Math.min(characters.length, start + limit);
    const boundary = hardEnd >= characters.length
      ? { end: characters.length, type: "none" }
      : findBoundary(characters, start, hardEnd);
    const text = characters.slice(start, boundary.end).join("").trim();
    if (text) chunks.push({ text, breakType: boundary.type });

    const nextStart = boundary.end > start ? boundary.end : hardEnd;
    start = nextStart;
  }
  return chunks;
}

export function pauseForSpeechBoundary(breakType, {
  chunkPauseMs,
  paragraphPauseMs,
  clausePauseMs,
} = {}) {
  if (breakType === "paragraph") return Math.max(0, Number(paragraphPauseMs) || 0);
  if (breakType === "clause" || breakType === "word" || breakType === "hard") return Math.max(0, Number(clausePauseMs) || 0);
  return Math.max(0, Number(chunkPauseMs) || 0);
}
