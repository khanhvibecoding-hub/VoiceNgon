export function speechWords(text) {
  return String(text ?? "").toLocaleLowerCase("vi-VN").normalize("NFC").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/u).filter(Boolean);
}

/** Tỷ lệ lỗi từ (WER) giữa văn bản chuẩn và văn bản nhận dạng được. */
export function wordErrorRate(reference, hypothesis) {
  const left = speechWords(reference);
  const right = speechWords(hypothesis);
  if (!left.length) return right.length ? 1 : 0;
  let previous = Array.from({ length: right.length + 1 }, (_, column) => column);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length] / left.length;
}
