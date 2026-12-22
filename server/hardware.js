import os from "node:os";
import { execFileSync } from "node:child_process";

import { buildAccelerationPlan } from "./acceleration-policy.js";

let cachedProfile = null;
let cachedAt = 0;

function sysctlInteger(name) {
  if (process.platform !== "darwin") return null;
  try {
    const output = execFileSync("sysctl", ["-n", name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 500,
    });
    const value = Number.parseInt(String(output).trim(), 10);
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function sysctlText(name) {
  if (process.platform !== "darwin") return null;
  try {
    return execFileSync("sysctl", ["-n", name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 500,
    }).trim() || null;
  } catch {
    return null;
  }
}

// Tổng số lõi không phải Efficiency. M1 Pro: Performance 8 + Efficiency 2 → 8;
// M5 Pro: Super 6 + Performance 12 → 18 (không có lõi Efficiency).
function nonEfficiencyCores() {
  const levels = sysctlInteger("hw.nperflevels");
  if (!levels) return sysctlInteger("hw.perflevel0.physicalcpu");
  let total = 0;
  for (let level = 0; level < levels; level += 1) {
    if (/efficiency/iu.test(sysctlText(`hw.perflevel${level}.name`) || "")) continue;
    total += sysctlInteger(`hw.perflevel${level}.physicalcpu`) || 0;
  }
  return total || sysctlInteger("hw.perflevel0.physicalcpu");
}

export function detectHardwareProfile({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && cachedProfile && now - cachedAt < 30_000) return cachedProfile;

  const platform = process.platform;
  const arch = process.arch;
  const totalMemoryBytes = os.totalmem();
  const cpuCount = os.cpus().length;
  const performanceCores = nonEfficiencyCores();
  const acceleration = buildAccelerationPlan({
    platform,
    arch,
    cpuCount,
    performanceCores,
  });

  cachedProfile = {
    platform,
    arch,
    osRelease: os.release(),
    cpuModel: os.cpus()[0]?.model || null,
    cpuCount,
    performanceCores,
    totalMemoryBytes,
    recommendations: {
      omnivoiceDevice: acceleration.omnivoice.device,
      omnivoiceDtype: acceleration.omnivoice.dtype,
      whisperBackend: acceleration.whisper.backend,
      whisperDevice: acceleration.whisper.device,
      whisperComputeType: acceleration.whisper.computeType,
      whisperCpuThreads: acceleration.whisper.cpuThreads,
    },
    acceleration,
    detectedAt: new Date().toISOString(),
  };
  cachedAt = now;
  return cachedProfile;
}

export function recommendedWhisperSettings() {
  const profile = detectHardwareProfile();
  return {
    device: profile.recommendations.whisperDevice,
    computeType: profile.recommendations.whisperComputeType,
    cpuThreads: profile.recommendations.whisperCpuThreads,
    backend: profile.recommendations.whisperBackend,
  };
}
