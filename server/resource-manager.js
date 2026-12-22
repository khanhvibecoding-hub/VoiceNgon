import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";

import { getDataDir, getDataSeedDir, getResourceOverlayDir, getRootDir, getRuntimeDir } from "./app-paths.js";

const MANIFEST_FORMAT_VERSION = 2;
const DEFAULT_STATE_FILE = ".resource-state.json";

function isInside(filePath, directory) {
  const resolvedFile = path.resolve(filePath);
  const resolvedDirectory = path.resolve(directory);
  return resolvedFile === resolvedDirectory || resolvedFile.startsWith(`${resolvedDirectory}${path.sep}`);
}

function posixPath(value) {
  return String(value || "").replace(/\\/gu, "/");
}

function nativePath(value) {
  return posixPath(value).split("/").filter(Boolean).join(path.sep);
}

function resourceRootName(resource) {
  return resource.root === "runtime" ? "runtime" : "seed-data";
}

function resourceRecordSuffix(resource, record) {
  const packagePath = posixPath(resource.packagePath || "");
  const recordPath = posixPath(record.path);
  if (!packagePath) return recordPath;
  if (recordPath === packagePath) return "";
  const prefix = `${packagePath}/`;
  if (!recordPath.startsWith(prefix)) throw new Error(`Manifest path nằm ngoài resource ${resource.id}: ${record.path}`);
  return recordPath.slice(prefix.length);
}

function manifestIdentity(manifest) {
  return crypto.createHash("sha256").update(JSON.stringify({
    formatVersion: manifest.formatVersion,
    appVersion: manifest.appVersion,
    target: manifest.target,
    generatedAt: manifest.generatedAt,
    resources: manifest.resources,
  })).digest("hex");
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}

async function writeJson(filePath, value) {
  await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
  await fsPromises.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function removePath(filePath) {
  await fsPromises.rm(filePath, { recursive: true, force: true });
}

function safeJoin(basePath, relativePath) {
  const targetPath = path.resolve(basePath, nativePath(relativePath));
  if (!isInside(targetPath, basePath)) throw new Error(`Resource path không hợp lệ: ${relativePath}`);
  return targetPath;
}

async function copyAndVerify(sourcePath, targetPath, expected) {
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true });
  await fsPromises.copyFile(sourcePath, targetPath);
  const digest = await hashFile(targetPath);
  if (digest.size !== expected.size || digest.sha256 !== expected.sha256) {
    throw new Error(`Checksum không khớp sau khi copy: ${expected.path}`);
  }
}

async function downloadAndVerify(url, targetPath, expected) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Provisioning HTTP ${response.status}: ${url}`);
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.download-${crypto.randomUUID()}`;
  const handle = await fsPromises.open(tempPath, "w");
  const hash = crypto.createHash("sha256");
  let size = 0;
  try {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      await handle.write(chunk);
      hash.update(chunk);
      size += chunk.length;
    }
    await handle.close();
    if (size !== expected.size || hash.digest("hex") !== expected.sha256) {
      throw new Error(`Checksum không khớp khi tải: ${expected.path}`);
    }
    await fsPromises.rename(tempPath, targetPath);
  } catch (error) {
    await handle.close().catch(() => {});
    await removePath(tempPath);
    throw error;
  }
}

function joinUrl(baseUrl, relativePath) {
  return `${String(baseUrl).replace(/\/+$/u, "")}/${relativePath.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

export class ResourceManager {
  constructor(rootDir = getRootDir()) {
    this.rootDir = rootDir;
    this.manifest = null;
    this.manifestPath = null;
    this.statePath = path.join(getDataDir(), DEFAULT_STATE_FILE);
    this.state = null;
    this.lastVerification = null;
    this.lastRepair = null;
  }

  manifestCandidates() {
    return [
      process.env.VOICE_NGON_RESOURCE_MANIFEST?.trim(),
      process.env.VOICE_NGON_PACKAGED === "true" && process.resourcesPath
        ? path.join(process.resourcesPath, "resource-manifest.json")
        : null,
      path.join(this.rootDir, "assets", "resource-manifest.json"),
      path.join(this.rootDir, "resource-manifest.json"),
    ].filter(Boolean);
  }

  loadManifest() {
    if (this.manifest) return this.manifest;
    for (const candidate of this.manifestCandidates()) {
      if (!fs.existsSync(candidate)) continue;
      try {
        const manifest = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (manifest.formatVersion !== MANIFEST_FORMAT_VERSION || !Array.isArray(manifest.resources) || !Array.isArray(manifest.files)) {
          throw new Error(`formatVersion phải là ${MANIFEST_FORMAT_VERSION}`);
        }
        this.manifest = manifest;
        this.manifestPath = candidate;
        return manifest;
      } catch (error) {
        this.lastVerification = { healthy: false, code: "manifest_invalid", message: error.message };
        break;
      }
    }
    this.lastVerification = {
      healthy: false,
      code: "manifest_missing",
      message: "Không tìm thấy resource-manifest.json.",
    };
    return null;
  }

  resource(id) {
    return this.loadManifest()?.resources.find((resource) => resource.id === id) || null;
  }

  resourceFiles(resource) {
    return (this.loadManifest()?.files || []).filter((file) => file.resourceId === resource.id);
  }

  baseRoot(resource) {
    if (resource.root === "runtime") return getRuntimeDir();
    return getDataSeedDir() || path.join(this.rootDir, "data");
  }

  overlayRoot() {
    return getResourceOverlayDir();
  }

  baseResourcePath(resource) {
    return safeJoin(this.baseRoot(resource), resource.packagePath || "");
  }

  overlayResourcePath(resource) {
    const overlay = this.overlayRoot();
    return overlay ? safeJoin(path.join(overlay, resourceRootName(resource)), resource.packagePath || "") : null;
  }

  overlayReady(resource) {
    const directory = this.overlayResourcePath(resource);
    return Boolean(directory && fs.existsSync(path.join(directory, ".complete")));
  }

  resolvePath(resourceId, suffix = "") {
    const resource = this.resource(resourceId);
    if (!resource) return null;
    const root = this.overlayReady(resource) ? this.overlayResourcePath(resource) : this.baseResourcePath(resource);
    return safeJoin(root, suffix);
  }

  loadState() {
    if (this.state) return this.state;
    try {
      this.state = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
    } catch {
      this.state = { manifestId: null, files: {} };
    }
    if (!this.state || typeof this.state !== "object" || typeof this.state.files !== "object") {
      this.state = { manifestId: null, files: {} };
    }
    return this.state;
  }

  async saveState() {
    await writeJson(this.statePath, this.state || { manifestId: null, files: {} });
  }

  shouldHash(record, filePath, manifestId, full) {
    if (full || process.env.VOICE_NGON_RESOURCE_VERIFY === "full") return true;
    const cached = this.loadState().files?.[`${record.resourceId}:${record.path}`];
    if (!cached || this.loadState().manifestId !== manifestId) return true;
    return cached.size !== record.size || cached.mtimeMs !== fs.statSync(filePath).mtimeMs || cached.sha256 !== record.sha256;
  }

  async verifyRecord(resource, record, { full, manifestId }) {
    const filePath = this.resolvePath(resource.id, resourceRecordSuffix(resource, record));
    try {
      const stat = await fsPromises.stat(filePath);
      if (!stat.isFile() || stat.size !== record.size) {
        return { ok: false, resourceId: resource.id, path: record.path, reason: "missing_or_size_mismatch", filePath };
      }
      const mustHash = full || process.env.VOICE_NGON_RESOURCE_VERIFY === "full"
        || (() => {
          const cached = this.loadState().files?.[`${record.resourceId}:${record.path}`];
          return !cached || this.loadState().manifestId !== manifestId || cached.size !== record.size || cached.mtimeMs !== stat.mtimeMs || cached.sha256 !== record.sha256;
        })();
      if (mustHash) {
        const digest = await hashFile(filePath);
        if (digest.sha256 !== record.sha256 || digest.size !== record.size) {
          return { ok: false, resourceId: resource.id, path: record.path, reason: "checksum_mismatch", filePath };
        }
        this.loadState().files[`${record.resourceId}:${record.path}`] = {
          size: digest.size,
          mtimeMs: stat.mtimeMs,
          sha256: digest.sha256,
        };
      }
      return { ok: true, resourceId: resource.id, path: record.path, filePath, checked: mustHash ? "checksum" : "stat" };
    } catch (error) {
      return { ok: false, resourceId: resource.id, path: record.path, reason: "missing", filePath, message: error.message };
    }
  }

  async verify({ resourceIds = null, full = false, repair = true } = {}) {
    const manifest = this.loadManifest();
    if (!manifest) return this.lastVerification;
    const manifestId = manifestIdentity(manifest);
    const resources = manifest.resources.filter((resource) => !resourceIds || resourceIds.includes(resource.id));
    const results = [];
    for (const resource of resources) {
      const records = this.resourceFiles(resource);
      for (const record of records) results.push(await this.verifyRecord(resource, record, { full, manifestId }));
    }

    let failures = results.filter((result) => !result.ok);
    let repaired = [];
    if (failures.length && repair) {
      repaired = await this.repair([...new Set(failures.map((failure) => failure.resourceId))]);
      if (repaired.length) {
        const rechecked = [];
        for (const resource of resources) {
          if (!repaired.includes(resource.id)) continue;
          for (const record of this.resourceFiles(resource)) {
            rechecked.push(await this.verifyRecord(resource, record, { full: true, manifestId }));
          }
        }
        results.push(...rechecked);
        const unrepairedFailures = failures.filter((failure) => !repaired.includes(failure.resourceId));
        failures = [...unrepairedFailures, ...rechecked.filter((result) => !result.ok)];
      }
    }

    this.loadState().manifestId = manifestId;
    await this.saveState();
    this.lastVerification = {
      healthy: failures.length === 0,
      manifestPath: this.manifestPath,
      manifestId,
      target: manifest.target,
      resources: resources.map((resource) => resource.id),
      checkedFiles: results.length,
      hashedFiles: results.filter((result) => result.checked === "checksum").length,
      failures,
      repaired,
      verifiedAt: new Date().toISOString(),
    };
    return this.lastVerification;
  }

  async ensureCritical() {
    const manifest = this.loadManifest();
    if (!manifest) return this.lastVerification;
    const criticalIds = manifest.resources.filter((resource) => resource.critical).map((resource) => resource.id);
    return this.verify({ resourceIds: criticalIds, repair: true });
  }

  sourcePathFor(resource, record, bundleDir) {
    if (!bundleDir) return null;
    const candidates = [
      path.join(bundleDir, resourceRootName(resource), nativePath(record.path)),
      path.join(bundleDir, nativePath(record.sourcePath || "")),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate)) || null;
  }

  async repair(resourceIds = []) {
    const manifest = this.loadManifest();
    const bundleDir = process.env.VOICE_NGON_RESOURCE_BUNDLE_DIR?.trim();
    const baseUrl = process.env.VOICE_NGON_RESOURCE_BASE_URL?.trim();
    if (!bundleDir && !baseUrl) {
      this.lastRepair = {
        attempted: false,
        code: "provisioning_not_configured",
        message: "Thiếu tài nguyên nhưng chưa cấu hình VOICE_NGON_RESOURCE_BUNDLE_DIR hoặc VOICE_NGON_RESOURCE_BASE_URL.",
      };
      return [];
    }

    const overlay = this.overlayRoot();
    if (!overlay) return [];
    const repaired = [];
    for (const resourceId of resourceIds) {
      const resource = manifest?.resources.find((entry) => entry.id === resourceId);
      if (!resource) continue;
      const tempBase = path.join(overlay, ".repair", `${resource.id}-${crypto.randomUUID()}`);
      const tempResource = safeJoin(tempBase, path.join(resourceRootName(resource), resource.packagePath || ""));
      try {
        for (const record of this.resourceFiles(resource)) {
          const suffix = resourceRecordSuffix(resource, record);
          const targetPath = safeJoin(tempResource, suffix);
          if (bundleDir) {
            const sourcePath = this.sourcePathFor(resource, record, bundleDir);
            if (!sourcePath) throw new Error(`Không tìm thấy nguồn local cho ${record.path}`);
            await copyAndVerify(sourcePath, targetPath, record);
          } else {
            await downloadAndVerify(joinUrl(baseUrl, record.downloadPath), targetPath, record);
          }
        }
        await writeJson(path.join(tempResource, ".complete"), {
          resourceId: resource.id,
          manifestId: manifestIdentity(manifest),
          repairedAt: new Date().toISOString(),
        });
        const destination = this.overlayResourcePath(resource);
        await fsPromises.mkdir(path.dirname(destination), { recursive: true });
        await removePath(destination);
        await fsPromises.rename(tempResource, destination);
        repaired.push(resource.id);
      } catch (error) {
        this.lastRepair = { attempted: true, code: "provisioning_failed", resourceId, message: error.message };
        await removePath(tempBase);
      }
    }
    this.lastRepair = { attempted: true, repaired, completedAt: new Date().toISOString() };
    return repaired;
  }

  status() {
    const manifest = this.loadManifest();
    return {
      manifest: manifest ? {
        path: this.manifestPath,
        formatVersion: manifest.formatVersion,
        appVersion: manifest.appVersion,
        target: manifest.target,
        resourceCount: manifest.resources.length,
        fileCount: manifest.files.length,
      } : null,
      verification: this.lastVerification,
      repair: this.lastRepair,
      overlayDir: this.overlayRoot(),
      provisioning: {
        localBundleConfigured: Boolean(process.env.VOICE_NGON_RESOURCE_BUNDLE_DIR?.trim()),
        baseUrlConfigured: Boolean(process.env.VOICE_NGON_RESOURCE_BASE_URL?.trim()),
      },
    };
  }
}

let singleton = null;

export function getResourceManager(rootDir = getRootDir()) {
  if (!singleton || singleton.rootDir !== rootDir) singleton = new ResourceManager(rootDir);
  return singleton;
}

export function resolveManagedResourcePath(rootDir, resourceId, suffix = "") {
  return getResourceManager(rootDir).resolvePath(resourceId, suffix);
}
