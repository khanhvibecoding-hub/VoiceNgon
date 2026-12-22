import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const descriptor = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead);
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

export function adoptContentAddressedFile(filePath, assetRoot) {
  const digest = sha256File(filePath);
  const extension = path.extname(filePath).toLowerCase();
  const target = path.join(assetRoot, "sha256", digest.slice(0, 2), `${digest}${extension}`);
  if (path.resolve(filePath) === path.resolve(target)) return { path: target, sha256: digest, reused: true };

  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) {
    if (fs.statSync(target).size !== fs.statSync(filePath).size || sha256File(target) !== digest) {
      throw new Error(`Xung đột kho nội dung tại ${target}`);
    }
    fs.rmSync(filePath, { force: true });
    return { path: target, sha256: digest, reused: true };
  }

  fs.renameSync(filePath, target);
  return { path: target, sha256: digest, reused: false };
}
