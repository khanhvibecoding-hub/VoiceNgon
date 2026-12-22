import assert from "node:assert/strict";
import test from "node:test";
import { wordErrorRate } from "./text-metrics.js";

test("WER tính theo từ, bỏ dấu câu và hoa thường", () => {
  assert.equal(wordErrorRate("Xin chào, các bạn!", "xin chào các bạn"), 0);
  assert.equal(wordErrorRate("một hai ba bốn", "một hai bốn"), 0.25);
  assert.equal(wordErrorRate("", ""), 0);
});
