

export const APP_PATHS = {
  speech: "/app/text-to-speech",
  voices: "/app/voice-library",
  history: "/app/generation-history",
  api: "/app/api-agent",
  pronunciations: "/app/pronunciation-library",
};

const VOICE_DETAIL_PATH = "/app/voices";

function decodeRouteParam(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseAppLocation() {
  const pathname = window.location.pathname.replace(/\/+$/u, "") || "/";
  const voiceHistoryMatch = pathname.match(/^\/app\/voices\/([^/]+)\/history$/u);
  if (voiceHistoryMatch) {
    return { view: "history", voiceHistoryId: decodeRouteParam(voiceHistoryMatch[1]), voiceId: null };
  }
  const voiceMatch = pathname.match(/^\/app\/voices\/([^/]+)$/u);
  if (voiceMatch) {
    return { view: "voices", voiceHistoryId: null, voiceId: decodeRouteParam(voiceMatch[1]) };
  }
  const view = Object.entries(APP_PATHS).find(([, path]) => path === pathname)?.[0] || "speech";
  return { view, voiceHistoryId: null, voiceId: null };
}

export function getInitialAppLocation() {
  const locationState = parseAppLocation();
  const pathname = window.location.pathname.replace(/\/+$/u, "") || "/";
  if (pathname === "/app/local-runtime") {
    window.location.replace(APP_PATHS.speech);
    return { view: "speech", voiceHistoryId: null, voiceId: null };
  }
  if (pathname === "/" || pathname === "/index.html") {
    window.history.replaceState({}, "", APP_PATHS[locationState.view] || APP_PATHS.speech);
    return parseAppLocation();
  }
  return locationState;
}

export function getVoiceLibraryPath(voiceId) {
  return `${VOICE_DETAIL_PATH}/${encodeURIComponent(voiceId)}`;
}

export function getVoiceHistoryPath(voiceId) {
  return `${getVoiceLibraryPath(voiceId)}/history`;
}
