const DIGIT_WORDS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const SCALE_WORDS = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];
const MAX_NUMBER_DIGITS = 18;

const LETTER = "\\p{L}";
const NOT_AFTER_WORD = `(?![${LETTER}\\d])`;
const NOT_BEFORE_WORD = `(?<![${LETTER}\\d])`;

const UNITS = [
  ["km/h", "ki lô mét trên giờ"],
  ["m/s", "mét trên giây"],
  ["km²", "ki lô mét vuông"],
  ["km2", "ki lô mét vuông"],
  ["m²", "mét vuông"],
  ["m2", "mét vuông"],
  ["m³", "mét khối"],
  ["m3", "mét khối"],
  ["km", "ki lô mét"],
  ["cm", "xen ti mét"],
  ["mm", "mi li mét"],
  ["kg", "ki lô gam"],
  ["mg", "mi li gam"],
  ["ml", "mi li lít"],
  ["kW", "ki lô oát"],
  ["kwh", "ki lô oát giờ"],
  ["GB", "gi ga bai"],
  ["MB", "mê ga bai"],
  ["KB", "ki lô bai"],
  ["TB", "tê ra bai"],
  ["GHz", "gi ga héc"],
  ["MHz", "mê ga héc"],
  ["Hz", "héc"],
  ["°C", "độ xê"],
  ["°F", "độ ép"],
  ["m", "mét"],
  ["g", "gam"],
  ["W", "oát"],
].sort((left, right) => right[0].length - left[0].length);

const ABBREVIATIONS = [
  [/TP\.?\s?HCM/gu, "thành phố Hồ Chí Minh"],
  [/TPHCM/gu, "thành phố Hồ Chí Minh"],
  [/GS\.?\s?TS\.?/gu, "giáo sư tiến sĩ"],
  [/PGS\.?\s?TS\.?/gu, "phó giáo sư tiến sĩ"],
  [/v\.v\./gu, "vân vân"],
  [new RegExp(`${NOT_BEFORE_WORD}TP\\.(?=\\s)`, "gu"), "thành phố"],
  [new RegExp(`${NOT_BEFORE_WORD}UBND${NOT_AFTER_WORD}`, "gu"), "Ủy ban nhân dân"],
  [new RegExp(`${NOT_BEFORE_WORD}HĐND${NOT_AFTER_WORD}`, "gu"), "Hội đồng nhân dân"],
  [new RegExp(`${NOT_BEFORE_WORD}THPT${NOT_AFTER_WORD}`, "gu"), "trung học phổ thông"],
  [new RegExp(`${NOT_BEFORE_WORD}THCS${NOT_AFTER_WORD}`, "gu"), "trung học cơ sở"],
  [new RegExp(`${NOT_BEFORE_WORD}TNHH${NOT_AFTER_WORD}`, "gu"), "trách nhiệm hữu hạn"],
  [new RegExp(`${NOT_BEFORE_WORD}CSGT${NOT_AFTER_WORD}`, "gu"), "cảnh sát giao thông"],
  [new RegExp(`${NOT_BEFORE_WORD}BHXH${NOT_AFTER_WORD}`, "gu"), "bảo hiểm xã hội"],
  [new RegExp(`${NOT_BEFORE_WORD}BHYT${NOT_AFTER_WORD}`, "gu"), "bảo hiểm y tế"],
  [new RegExp(`${NOT_BEFORE_WORD}CCCD${NOT_AFTER_WORD}`, "gu"), "căn cước công dân"],
  [new RegExp(`${NOT_BEFORE_WORD}CMND${NOT_AFTER_WORD}`, "gu"), "chứng minh nhân dân"],
  [new RegExp(`${NOT_BEFORE_WORD}GDP${NOT_AFTER_WORD}`, "gu"), "gi đi pi"],
  [new RegExp(`${NOT_BEFORE_WORD}CEO${NOT_AFTER_WORD}`, "gu"), "xi i ô"],
  [new RegExp(`${NOT_BEFORE_WORD}VN${NOT_AFTER_WORD}`, "gu"), "Việt Nam"],
];

function readGroup(value, full) {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor(value / 10) % 10;
  const units = value % 10;
  const words = [];
  if (hundreds > 0 || full) words.push(`${DIGIT_WORDS[hundreds]} trăm`);
  if (tens > 1) words.push(`${DIGIT_WORDS[tens]} mươi`);
  else if (tens === 1) words.push("mười");
  else if (units > 0 && (hundreds > 0 || full)) words.push("lẻ");
  if (units > 0) {
    if (units === 1 && tens > 1) words.push("mốt");
    else if (units === 5 && tens >= 1) words.push("lăm");
    else if (units === 4 && tens > 1) words.push("tư");
    else words.push(DIGIT_WORDS[units]);
  }
  return words.join(" ");
}

export function readDigits(digits) {
  return Array.from(digits, (digit) => DIGIT_WORDS[Number(digit)]).join(" ");
}

export function readNumber(digits) {
  const clean = String(digits).replace(/^0+(?=\d)/u, "");
  if (!clean || /^0+$/u.test(clean)) return DIGIT_WORDS[0];
  if (clean.length > MAX_NUMBER_DIGITS) return readDigits(clean);

  const groups = [];
  for (let end = clean.length; end > 0; end -= 3) groups.unshift(Number(clean.slice(Math.max(0, end - 3), end)));
  const words = [];
  groups.forEach((group, index) => {
    if (group === 0) return;
    const scale = SCALE_WORDS[groups.length - 1 - index];
    const text = readGroup(group, index > 0);
    words.push(scale ? `${text} ${scale}` : text);
  });
  return words.join(" ");
}

function readNumberToken(token) {
  const text = String(token);
  const thousands = /^\d{1,3}(?:\.\d{3})+$/u;
  if (thousands.test(text)) return readNumber(text.replace(/\./gu, ""));
  const decimal = text.match(/^(\d+)[.,](\d+)$/u);
  if (decimal) return `${readNumberToken(decimal[1])} phẩy ${readDigits(decimal[2])}`;
  if (/^0\d+$/u.test(text) || text.length >= 10) return readDigits(text);
  return readNumber(text);
}

const NUMBER = "\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?";

function readNumberWithUnit(number, spoken) {
  return `${readNumberToken(number)} ${spoken}`;
}

function stripMarkup(text) {
  return text
    .normalize("NFC")
    .replace(/[​-‍﻿]/gu, "")
    .replace(/https?:\/\/(?:www\.)?([^\s/]+)[^\s]*/gu, (_match, host) => host.replace(/\./gu, " chấm "))
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, (email) => email.replace(/@/gu, " a còng ").replace(/\./gu, " chấm "))
    .replace(/[*_`~]{1,3}([^*_`~\n]+)[*_`~]{1,3}/gu, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gmu, "")
    .replace(/^\s*>\s?/gmu, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/️/gu, "");
}

// Thêm "ngày" trước ngày tháng, trừ khi văn bản đã có sẵn chữ đó ngay phía trước.
function dayPrefix(whole, offset) {
  return /(?:^|[^\p{L}])ngày\s+$/iu.test(whole.slice(0, offset)) ? "" : "ngày ";
}

function convertDatesAndTimes(text) {
  return text
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})${NOT_AFTER_WORD}`, "gu"),
      (_m, day, month, year, offset, whole) => `${dayPrefix(whole, offset)}${readNumber(day)} tháng ${readNumber(month)} năm ${readNumber(year)}`)
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2})/(\\d{1,2})${NOT_AFTER_WORD}`, "gu"), (match, day, month, offset, whole) => (
      Number(day) >= 1 && Number(day) <= 31 && Number(month) >= 1 && Number(month) <= 12
        ? `${dayPrefix(whole, offset)}${readNumber(day)} tháng ${readNumber(month)}`
        : match))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2})/(\\d{4})${NOT_AFTER_WORD}`, "gu"), (match, month, year, offset, whole) => (
      Number(month) >= 1 && Number(month) <= 12
        ? `${/(?:^|[^\p{L}])tháng\s+$/iu.test(whole.slice(0, offset)) ? "" : "tháng "}${readNumber(month)} năm ${readNumber(year)}`
        : match))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2})h(\\d{2})${NOT_AFTER_WORD}`, "gu"),
      (_m, hour, minute) => `${readNumber(hour)} giờ ${Number(minute) === 0 ? "" : `${readNumber(minute)} phút`}`.trim())
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2})h${NOT_AFTER_WORD}`, "gu"), (_m, hour) => `${readNumber(hour)} giờ`)
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d{1,2}):(\\d{2})${NOT_AFTER_WORD}`, "gu"),
      (_m, hour, minute) => `${readNumber(hour)} giờ ${Number(minute) === 0 ? "" : `${readNumber(minute)} phút`}`.trim());
}

function convertMoneyAndUnits(text) {
  let result = text
    .replace(new RegExp(`${NOT_BEFORE_WORD}(${NUMBER})\\s?(?:đ|₫|đồng|VNĐ|VND)${NOT_AFTER_WORD}`, "gu"),
      (_m, number) => readNumberWithUnit(number, "đồng"))
    .replace(new RegExp(`\\$\\s?(${NUMBER})`, "gu"), (_m, number) => readNumberWithUnit(number, "đô la"))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(${NUMBER})\\s?(?:USD|\\$)`, "gu"), (_m, number) => readNumberWithUnit(number, "đô la"))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(\\d+)\\s?k${NOT_AFTER_WORD}`, "gu"), (_m, number) => readNumberWithUnit(number, "nghìn"))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(${NUMBER})\\s?%`, "gu"), (_m, number) => readNumberWithUnit(number, "phần trăm"))
    .replace(new RegExp(`${NOT_BEFORE_WORD}(?<!\\d-)(\\d{1,4})\\s?-\\s?(\\d{1,4})(?!-\\d)${NOT_AFTER_WORD}`, "gu"), "$1 đến $2");
  for (const [unit, spoken] of UNITS) {
    const escaped = unit.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
    result = result.replace(
      new RegExp(`${NOT_BEFORE_WORD}(${NUMBER})${unit.length === 1 ? "" : "\\s?"}${escaped}${unit.endsWith("C") || unit.endsWith("F") ? "" : NOT_AFTER_WORD}`, "gu"),
      (_m, number) => readNumberWithUnit(number, spoken),
    );
  }
  return result;
}

/**
 * Prepares Vietnamese text for speech synthesis: reads numbers, dates, times, money and
 * units aloud, expands common abbreviations and removes markup the model cannot pronounce.
 */
export function normalizeVietnameseText(input) {
  let text = stripMarkup(String(input ?? ""));
  text = convertDatesAndTimes(text);
  text = convertMoneyAndUnits(text);
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  text = text
    .replace(/&/gu, " và ")
    .replace(new RegExp(`(?<!\\d)${NOT_BEFORE_WORD}(${NUMBER})${NOT_AFTER_WORD}`, "gu"), (_m, number) => readNumberToken(number))
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/ +([,.;:!?])/gu, "$1");
  return text.trim();
}

export function looksVietnamese(text, languageCode) {
  const code = String(languageCode ?? "").trim().toLowerCase().replace("_", "-");
  if (code && code !== "auto") return code === "vi" || code.startsWith("vi-");
  return /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/iu.test(text);
}
