import fs from "node:fs";
import http from "node:http";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const host = "127.0.0.1";
const webPort = Number(process.env.WEB_PORT || process.env.VITE_PORT || 5173);
const apiPort = Number(process.env.PORT || 8787);
const webUrl = `http://${host}:${webPort}`;
const workspaceUrl = `${webUrl}/app/text-to-speech`;
const children = [];
let shuttingDown = false;

function startChild(label, command, args, { required = true, env = process.env } = {}) {
  const child = spawn(command, args, {
    cwd: projectDirectory,
    env,
    stdio: "inherit",
  });
  children.push(child);
  child.once("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(`[${label}] stopped (${signal || `exit ${code ?? 0}`})`);
      if (required) shutdown(code || 1);
    }
  });
  child.once("error", (error) => {
    if (!shuttingDown) {
      console.error(`[${label}] failed: ${error.message}`);
      if (required) shutdown(1);
    }
  });
  return child;
}

function probePort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (ready) => {
      socket.destroy();
      resolve(ready);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.setTimeout(500, () => finish(false));
  });
}

function probeVoiceNgonApi(port) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ready) => {
      if (settled) return;
      settled = true;
      resolve(ready);
    };
    const request = http.get({
      host,
      port,
      path: "/api/health",
      headers: { Accept: "application/json" },
    }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.once("end", () => {
        if (response.statusCode !== 200) {
          finish(false);
          return;
        }
        try {
          const payload = JSON.parse(body);
          finish(payload?.name === "VoiceNgon" && payload?.api === "ready");
        } catch {
          finish(false);
        }
      });
    });
    request.setTimeout(500, () => {
      request.destroy();
      finish(false);
    });
    request.once("error", () => finish(false));
  });
}

async function waitForPort(port, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await probePort(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function waitForVoiceNgonApi(port, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await probeVoiceNgonApi(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

function openUrl(url) {
  if (process.platform === "darwin") {
    const appMode = spawn("open", ["-na", "Google Chrome", "--args", `--app=${url}`], { stdio: "ignore" });
    let fallbackUsed = false;
    const fallback = () => {
      if (fallbackUsed) return;
      fallbackUsed = true;
      spawn("open", [url], { stdio: "ignore" }).unref();
    };
    appMode.once("error", fallback);
    appMode.once("exit", (code) => {
      if (code) fallback();
    });
    appMode.unref();
    return;
  }
  spawn("xdg-open", [url], { stdio: "ignore" }).unref();
}

function resolveElectronCommand() {
  const candidates = [
    path.join(projectDirectory, "node_modules", ".bin", "electron"),
    path.join(projectDirectory, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron"),
    path.join(projectDirectory, "node_modules", "electron", "dist", "electron"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function openVoiceNgon(url) {
  const electronCommand = resolveElectronCommand();
  const electronEntry = path.join(projectDirectory, "electron", "voice-ngon.cjs");
  if (electronCommand && fs.existsSync(electronEntry)) {
    startChild("voice-ngon", electronCommand, [electronEntry], {
      required: false,
      env: {
        ...process.env,
        RUNTIME_WORKSPACE_URL: url,
      },
    });
    console.log("Mở VoiceNgon trực tiếp bằng cửa sổ Electron...");
    return;
  }

  console.warn("Chưa có Electron; mở VoiceNgon bằng Chrome App Mode.");
  openUrl(url);
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(exitCode), 250).unref();
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

startChild("api", process.execPath, ["--watch", "server/index.js"]);
startChild("web", process.execPath, [path.join(projectDirectory, "node_modules/vite/bin/vite.js")]);

console.log(`
VoiceNgon local mode
  Workspace:       ${workspaceUrl}
  API:             http://${host}:${apiPort}
`);

const [webReady, apiReady] = await Promise.all([
  waitForPort(webPort),
  waitForVoiceNgonApi(apiPort),
]);
if (!webReady || !apiReady) {
  console.error("Không thể chờ đủ Web UI và API local khởi động.");
  shutdown(1);
} else {
  openVoiceNgon(workspaceUrl);
}
