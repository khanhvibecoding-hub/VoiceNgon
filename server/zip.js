import fs from "node:fs";
import path from "node:path";

const LOCAL_FILE_SIGNATURE = 0x04034b50;
const CENTRAL_FILE_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const UTF8_FLAG = 0x0800;
const MAX_UINT32 = 0xffffffff;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function normalizeArchiveName(value) {
  const name = String(value || "")
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
  if (!name) throw new Error("ZIP entry name is required.");
  return name;
}

function writeUInt32Checked(buffer, value, offset) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_UINT32) {
    throw new Error("ZIP entry is too large for a classic ZIP archive.");
  }
  buffer.writeUInt32LE(value, offset);
}

/**
 * Write a dependency-free ZIP archive using the store method.
 * WAV files are already PCM and do not benefit from deflate, so storing them
 * avoids CPU work and keeps the archive operation fast on the local device.
 */
export function writeStoredZipArchive(archivePath, entries) {
  if (!Array.isArray(entries) || !entries.length) throw new Error("At least one ZIP entry is required.");
  if (entries.length > 0xffff) throw new Error("A ZIP archive cannot contain more than 65535 entries.");

  const now = dosDateTime();
  const names = new Set();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const archiveName = normalizeArchiveName(entry?.archiveName);
    if (names.has(archiveName)) throw new Error(`Duplicate ZIP entry: ${archiveName}`);
    names.add(archiveName);

    const data = fs.readFileSync(entry.filePath);
    const name = Buffer.from(archiveName, "utf8");
    if (name.length > 0xffff) throw new Error("ZIP entry name is too long.");
    if (data.length > MAX_UINT32) throw new Error("ZIP entry is too large for a classic ZIP archive.");
    if (localOffset > MAX_UINT32) throw new Error("ZIP archive is too large for a classic ZIP archive.");

    const checksum = crc32(data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(UTF8_FLAG, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(now.time, 10);
    localHeader.writeUInt16LE(now.date, 12);
    writeUInt32Checked(localHeader, checksum, 14);
    writeUInt32Checked(localHeader, data.length, 18);
    writeUInt32Checked(localHeader, data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_FILE_SIGNATURE, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(now.time, 12);
    centralHeader.writeUInt16LE(now.date, 14);
    writeUInt32Checked(centralHeader, checksum, 16);
    writeUInt32Checked(centralHeader, data.length, 20);
    writeUInt32Checked(centralHeader, data.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    writeUInt32Checked(centralHeader, 0, 38);
    writeUInt32Checked(centralHeader, localOffset, 42);
    centralParts.push(centralHeader, name);

    localOffset += localHeader.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  if (localOffset > MAX_UINT32 || centralDirectory.length > MAX_UINT32) {
    throw new Error("ZIP archive is too large for a classic ZIP archive.");
  }
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(END_OF_CENTRAL_DIRECTORY_SIGNATURE, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  writeUInt32Checked(endRecord, centralDirectory.length, 12);
  writeUInt32Checked(endRecord, localOffset, 16);
  endRecord.writeUInt16LE(0, 20);

  const temporaryPath = `${archivePath}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  try {
    fs.writeFileSync(temporaryPath, Buffer.concat([...localParts, centralDirectory, endRecord]));
    fs.renameSync(temporaryPath, archivePath);
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    throw error;
  }

  return {
    archivePath,
    entryCount: entries.length,
    size: fs.statSync(archivePath).size,
  };
}
