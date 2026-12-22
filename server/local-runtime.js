import os from "node:os";
import { execFile } from "node:child_process";
import net from "node:net";
import { promisify } from "node:util";

import { detectHardwareProfile } from "./hardware.js";
import { getResourceManager } from "./resource-manager.js";

const execFileAsync = promisify(execFile);
export class RuntimeFeatureDisabledError extends Error {
  constructor(featureLabel) {
    super(`${featureLabel} đang được tắt trong Local Runtime. Hãy bật lại model rồi thử lại.`);
    this.name = "RuntimeFeatureDisabledError";
    this.code = "runtime_model_disabled";
    this.status = 409;
  }
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function numberOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseProcessTable(stdout) {
  return String(stdout || "")
    .split(/\r?\n/u)
    .map((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+([0-9.]+)\s+(\d+)/u);
      if (!match) return null;
      return {
        pid: Number(match[1]),
        ppid: Number(match[2]),
        cpuPercent: numberOrNull(match[3]) ?? 0,
        memoryBytes: Number(match[4]) * 1024,
      };
    })
    .filter(Boolean);
}

async function readProcessTable() {
  try {
    const { stdout } = await execFileAsync("ps", ["-axo", "pid=,ppid=,pcpu=,rss="], {
      maxBuffer: 2 * 1024 * 1024,
    });
    return parseProcessTable(stdout);
  } catch {
    return [];
  }
}

function processTree(rows, rootPid) {
  const childrenByParent = new Map();
  for (const row of rows) {
    const children = childrenByParent.get(row.ppid) || [];
    children.push(row);
    childrenByParent.set(row.ppid, children);
  }

  const result = [];
  const queue = [rootPid];
  const visited = new Set();
  while (queue.length) {
    const pid = queue.shift();
    if (visited.has(pid)) continue;
    visited.add(pid);
    const current = rows.find((row) => row.pid === pid);
    if (current) result.push(current);
    for (const child of childrenByParent.get(pid) || []) queue.push(child.pid);
  }
  return result;
}

async function readGpuStats() {
  try {
    const { stdout } = await execFileAsync("ioreg", ["-r", "-d", "1", "-c", "IOAccelerator", "-w", "0"], {
      maxBuffer: 4 * 1024 * 1024,
    });
    const utilization = numberOrNull(stdout.match(/"Device Utilization %"\s*=\s*([0-9.]+)/u)?.[1]);
    const rendererUtilization = numberOrNull(stdout.match(/"Renderer Utilization %"\s*=\s*([0-9.]+)/u)?.[1]);
    const memoryBytes = numberOrNull(stdout.match(/"In use system memory"\s*=\s*(\d+)/u)?.[1]);
    const model = stdout.match(/"model"\s*=\s*"([^"]+)"/u)?.[1] || null;
    if (utilization !== null || rendererUtilization !== null) {
      return {
        available: true,
        utilizationPercent: utilization === null ? rendererUtilization : clamp(utilization, 0, 100),
        rendererUtilizationPercent: rendererUtilization === null ? null : clamp(rendererUtilization, 0, 100),
        memoryBytes,
        model,
        scope: "system",
        source: "macOS ioreg",
      };
    }
  } catch {
    // ioreg có thể không trả số liệu GPU trong một số phiên bản macOS.
  }

  return {
    available: false,
    utilizationPercent: null,
    rendererUtilizationPercent: null,
    memoryBytes: null,
    model: null,
    scope: "system",
    source: null,
    message: "Hệ điều hành không cung cấp số liệu GPU cho tiến trình local này.",
  };
}

async function readResourceUsage() {
  const [processRows, gpu] = await Promise.all([readProcessTable(), readGpuStats()]);
  const appProcesses = processTree(processRows, process.pid);
  const fallbackMemory = process.memoryUsage().rss;
  const appMemoryBytes = appProcesses.reduce((total, row) => total + row.memoryBytes, 0) || fallbackMemory;
  const appCpuPercent = appProcesses.length
    ? appProcesses.reduce((total, row) => total + (row.cpuPercent || 0), 0)
    : null;
  const totalMemoryBytes = os.totalmem();
  const freeMemoryBytes = os.freemem();

  return {
    app: {
      pid: process.pid,
      processCount: appProcesses.length || 1,
      memoryBytes: appMemoryBytes,
      memoryPercent: totalMemoryBytes ? (appMemoryBytes / totalMemoryBytes) * 100 : null,
      cpuPercent: appCpuPercent,
    },
    system: {
      totalMemoryBytes,
      freeMemoryBytes,
      usedMemoryBytes: Math.max(0, totalMemoryBytes - freeMemoryBytes),
      usedMemoryPercent: totalMemoryBytes ? ((totalMemoryBytes - freeMemoryBytes) / totalMemoryBytes) * 100 : null,
      cpuCount: os.cpus().length,
    },
    gpu,
    processes: appProcesses,
  };
}

function probePort(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(450, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function statusWithRuntimeFields(definition, baseStatus, enabled, processRows) {
  const status = baseStatus || {};
  const process = status.pid
    ? processRows.find((row) => row.pid === Number(status.pid))
    : null;
  const loaded = definition.kind === "external-api"
    ? Boolean(status.loaded)
    : Boolean(status.ready || status.loaded);
  return {
    ...status,
    id: definition.id,
    label: definition.label,
    description: definition.description,
    control: definition.control,
    kind: definition.kind,
    port: definition.port ?? null,
    enabled,
    active: enabled,
    ready: enabled && Boolean(status.ready || loaded),
    loaded,
    state: enabled ? status.state || "idle" : "disabled",
    memoryBytes: process?.memoryBytes ?? status.memoryBytes ?? null,
    cpuPercent: process?.cpuPercent ?? null,
  };
}

export class LocalRuntimeController {
  constructor({ apiPort, host, webPort, services, rootDir }) {
    this.apiPort = Number(apiPort) || 8787;
    this.host = host || "127.0.0.1";
    this.webPort = Number(webPort) || 5173;
    this.services = services;
    this.resourceManager = getResourceManager(rootDir);
    this.definitions = [
      {
        id: "speech",
        label: "Voice synthesis",
        description: "OmniVoice · tạo voice và voice clone",
        kind: "python-worker",
        control: "worker",
        service: services.speech,
      },
    ];
    this.enabled = Object.fromEntries(this.definitions.map((definition) => [definition.id, true]));
  }

  definition(id) {
    return this.definitions.find((definition) => definition.id === id) || null;
  }

  isEnabled(id) {
    return Boolean(this.enabled[id]);
  }

  assertEnabled(id) {
    const definition = this.definition(id);
    if (!definition) throw new Error(`Unknown runtime feature: ${id}`);
    if (!this.isEnabled(id)) throw new RuntimeFeatureDisabledError(definition.label);
  }

  async setEnabled(id, enabled) {
    const definition = this.definition(id);
    if (!definition) {
      const error = new Error(`Không tìm thấy model runtime: ${id}.`);
      error.code = "runtime_model_not_found";
      error.status = 404;
      throw error;
    }

    const nextEnabled = Boolean(enabled);
    this.enabled[id] = nextEnabled;
    if (nextEnabled) {
      definition.service?.start?.();
    } else {
      definition.service?.shutdown?.();
    }
    return this.snapshot();
  }

  async reset() {
    for (const definition of this.definitions) {
      this.enabled[definition.id] = true;
      definition.service?.start?.();
    }
    return this.snapshot();
  }

  async portStatuses() {
    const entries = [
      {
        id: "web",
        label: "Web UI",
        port: this.webPort,
        host: this.host,
        role: "Vite dev server",
        url: `http://${this.host}:${this.webPort}`,
      },
      {
        id: "api",
        label: "Local API",
        port: this.apiPort,
        host: this.host,
        role: "Express + workers",
        url: `http://${this.host}:${this.apiPort}`,
      },
    ];
    const states = await Promise.all(entries.map((entry) => (
      entry.id === "api" ? true : probePort(entry.host, entry.port)
    )));
    return entries.map((entry, index) => ({
      ...entry,
      state: states[index] ? "online" : "offline",
    }));
  }

  async snapshot() {
    const [resources, ports] = await Promise.all([readResourceUsage(), this.portStatuses()]);
    const serviceEntries = await Promise.all(this.definitions.map(async (definition) => {
      let baseStatus;
      baseStatus = definition.service?.status?.() || {};
      const status = {
        ...baseStatus,
        ...(definition.service?.worker?.pid ? { pid: definition.service.worker.pid } : {}),
      };
      return statusWithRuntimeFields(definition, status, this.isEnabled(definition.id), resources.processes);
    }));

    return {
      name: "VoiceNgon Local Runtime",
      mode: "local",
      host: this.host,
      api: {
        port: this.apiPort,
        url: `http://${this.host}:${this.apiPort}`,
        state: "online",
      },
      defaults: "all-enabled",
      services: serviceEntries,
      ports,
      resources: {
        app: resources.app,
        system: resources.system,
        gpu: resources.gpu,
      },
      hardware: detectHardwareProfile(),
      resourceIntegrity: this.resourceManager.status(),
      updatedAt: new Date().toISOString(),
    };
  }
}
