#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import os from "node:os";

import "dotenv/config";
import { detectHardwareProfile } from "../server/hardware.js";
import { resolveOmniVoiceRuntime, resolvePython } from "../server/omnivoice-service.js";
import { getRootDir } from "../server/app-paths.js";

const rootDir = getRootDir();

function probePython(python) {
  const code = String.raw`
import importlib.util
import json
import platform
import sys

def module_version(name):
    try:
        module = __import__(name)
        return getattr(module, "__version__", None)
    except Exception:
        return None

result = {
    "executable": sys.executable,
    "version": platform.python_version(),
    "arch": platform.machine(),
    "packages": {
        name: {
            "installed": importlib.util.find_spec(name) is not None,
            "version": module_version(name),
        }
        for name in ("mlx", "mlx_audio")
    },
}
try:
    import mlx.core as mx
    result["mlx"] = {"version": getattr(mx, "__version__", None)}
except Exception as error:
    result["mlxError"] = str(error)

print(json.dumps(result, ensure_ascii=False))
`;
  try {
    return JSON.parse(execFileSync(python, ["-c", code], {
      cwd: rootDir,
      encoding: "utf8",
      timeout: 10_000,
      stdio: ["ignore", "pipe", "pipe"],
    }));
  } catch (error) {
    return {
      executable: python,
      error: error.stderr?.toString().trim() || error.message,
    };
  }
}

function safeEnv() {
  const names = [
    "OMNIVOICE_MLX_MODEL",
    "OMNIVOICE_PYTHON",
    "WHISPER_COMPUTE_TYPE",
    "WHISPER_CPU_THREADS",
  ];
  return Object.fromEntries(names.map((name) => [name, process.env[name] || null]));
}

const runtime = resolveOmniVoiceRuntime(rootDir);
const python = resolvePython(rootDir);
const hardware = detectHardwareProfile({ refresh: true });
const report = {
  generatedAt: new Date().toISOString(),
  node: {
    version: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuModel: os.cpus()[0]?.model || null,
    cpuCount: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
  },
  environment: safeEnv(),
  runtime: {
    backend: "mlx",
    worker: runtime.command,
    workerArgs: runtime.args,
    model: runtime.modelPath,
    bundled: runtime.bundled,
    available: runtime.available,
  },
  hardware,
  python: probePython(python),
};

console.log(JSON.stringify(report, null, 2));
