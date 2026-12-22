#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await fsPromises.readFile(path.join(rootDir, "package.json"), "utf8"));
const target = process.argv[2] || process.env.VOICE_NGON_TARGET || `${process.platform}-${process.arch}`;
const allowedTargets = new Set(["darwin-arm64"]);
const manifestPath = path.join(rootDir, "assets", "resource-manifest.json");

if (!allowedTargets.has(target)) {
  throw new Error(`Target không được hỗ trợ: ${target}`);
}

function posixPath(value) {
  return value.split(path.sep).join("/");
}

function packagePathFor(root, relativePath) {
  const prefix = root === "runtime" ? "runtime" : "seed-data";
  return path.posix.join(prefix, relativePath);
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}

async function walkFiles(sourcePath, relativePackagePath, resource, files) {
  const stat = await fsPromises.lstat(sourcePath);
  if (stat.isDirectory()) {
    const entries = (await fsPromises.readdir(sourcePath, { withFileTypes: true }))
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      await walkFiles(
        path.join(sourcePath, entry.name),
        path.posix.join(relativePackagePath, entry.name),
        resource,
        files,
      );
    }
    return;
  }

  if (!stat.isFile() && !stat.isSymbolicLink()) return;

  const packageRelativePath = posixPath(relativePackagePath);
  const resolvedPath = stat.isSymbolicLink() ? await fsPromises.realpath(sourcePath) : sourcePath;
  const resolvedStat = await fsPromises.stat(resolvedPath);
  if (stat.isSymbolicLink() && resolvedStat.isDirectory()) return;
  if (!resolvedStat.isFile()) {
    throw new Error(`Resource phải trỏ tới file: ${sourcePath}`);
  }
  const digest = await sha256File(resolvedPath);
  files.push({
    resourceId: resource.id,
    path: packageRelativePath,
    downloadPath: packagePathFor(resource.root, packageRelativePath),
    sourcePath: posixPath(path.relative(rootDir, sourcePath)),
    type: "file",
    size: digest.size,
    sha256: digest.sha256,
    ...(stat.isSymbolicLink() ? { linkTarget: await fsPromises.readlink(sourcePath) } : {}),
  });
}

const resources = [
  {
    id: "whisper",
    kind: "runtime",
    root: "runtime",
    packagePath: "whisper",
    sourceRoot: "vendor/whisper",
    critical: true,
    sourcePath: path.join(rootDir, "vendor", "whisper"),
    targetPath: path.join(rootDir, "vendor", "whisper", target),
  },
  {
    id: "omnivoice",
    kind: "runtime",
    root: "runtime",
    packagePath: "omnivoice",
    sourceRoot: "vendor/omnivoice",
    critical: true,
    targetPath: path.join(rootDir, "vendor", "omnivoice", target),
  },
  {
    id: "omnivoice-model",
    kind: "runtime",
    root: "runtime",
    packagePath: "omnivoice/models",
    sourceRoot: "vendor/omnivoice/models",
    critical: true,
    sourcePath: path.join(rootDir, "vendor", "omnivoice", "models"),
  },
  {
    id: "seed-voice-library",
    kind: "asset",
    root: "seedData",
    packagePath: "",
    sourceRoot: "data",
    critical: false,
    sourceEntries: [
      "voices.json",
      "pronunciations.json",
      "pronunciation-libraries.json",
      "voice-assets",
      "voice-prompts",
    ],
  },
];

const files = [];
for (const resource of resources) {
  if (resource.targetPath) {
    await walkFiles(resource.targetPath, path.posix.join(resource.packagePath, target), resource, files);
  } else if (resource.sourcePath) {
    await walkFiles(resource.sourcePath, resource.packagePath, resource, files);
  } else {
    for (const entry of resource.sourceEntries) {
      const sourcePath = path.join(rootDir, "data", entry);
      if (!fs.existsSync(sourcePath)) {
        if (resource.critical) throw new Error(`Thiếu resource critical: ${sourcePath}`);
        continue;
      }
      await walkFiles(
        sourcePath,
        entry,
        resource,
        files,
      );
    }
  }
}

const manifest = {
  formatVersion: 2,
  app: "VoiceNgon",
  appVersion: packageJson.version,
  target,
  generatedAt: new Date().toISOString(),
  roots: {
    runtime: "runtime",
    seedData: "seed-data",
  },
  resources: resources.map(({ id, kind, root, packagePath, sourceRoot, critical }) => ({
    id,
    kind,
    root,
    packagePath,
    sourceRoot,
    critical,
  })),
  files,
};

await fsPromises.mkdir(path.dirname(manifestPath), { recursive: true });
await fsPromises.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`Resource manifest đã tạo: ${path.relative(rootDir, manifestPath)} (${files.length} files, ${target}).`);
