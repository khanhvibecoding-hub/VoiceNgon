export async function requestJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || "Could not connect to the VoiceNgon API.");
    error.code = payload.error?.code;
    throw error;
  }
  return payload;
}
