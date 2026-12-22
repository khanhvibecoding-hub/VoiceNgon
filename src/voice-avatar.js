const AVATAR_STYLE_CACHE = new Map();

const PALETTE_FAMILIES = [
  { primaryHue: 194, secondaryHue: 14, saturation: 52 },
  { primaryHue: 210, secondaryHue: 42, saturation: 58 },
  { primaryHue: 160, secondaryHue: 338, saturation: 49 },
  { primaryHue: 244, secondaryHue: 24, saturation: 62 },
  { primaryHue: 282, secondaryHue: 46, saturation: 48 },
  { primaryHue: 326, secondaryHue: 178, saturation: 54 },
  { primaryHue: 112, secondaryHue: 248, saturation: 46 },
  { primaryHue: 52, secondaryHue: 214, saturation: 49 },
  { primaryHue: 198, secondaryHue: 302, saturation: 54 },
  { primaryHue: 18, secondaryHue: 202, saturation: 59 },
  { primaryHue: 266, secondaryHue: 150, saturation: 51 },
  { primaryHue: 342, secondaryHue: 76, saturation: 50 },
];

function hashString(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function voiceAvatarToken(voice) {
  const profileSeed = [
    voice?.name,
    voice?.languageCode,
    voice?.gender,
    voice?.age,
    voice?.accent,
    voice?.category,
    voice?.descriptor,
  ]
    .map((value) => String(value || "").trim().toLocaleLowerCase())
    .join("|");
  return "generated-" + hashString(profileSeed || "voice").toString(16);
}

function sample(seed, salt) {
  return hashString(`${seed}:${salt}`) / 4294967295;
}

function wrapHue(value) {
  return ((value % 360) + 360) % 360;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function hslToHex(hue, saturation, lightness) {
  const h = wrapHue(hue) / 60;
  const s = clamp(saturation, 0, 100) / 100;
  const l = clamp(lightness, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs((h % 2) - 1));
  const match = l - chroma / 2;
  const channels = h < 1
    ? [chroma, x, 0]
    : h < 2
      ? [x, chroma, 0]
      : h < 3
        ? [0, chroma, x]
        : h < 4
          ? [0, x, chroma]
          : h < 5
            ? [x, 0, chroma]
            : [chroma, 0, x];
  return `#${channels.map((channel) => Math.round((channel + match) * 255).toString(16).padStart(2, "0")).join("")}`;
}

function toPercentage(value) {
  return `${Math.round(clamp(value, 8, 92))}%`;
}

export function voiceAvatarStyle(voice) {
  const avatarToken = String(voice?.avatar || "");
  const cacheKey = avatarToken.startsWith("generated-") || avatarToken.startsWith("clone-preview-")
    ? avatarToken
    : String(voice?.id || voice?.name || avatarToken || "voice");
  if (AVATAR_STYLE_CACHE.has(cacheKey)) return AVATAR_STYLE_CACHE.get(cacheKey);

  const family = PALETTE_FAMILIES[hashString(cacheKey) % PALETTE_FAMILIES.length];
  const baseHue = wrapHue(family.primaryHue + (sample(cacheKey, "hue") - 0.5) * 30);
  const secondHue = wrapHue(family.secondaryHue + (sample(cacheKey, "second-hue") - 0.5) * 34);
  const deepHue = wrapHue(secondHue + (sample(cacheKey, "deep-hue") - 0.5) * 48);
  const baseSaturation = family.saturation + (sample(cacheKey, "saturation") - 0.5) * 14;
  const directionRadians = sample(cacheKey, "direction") * Math.PI * 2;
  const directionDegrees = Math.round(directionRadians * 180 / Math.PI);
  const axisX = Math.cos(directionRadians);
  const axisY = Math.sin(directionRadians);
  const axisSpread = 32 + sample(cacheKey, "axis-spread") * 10;
  const lightX = 50 - axisX * axisSpread + (sample(cacheKey, "light-offset-x") - 0.5) * 16;
  const lightY = 50 - axisY * axisSpread + (sample(cacheKey, "light-offset-y") - 0.5) * 16;
  const midX = 50 - axisX * 8 + (sample(cacheKey, "mid-offset-x") - 0.5) * 24;
  const midY = 50 - axisY * 8 + (sample(cacheKey, "mid-offset-y") - 0.5) * 24;
  const accentX = 50 + axisX * axisSpread + (sample(cacheKey, "accent-offset-x") - 0.5) * 16;
  const accentY = 50 + axisY * axisSpread + (sample(cacheKey, "accent-offset-y") - 0.5) * 16;
  const shadowX = 50 + axisX * (axisSpread + 8) + (sample(cacheKey, "shadow-offset-x") - 0.5) * 18;
  const shadowY = 50 + axisY * (axisSpread + 8) + (sample(cacheKey, "shadow-offset-y") - 0.5) * 18;

  const style = {
    "--avatar-color-a": hslToHex(baseHue + (sample(cacheKey, "color-a-hue") - 0.5) * 18, baseSaturation * 0.52, 88 + sample(cacheKey, "color-a-light") * 7),
    "--avatar-color-b": hslToHex(baseHue + (sample(cacheKey, "color-b-hue") - 0.5) * 26, baseSaturation + 12, 64 + sample(cacheKey, "color-b-light") * 14),
    "--avatar-color-c": hslToHex(secondHue, baseSaturation + 16, 55 + sample(cacheKey, "color-c-light") * 16),
    "--avatar-color-d": hslToHex(deepHue, baseSaturation + 12, 47 + sample(cacheKey, "color-d-light") * 18),
    "--avatar-angle": `${directionDegrees}deg`,
    "--avatar-rotation": `${Math.round((sample(cacheKey, "rotation") - 0.5) * 38)}deg`,
    "--avatar-light-x": toPercentage(lightX),
    "--avatar-light-y": toPercentage(lightY),
    "--avatar-mid-x": toPercentage(midX),
    "--avatar-mid-y": toPercentage(midY),
    "--avatar-accent-x": toPercentage(accentX),
    "--avatar-accent-y": toPercentage(accentY),
    "--avatar-shadow-x": toPercentage(shadowX),
    "--avatar-shadow-y": toPercentage(shadowY),
  };

  AVATAR_STYLE_CACHE.set(cacheKey, style);
  return style;
}
