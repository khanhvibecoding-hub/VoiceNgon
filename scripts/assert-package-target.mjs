#!/usr/bin/env node

const expected = process.argv[2];

if (expected !== 'mac') {
  console.error('Usage: node scripts/assert-package-target.mjs mac');
  process.exit(2);
}

const currentPlatform = process.platform;
const expectedPlatform = 'darwin';

if (currentPlatform !== expectedPlatform || process.arch !== 'arm64') {
  console.error(
    `Không thể đóng gói target ${expected} trên ${currentPlatform}. ` +
    `Runtime native phải được chuẩn bị và đóng gói trên Apple Silicon (darwin-arm64).`,
  );
  process.exit(1);
}

console.log(`Package target hợp lệ: ${expectedPlatform}-${process.arch}`);
