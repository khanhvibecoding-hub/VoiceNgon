#!/usr/bin/env node
// Đo tốc độ (RTF) và độ đúng chữ (WER bằng Whisper) của OmniVoice MLX trên bộ câu tiếng Việt cố định.
// Ví dụ: node scripts/benchmark-tts.mjs --steps 12,16,24 --temps 3,4.5 --guidance 2 --seeds 1,2 --out /tmp/bench
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import { concatenateWavFiles } from "../server/wav-utils.js";
import { pauseForSpeechBoundary, splitSpeechText } from "../server/speech-chunking.js";
import { wordErrorRate } from "../shared/text-metrics.js";
import { normalizeVietnameseText } from "../shared/vietnamese-text.js";
import { whisperModelName } from "../shared/whisper-model.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/u, ""), process.argv[index + 1]);
const list = (name, fallback) => String(args.get(name) ?? fallback).split(",").map(Number);

const steps = list("steps", "24");
const temps = list("temps", "4.5");
const guidance = list("guidance", "2");
const seeds = list("seeds", "1");
const chunkSizes = list("chunk", "0"); // 0 = gửi nguyên văn bản cho worker (worker tự chia theo thời lượng)
const only = args.get("only");
const voiceName = args.get("voice") ?? "Adam - Dominant, Firm";
const outDir = path.resolve(args.get("out") ?? fs.mkdtempSync(path.join(os.tmpdir(), "voicengon-bench-")));
const dataDir = path.join(rootDir, "data");
const runtimeDir = path.join(rootDir, "vendor", "omnivoice", "darwin-arm64");
const whisperBinary = path.join(rootDir, "vendor", "whisper", "darwin-arm64", "whisper-transcribe");
const whisperModels = path.join(rootDir, "vendor", "whisper", "models");

const TEXTS = [
  { id: "short", text: "Hôm nay là ngày 21/10/2026, trời nắng đẹp, nhiệt độ khoảng 30°C." },
  {
    id: "medium",
    text: "Sáng sớm, ông Sáu xách chiếc giỏ tre ra chợ, mua sáu quả trứng, vài củ khoai, một ít cá biển và bó rau xanh. Trên đường về, ông ghé thăm bà ngoại, kể chuyện chú bé tên Phúc vượt suối, trèo đèo để cứu một chú chim nhỏ bị mắc kẹt giữa bụi trúc.",
  },
  {
    id: "numbers",
    text: "Cửa hàng mở cửa từ 8h30 đến 21h, giá chỉ 1.500.000đ, giảm 15% cho 20 khách đầu tiên. Gọi ngay 0912345678 để đặt hàng tại TP.HCM.",
  },
  {
    id: "long",
    text: "Ngày xưa, ở một làng nhỏ bên sông, có một ông lão làm nghề đóng thuyền. Mỗi buổi sáng, ông dậy từ lúc gà chưa gáy, nhóm bếp, nấu một nồi cháo nóng rồi mới ra xưởng. Dân làng ai cũng quý ông vì ông hiền lành, làm việc chắc tay và không bao giờ lấy giá cao. Một hôm, có người lạ từ phố về, đặt ông đóng một chiếc thuyền lớn để chở hàng ra biển. Ông nhận lời, nhưng dặn rằng gỗ tốt thì phải chờ, đừng vội. Người lạ cười, bảo rằng thời buổi này thời gian là tiền bạc. Ông lão chỉ lặng lẽ gật đầu. Suốt ba tháng, ông chọn từng tấm ván, phơi từng thanh gỗ dưới nắng. Đến mùa gió chướng, chiếc thuyền hoàn thành, đẹp và vững như một con cá lớn. Khi thuyền hạ thủy, cả làng kéo ra xem, ai cũng trầm trồ. Người lạ im lặng rất lâu, rồi cúi đầu cảm ơn ông lão và hứa năm sau sẽ trở lại.",
  },
];

const voices = JSON.parse(fs.readFileSync(path.join(dataDir, "voices.json"), "utf8"));
const voice = (Array.isArray(voices) ? voices : voices.voices).find((candidate) => candidate.name === voiceName && candidate.mode === "clone");
if (!voice) throw new Error(`Không tìm thấy voice clone "${voiceName}" trong data/voices.json.`);
const refAudio = path.resolve(rootDir, voice.refAudioPath);
fs.mkdirSync(outDir, { recursive: true });

function transcribe(wavPath) {
  const wordsPath = `${wavPath}.words.json`;
  const result = spawnSync(whisperBinary, [
    wavPath, "--model-size", whisperModelName(), "--model-dir", whisperModels, "--language", "vi",
    "--device", "cpu", "--compute-type", "int8", "--beam-size", "5", "--no-vad-filter", "--output-words", wordsPath,
  ], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Whisper lỗi: ${result.stderr}`);
  const payload = JSON.parse(fs.readFileSync(wordsPath, "utf8"));
  const items = Array.isArray(payload) ? payload : payload.words || [];
  return items.map((item) => String(item.word).trim()).join(" ");
}

const worker = spawn(path.join(runtimeDir, "python", "bin", "python3.11"), [path.join(rootDir, "python", "mlx_omnivoice_worker.py")], {
  cwd: runtimeDir,
  env: {
    ...process.env,
    OMNIVOICE_MLX_MODEL: path.join(rootDir, "vendor", "omnivoice", "models", "OmniVoice-bf16"),
    HF_HUB_OFFLINE: "1",
  },
  stdio: ["pipe", "pipe", "inherit"],
});
const pending = new Map();
readline.createInterface({ input: worker.stdout }).on("line", (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.type === "response" && pending.has(message.id)) pending.get(message.id)(message);
});

let requestId = 0;
function request(payload) {
  requestId += 1;
  const id = String(requestId);
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker.stdin.write(`${JSON.stringify({ type: "synthesize", id, ...payload })}\n`);
  });
}

// Worker nạp model ở yêu cầu đầu tiên nên mẫu đầu tiên sẽ gồm cả thời gian nạp (bỏ qua khi tính RTF).
const rows = [];
let warm = false;
for (const textCase of TEXTS.filter((item) => !only || item.id === only)) {
  const text = normalizeVietnameseText(textCase.text);
  for (const chunkSize of chunkSizes) for (const step of steps) for (const temperature of temps) for (const guidanceScale of guidance) for (const seed of seeds) {
    const outputPath = path.join(outDir, `${textCase.id}_s${step}_t${temperature}_g${guidanceScale}_seed${seed}_c${chunkSize}.wav`);
    const started = performance.now();
    const chunks = chunkSize > 0 ? splitSpeechText(text, chunkSize) : [{ text, breakType: "none" }];
    const chunkPaths = [];
    let failed = false;
    for (const [index, chunk] of chunks.entries()) {
      const chunkPath = chunks.length > 1 ? `${outputPath}.part${index}.wav` : outputPath;
      const response = await request({
        mode: "clone", language: "vi", voiceLanguage: "vi", text: chunk.text, refAudio, refText: voice.refText,
        steps: step, positionTemperature: temperature, classTemperature: 0, guidanceScale, seed: seed + index * 104729, speed: 1, outputPath: chunkPath,
      });
      if (!response.ok) { console.error(response.error); failed = true; break; }
      chunkPaths.push(chunkPath);
    }
    if (failed) continue;
    const pauses = chunks.slice(0, -1).map((chunk) => pauseForSpeechBoundary(chunk.breakType, { chunkPauseMs: 180, paragraphPauseMs: 280, clausePauseMs: 120 }));
    const info = chunks.length > 1 ? concatenateWavFiles(chunkPaths, outputPath, { pausesMs: pauses }) : { duration: null };
    const elapsed = (performance.now() - started) / 1000;
    const response = { ok: true, result: { duration: chunks.length > 1 ? info.duration : null } };
    const isColdStart = !warm;
    warm = true;
    const duration = response.result.duration ?? (fs.statSync(outputPath).size - 44) / 48000;
    const hypothesis = transcribe(outputPath);
    // Whisper viết số bằng chữ số, nên chuẩn hoá lại trước khi so sánh với văn bản đã đọc thành chữ.
    const wer = wordErrorRate(text, normalizeVietnameseText(hypothesis));
    rows.push({ cold: isColdStart, chunk: chunkSize, chunks: chunks.length, text: textCase.id, steps: step, temperature, guidance: guidanceScale, seed, duration, seconds: elapsed, rtf: elapsed / duration, wer, hypothesis });
    console.log(`${textCase.id.padEnd(8)} chunk=${chunkSize}(${chunks.length}) steps=${step} temp=${temperature} cfg=${guidanceScale} seed=${seed}  ${duration.toFixed(1)}s  RTF ${(elapsed / duration).toFixed(2)}  WER ${(wer * 100).toFixed(0)}%`);
  }
}
worker.stdin.end();

const groups = new Map();
for (const row of rows.filter((item) => !item.cold)) {
  const key = `chunk=${row.chunk} steps=${row.steps} temp=${row.temperature} cfg=${row.guidance}`;
  const group = groups.get(key) ?? [];
  group.push(row);
  groups.set(key, group);
}
console.log("\nTrung bình theo cấu hình:");
for (const [key, group] of groups) {
  const mean = (field) => group.reduce((sum, row) => sum + row[field], 0) / group.length;
  console.log(`${key.padEnd(28)} RTF ${mean("rtf").toFixed(2)}  WER ${(mean("wer") * 100).toFixed(1)}%  (${group.length} mẫu)`);
}
fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(rows, null, 2));
console.log(`\nKết quả và WAV: ${outDir}`);
