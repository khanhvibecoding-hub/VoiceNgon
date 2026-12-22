// Hỗ trợ truy cập dùng chung: bẫy focus trong hộp thoại, trả focus khi đóng và điều khiển tab bằng phím mũi tên.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visibleFocusable(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

function handleTab(event) {
  const dialogs = document.querySelectorAll("dialog[open]");
  const dialog = dialogs[dialogs.length - 1];
  if (!dialog) return;
  const focusable = visibleFocusable(dialog);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!dialog.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function handleTabListArrows(event) {
  const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
  const tabList = tab?.closest('[role="tablist"]');
  if (!tab || !tabList) return;
  const tabs = Array.from(tabList.querySelectorAll('[role="tab"]:not([disabled])'));
  const current = tabs.indexOf(tab);
  let next = -1;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % tabs.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  if (next < 0) return;
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

export function installAccessibility() {
  if (typeof document === "undefined" || window.__voicengonA11y) return;
  window.__voicengonA11y = true;

  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab") handleTab(event);
    else if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") handleTabListArrows(event);
  });

  // Nhớ phần tử đang focus khi hộp thoại mở và trả lại khi đóng.
  const opener = new WeakMap();
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (!(node instanceof Element)) return;
        const dialogs = node.matches("dialog") ? [node] : Array.from(node.querySelectorAll("dialog"));
        dialogs.forEach((dialog) => {
          opener.set(dialog, document.activeElement);
          if (!dialog.contains(document.activeElement)) visibleFocusable(dialog)[0]?.focus();
        });
      });
      mutation.removedNodes.forEach((node) => {
        if (!(node instanceof Element)) return;
        const dialogs = node.matches("dialog") ? [node] : Array.from(node.querySelectorAll("dialog"));
        dialogs.forEach((dialog) => {
          const previous = opener.get(dialog);
          if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
        });
      });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
