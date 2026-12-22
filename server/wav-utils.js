import fs from "node:fs";
import path from "node:path";

function readPcmWav(inputPath) {
  const buffer = fs.readFileSync(inputPath);
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`File WAV không hợp lệ: ${path.basename(inputPath)}`);
  }

  let format = null;
  const dataChunks = [];
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkSize;
    if (chunkEnd > buffer.length) throw new Error(`Chunk WAV bị cắt: ${path.basename(inputPath)}`);
    if (chunkId === "fmt " && chunkSize >= 16) {
      format = {
        audioFormat: buffer.readUInt16LE(chunkStart),
        channels: buffer.readUInt16LE(chunkStart + 2),
        sampleRate: buffer.readUInt32LE(chunkStart + 4),
        bitsPerSample: buffer.readUInt16LE(chunkStart + 14),
      };
    } else if (chunkId === "data") {
      dataChunks.push(buffer.subarray(chunkStart, chunkEnd));
    }
    offset = chunkEnd + (chunkSize % 2);
  }

  if (!format || format.audioFormat !== 1 || format.bitsPerSample !== 16 || !dataChunks.length) {
    throw new Error(`Chỉ hỗ trợ WAV PCM 16-bit có data: ${path.basename(inputPath)}`);
  }
  return { ...format, data: Buffer.concat(dataChunks) };
}

function createSilence(format, milliseconds) {
  const durationMs = Math.max(0, Number(milliseconds) || 0);
  const bytesPerSample = format.bitsPerSample / 8;
  const blockAlign = format.channels * bytesPerSample;
  const sampleCount = Math.max(0, Math.round(format.sampleRate * durationMs / 1000));
  return Buffer.alloc(sampleCount * blockAlign);
}

export function concatenateWavFiles(inputPaths, outputPath, {
  sampleRate = null,
  pauseMs = 0,
  pausesMs = [],
} = {}) {
  const wavFiles = inputPaths.map(readPcmWav);
  const first = wavFiles[0];
  if (!first) throw new Error("Không có file WAV để ghép.");

  const targetSampleRate = Number(sampleRate) || first.sampleRate;
  if (first.sampleRate !== targetSampleRate) {
    throw new Error(`Sample rate WAV không khớp: cần ${targetSampleRate} Hz.`);
  }
  for (const wav of wavFiles.slice(1)) {
    if (wav.sampleRate !== first.sampleRate || wav.channels !== first.channels || wav.bitsPerSample !== first.bitsPerSample) {
      throw new Error("Các đoạn WAV không cùng định dạng PCM để ghép.");
    }
  }

  const audioParts = [];
  wavFiles.forEach((wav, index) => {
    if (index > 0) {
      const requestedPause = pausesMs[index - 1] === undefined ? pauseMs : pausesMs[index - 1];
      audioParts.push(createSilence(first, requestedPause));
    }
    audioParts.push(wav.data);
  });
  const audioData = Buffer.concat(audioParts);
  if (audioData.length > 0xffffffff - 36) throw new Error("File WAV ghép vượt quá giới hạn 4 GB.");

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + audioData.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(first.channels, 22);
  header.writeUInt32LE(first.sampleRate, 24);
  header.writeUInt32LE(first.sampleRate * first.channels * first.bitsPerSample / 8, 28);
  header.writeUInt16LE(first.channels * first.bitsPerSample / 8, 32);
  header.writeUInt16LE(first.bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(audioData.length, 40);
  fs.writeFileSync(outputPath, Buffer.concat([header, audioData]));

  const bytesPerSecond = first.sampleRate * first.channels * first.bitsPerSample / 8;
  return {
    sampleRate: first.sampleRate,
    channels: first.channels,
    bitsPerSample: first.bitsPerSample,
    duration: bytesPerSecond ? audioData.length / bytesPerSecond : 0,
    dataBytes: audioData.length,
  };
}
