export const SUBTITLE_FORMATS = [
  { value: "srt", label: "SRT · CapCut" },
  { value: "vtt", label: "WebVTT · Web player" },
  { value: "txt", label: "TXT · Kịch bản" },
  { value: "json", label: "JSON · Timestamp" },
];

export const DEFAULT_SUBTITLE_SETTINGS = Object.freeze({
  format: "srt",
  wordsPerCue: 12,
  maxCharactersPerCue: 84,
  minDurationMs: 800,
  maxDurationMs: 7000,
  pauseThresholdMs: 700,
  maxLines: 2,
  maxCharactersPerLine: 42,
});

const FORMAT_VALUES = new Set(SUBTITLE_FORMATS.map((format) => format.value));

function boundedInteger(value, minimum, maximum, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, Math.round(number))) : fallback;
}

function boundedMilliseconds(value, minimum, maximum, fallback) {
  return boundedInteger(value, minimum, maximum, fallback);
}

export function normalizeSubtitleSettings(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    format: FORMAT_VALUES.has(source.format) ? source.format : DEFAULT_SUBTITLE_SETTINGS.format,
    wordsPerCue: boundedInteger(source.wordsPerCue, 4, 30, DEFAULT_SUBTITLE_SETTINGS.wordsPerCue),
    maxCharactersPerCue: boundedInteger(source.maxCharactersPerCue, 24, 180, DEFAULT_SUBTITLE_SETTINGS.maxCharactersPerCue),
    minDurationMs: boundedMilliseconds(source.minDurationMs, 200, 3000, DEFAULT_SUBTITLE_SETTINGS.minDurationMs),
    maxDurationMs: boundedMilliseconds(source.maxDurationMs, 2000, 15000, DEFAULT_SUBTITLE_SETTINGS.maxDurationMs),
    pauseThresholdMs: boundedMilliseconds(source.pauseThresholdMs, 300, 3000, DEFAULT_SUBTITLE_SETTINGS.pauseThresholdMs),
    maxLines: boundedInteger(source.maxLines, 1, 2, DEFAULT_SUBTITLE_SETTINGS.maxLines),
    maxCharactersPerLine: boundedInteger(source.maxCharactersPerLine, 20, 90, DEFAULT_SUBTITLE_SETTINGS.maxCharactersPerLine),
  };
}

function finiteNumber(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function sourceTokens(text) {
  const source = String(text || "");
  return [...source.matchAll(/\S+/gu)].map((match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function canonicalToken(value) {
  return [...String(value || "").normalize("NFKC").toLocaleLowerCase()]
    .filter((character) => /[\p{L}\p{N}]/u.test(character))
    .join("");
}

function tokenSimilarity(first, second) {
  const left = canonicalToken(first);
  const right = canonicalToken(second);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length >= 4 && (left.includes(right) || right.includes(left))) return 0.86;
  const rows = left.length + 1;
  const columns = right.length + 1;
  let previous = Array.from({ length: columns }, (_value, index) => index);
  for (let row = 1; row < rows; row += 1) {
    const current = [row];
    for (let column = 1; column < columns; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[columns - 1] / Math.max(left.length, right.length);
}

function rawAsrTiming(word) {
  const startMs = finiteNumber(word?.startMs) ?? (finiteNumber(word?.start) ?? 0) * 1000;
  const endMs = finiteNumber(word?.endMs) ?? (finiteNumber(word?.end) ?? ((startMs / 1000) + 0.12)) * 1000;
  const start = Math.max(0, Math.round(startMs));
  return { startMs: start, endMs: Math.max(start + 40, Math.round(endMs)) };
}

export function alignSubtitleTimings(text, asrWords, durationMs = 0) {
  const tokens = sourceTokens(text);
  const words = (Array.isArray(asrWords) ? asrWords : [])
    .map((word) => ({ text: word?.text ?? word?.word ?? "", ...rawAsrTiming(word) }))
    .filter((word) => cleanCueText(word.text));
  if (!tokens.length) return [];

  const matched = Array.from({ length: tokens.length }, () => null);
  let cursor = 0;
  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
    let bestIndex = -1;
    let bestScore = 0;
    for (let wordIndex = cursor; wordIndex < Math.min(words.length, cursor + 10); wordIndex += 1) {
      const score = tokenSimilarity(tokens[tokenIndex].text, words[wordIndex].text) - (wordIndex - cursor) * 0.012;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = wordIndex;
      }
    }
    const minimumScore = canonicalToken(tokens[tokenIndex].text).length <= 3 ? 0.78 : 0.54;
    if (bestIndex < 0 || bestScore < minimumScore) continue;
    matched[tokenIndex] = words[bestIndex];
    cursor = bestIndex + 1;
  }

  const known = matched
    .map((timing, index) => (timing ? { timing, index } : null))
    .filter(Boolean);
  const fallbackDuration = Math.max(1000, finiteNumber(durationMs, 0), tokens.length * 180);
  if (!known.length) {
    const step = fallbackDuration / tokens.length;
    return tokens.map((token, index) => ({
      text: token.text,
      sourceStart: token.start,
      sourceEnd: token.end,
      startMs: Math.round(index * step),
      endMs: Math.round((index + 1) * step),
    }));
  }

  const totalDuration = Math.max(fallbackDuration, known.at(-1).timing.endMs);
  for (let index = 0; index < tokens.length; index += 1) {
    if (matched[index]) continue;
    const previous = known.filter((entry) => entry.index < index).at(-1);
    const next = known.find((entry) => entry.index > index);
    if (!previous && next) {
      const step = Math.max(80, next.timing.startMs / (next.index + 1));
      const startMs = Math.max(0, next.timing.startMs - step * (next.index - index + 1));
      matched[index] = { startMs: Math.round(startMs), endMs: Math.round(startMs + step) };
    } else if (previous && !next) {
      const step = Math.max(100, (totalDuration - previous.timing.endMs) / Math.max(1, tokens.length - previous.index));
      const startMs = previous.timing.endMs + step * (index - previous.index - 1);
      matched[index] = { startMs: Math.round(startMs), endMs: Math.round(startMs + step) };
    } else if (previous && next) {
      const slots = Math.max(1, next.index - previous.index);
      const step = Math.max(40, (next.timing.startMs - previous.timing.endMs) / slots);
      const startMs = previous.timing.endMs + step * (index - previous.index - 1);
      matched[index] = { startMs: Math.round(startMs), endMs: Math.round(startMs + step) };
    }
  }

  return tokens.map((token, index) => {
    const timing = matched[index] || { startMs: 0, endMs: 120 };
    const startMs = Math.max(0, Math.round(timing.startMs));
    return {
      text: token.text,
      sourceStart: token.start,
      sourceEnd: token.end,
      startMs,
      endMs: Math.max(startMs + 40, Math.round(timing.endMs)),
    };
  });
}

function cleanCueText(value) {
  return String(value || "").replace(/\s+/gu, " ").trim();
}

function tokenCharacterLength(tokens) {
  return tokens.reduce((total, token) => total + token.text.length, 0) + Math.max(0, tokens.length - 1);
}

function sentenceEnds(token) {
  return /[.!?…。！？…]["'”’»）)\]]*$/u.test(token);
}

function timingForToken(timing) {
  const startMs = finiteNumber(timing?.startMs);
  const endMs = finiteNumber(timing?.endMs);
  if (startMs === null && endMs === null) return null;
  const start = Math.max(0, startMs ?? endMs ?? 0);
  const end = Math.max(start + 40, endMs ?? start + 120);
  return { startMs: start, endMs: end };
}

function fillMissingTimings(timings, fallbackDurationMs = 1000) {
  const output = timings.map((timing) => timingForToken(timing));
  const known = output
    .map((timing, index) => (timing ? { timing, index } : null))
    .filter(Boolean);

  if (!known.length) {
    const step = Math.max(120, fallbackDurationMs / Math.max(1, output.length));
    return output.map((_timing, index) => ({
      startMs: Math.round(index * step),
      endMs: Math.round((index + 1) * step),
    }));
  }

  for (let index = 0; index < output.length; index += 1) {
    if (output[index]) continue;
    const nextKnown = known.find((entry) => entry.index > index);
    let previousKnown = null;
    for (let knownIndex = known.length - 1; knownIndex >= 0; knownIndex -= 1) {
      if (known[knownIndex].index < index) {
        previousKnown = known[knownIndex];
        break;
      }
    }

    if (!previousKnown) {
      const next = nextKnown?.timing || { startMs: fallbackDurationMs };
      const count = (nextKnown?.index ?? output.length) - index;
      const step = Math.max(80, next.startMs / Math.max(1, count + 1));
      output[index] = {
        startMs: Math.max(0, Math.round(next.startMs - step * (count - 1))),
        endMs: Math.max(40, Math.round(next.startMs - step * (count - 2))),
      };
      continue;
    }

    const previous = previousKnown.timing;
    if (!nextKnown) {
      const step = Math.max(100, Math.round((fallbackDurationMs - previous.endMs) / Math.max(1, output.length - previousKnown.index)));
      output[index] = {
        startMs: Math.round(previous.endMs + step * (index - previousKnown.index - 1)),
        endMs: Math.round(previous.endMs + step * (index - previousKnown.index)),
      };
      continue;
    }

    const next = nextKnown.timing;
    const slotCount = nextKnown.index - previousKnown.index;
    const slot = index - previousKnown.index;
    const gap = Math.max(0, next.startMs - previous.endMs);
    const step = gap / slotCount;
    const startMs = previous.endMs + step * (slot - 1);
    output[index] = {
      startMs: Math.max(previous.endMs, Math.round(startMs)),
      endMs: Math.max(previous.endMs + 40, Math.round(previous.endMs + step * slot)),
    };
  }

  return output;
}

export function buildSubtitleCues(text, wordTimings, inputSettings = {}) {
  const settings = normalizeSubtitleSettings(inputSettings);
  const source = String(text || "");
  const tokens = sourceTokens(source);
  if (!tokens.length) return [];

  const timings = fillMissingTimings(
    tokens.map((token, index) => {
      const direct = Array.isArray(wordTimings) ? wordTimings[index] : null;
      if (direct) return direct;
      return Array.isArray(wordTimings)
        ? wordTimings.find((candidate) => Number(candidate?.sourceStart) === token.start && Number(candidate?.sourceEnd) === token.end)
        : null;
    }),
    Math.max(1000, tokens.length * 180),
  );

  const cues = [];
  let bucket = [];
  const flush = () => {
    if (!bucket.length) return;
    const first = bucket[0];
    const last = bucket[bucket.length - 1];
    const firstTiming = timings[first.index];
    const lastTiming = timings[last.index];
    const cueText = cleanCueText(source.slice(first.start, last.end));
    if (!cueText) {
      bucket = [];
      return;
    }
    cues.push({
      startMs: Math.max(0, Math.round(firstTiming.startMs)),
      endMs: Math.max(Math.round(firstTiming.startMs) + 40, Math.round(lastTiming.endMs)),
      text: cueText,
    });
    bucket = [];
  };

  tokens.forEach((token, index) => {
    const timing = timings[index];
    const previous = bucket[bucket.length - 1];
    const previousTiming = previous ? timings[previous.index] : null;
    const prospectiveTokens = [...bucket, { ...token, index }];
    const gap = previousTiming ? timing.startMs - previousTiming.endMs : 0;
    const shouldBreakBefore = bucket.length > 0 && (
      bucket.length >= settings.wordsPerCue
      || tokenCharacterLength(prospectiveTokens) > settings.maxCharactersPerCue
      || gap >= settings.pauseThresholdMs
    );

    if (shouldBreakBefore) flush();
    bucket.push({ ...token, index });

    const currentDuration = timing.endMs - timings[bucket[0].index].startMs;
    if (sentenceEnds(token.text) || currentDuration >= settings.maxDurationMs || bucket.length >= settings.wordsPerCue) {
      flush();
    }
  });
  flush();

  return cues.map((cue, index) => {
    const nextStart = cues[index + 1]?.startMs;
    let endMs = Math.max(cue.startMs + settings.minDurationMs, cue.endMs);
    if (Number.isFinite(nextStart) && nextStart > cue.startMs) {
      endMs = Math.min(endMs, Math.max(cue.startMs + 40, nextStart - 20));
    }
    return {
      index: index + 1,
      startMs: cue.startMs,
      endMs: Math.max(cue.startMs + 40, Math.round(endMs)),
      text: cue.text,
    };
  });
}

export function normalizeSubtitleCues(cues) {
  return (Array.isArray(cues) ? cues : [])
    .map((cue) => {
      const startMs = Math.max(0, Math.round(finiteNumber(cue?.startMs, 0)));
      const endMs = Math.max(startMs + 40, Math.round(finiteNumber(cue?.endMs, startMs + 40)));
      return { startMs, endMs, text: cleanCueText(cue?.text) };
    })
    .filter((cue) => cue.text)
    .sort((first, second) => first.startMs - second.startMs)
    .map((cue, index) => ({ ...cue, index: index + 1 }));
}

function pad(value, length = 2) {
  return String(value).padStart(length, "0");
}

function formatTimestamp(milliseconds, separator) {
  const totalMs = Math.max(0, Math.round(finiteNumber(milliseconds, 0)));
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(millis, 3)}`;
}

function wrapCueText(text, settings) {
  const words = cleanCueText(text).split(" ").filter(Boolean);
  if (!words.length) return "";
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && candidate.length > settings.maxCharactersPerLine && lines.length < settings.maxLines - 1) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, settings.maxLines - 1).concat(lines.length > settings.maxLines ? [lines.slice(settings.maxLines - 1).join(" ")] : lines.slice(settings.maxLines - 1)).join("\n");
}

export function formatSrt(cues, inputSettings = {}) {
  const settings = normalizeSubtitleSettings(inputSettings);
  return normalizeSubtitleCues(cues).map((cue, index) => [
    String(index + 1),
    `${formatTimestamp(cue.startMs, ",")} --> ${formatTimestamp(cue.endMs, ",")}`,
    wrapCueText(cue.text, settings),
  ].join("\n")).join("\n\n");
}

export function formatVtt(cues, inputSettings = {}) {
  const settings = normalizeSubtitleSettings(inputSettings);
  const body = normalizeSubtitleCues(cues).map((cue) => [
    `${formatTimestamp(cue.startMs, ".")} --> ${formatTimestamp(cue.endMs, ".")}`,
    wrapCueText(cue.text, settings),
  ].join("\n")).join("\n\n");
  return `WEBVTT\n\n${body}`;
}

export function formatTxt(cues) {
  return normalizeSubtitleCues(cues).map((cue) => cue.text).join("\n\n");
}

export function formatJson(cues, inputSettings = {}) {
  return JSON.stringify({
    version: 1,
    format: "voicengon-subtitles",
    cues: normalizeSubtitleCues(cues),
    settings: normalizeSubtitleSettings(inputSettings),
  }, null, 2);
}

export function formatSubtitle(cues, inputSettings = {}, format = inputSettings?.format) {
  const settings = normalizeSubtitleSettings({ ...inputSettings, format });
  if (settings.format === "vtt") return formatVtt(cues, settings);
  if (settings.format === "txt") return formatTxt(cues, settings);
  if (settings.format === "json") return formatJson(cues, settings);
  return formatSrt(cues, settings);
}
