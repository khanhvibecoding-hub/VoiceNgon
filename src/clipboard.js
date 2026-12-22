export async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Some embedded windows deny the async API; try the selection fallback.
    }
  }
  const previousFocus = document.activeElement;
  const textArea = document.createElement("textarea");
  textArea.value = value;
  textArea.setAttribute("readonly", "true");
  textArea.setAttribute("aria-hidden", "true");
  textArea.tabIndex = -1;
  textArea.style.position = "fixed";
  textArea.style.opacity = "0";
  document.body.appendChild(textArea);
  try {
    textArea.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable.");
  } finally {
    textArea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}
