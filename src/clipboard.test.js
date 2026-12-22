import assert from "node:assert/strict";
import test from "node:test";
import { copyText } from "./clipboard.js";

async function withClipboardEnvironment(navigatorValue, documentValue, run) {
  const previous = new Map(["navigator", "document"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigatorValue });
  Object.defineProperty(globalThis, "document", { configurable: true, value: documentValue });
  try {
    await run();
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("copies the exact API voice ID without a label or URL", async () => {
  let copied;
  await withClipboardEnvironment({ clipboard: { writeText: async (value) => { copied = value; } } }, undefined, async () => {
    await copyText("public-vi-XBDAUT8ybuJTTCoOLSUj");
    assert.equal(copied, "public-vi-XBDAUT8ybuJTTCoOLSUj");
  });
});

for (const success of [true, false]) {
  test(`clipboard fallback ${success ? "succeeds" : "reports failure"} and cleans up`, async () => {
    let removed = false;
    let focused = false;
    const area = { value: "", style: {}, setAttribute() {}, select() {}, remove() { removed = true; } };
    const documentValue = {
      activeElement: { focus() { focused = true; } },
      createElement: () => area,
      body: { appendChild() {} },
      execCommand: (command) => { assert.equal(command, "copy"); return success; },
    };
    await withClipboardEnvironment({ clipboard: { writeText: async () => { throw new Error("denied"); } } }, documentValue, async () => {
      if (success) await copyText("clone-local-id");
      else await assert.rejects(copyText("clone-local-id"), /Clipboard unavailable/);
      assert.equal(area.value, "clone-local-id");
      assert.ok(removed);
      assert.ok(focused);
    });
  });
}
