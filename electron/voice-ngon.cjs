const { app, BrowserWindow, dialog } = require("electron");
const { fork } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");

app.setName("VoiceNgon");

const apiPort = Number(process.env.PORT || 8787);
const appIconPath = path.join(__dirname, "../assets/voice-ngon-icon.png");
const windowIconPath = appIconPath;
const workspaceUrl = process.env.RUNTIME_WORKSPACE_URL
  || (app.isPackaged ? `http://127.0.0.1:${apiPort}/app/text-to-speech` : "http://127.0.0.1:5173/app/text-to-speech");
const NORMAL_WINDOW_WIDTH = 1440;
const NORMAL_WINDOW_HEIGHT = 980;
let workspaceWindow;
let apiProcess;
let normalWindowBounds;

function probeVoiceNgonApi(port) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ready) => {
      if (settled) return;
      settled = true;
      resolve(ready);
    };
    const request = http.get({
      host: "127.0.0.1",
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

async function waitForPort(port, child, timeoutMs = 120000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      throw new Error(`Local API dừng sớm (exit ${child.exitCode}).`);
    }
    if (await probeVoiceNgonApi(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Local API không khởi động trong ${Math.round(timeoutMs / 1000)} giây.`);
}

function startPackagedApi() {
  if (!app.isPackaged) return Promise.resolve();

  const appRoot = app.getAppPath();
  const runtimeRoot = appRoot.endsWith(".asar") ? `${appRoot}.unpacked` : appRoot;
  const serverEntry = path.join(runtimeRoot, "server", "index.js");
  const runtimeDir = path.join(process.resourcesPath, "runtime");
  const dataDir = path.join(app.getPath("userData"), "data");
  const seedDataDir = path.join(process.resourcesPath, "seed-data");
  apiProcess = fork(serverEntry, [], {
    cwd: runtimeRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      HOST: "127.0.0.1",
      PORT: String(apiPort),
      RUNTIME_PRELOAD_SPEECH: "true",
      VOICE_NGON_PACKAGED: app.isPackaged ? "true" : "false",
      VOICE_NGON_APP_ROOT: appRoot,
      VOICE_NGON_DATA_DIR: dataDir,
      VOICE_NGON_DATA_SEED_DIR: seedDataDir,
      VOICE_NGON_RESOURCE_MANIFEST: path.join(process.resourcesPath, "resource-manifest.json"),
      VOICE_NGON_RESOURCE_OVERLAY_DIR: path.join(app.getPath("userData"), "resource-overlay"),
      VOICE_NGON_RUNTIME_DIR: runtimeDir,
      OMNIVOICE_REQUIRE_BUNDLED: "true",
      WHISPER_REQUIRE_BUNDLED: "true",
    },
    silent: true,
  });

  apiProcess.stdout?.on("data", (chunk) => process.stdout.write(`[VoiceNgon API] ${chunk}`));
  apiProcess.stderr?.on("data", (chunk) => process.stderr.write(`[VoiceNgon API] ${chunk}`));
  apiProcess.once("error", (error) => console.error(`VoiceNgon API error: ${error.message}`));
  return waitForPort(apiPort, apiProcess);
}

function createWorkspaceWindow() {
  workspaceWindow = new BrowserWindow({
    backgroundColor: "#ffffff",
    height: NORMAL_WINDOW_HEIGHT,
    icon: windowIconPath,
    maximizable: false,
    minHeight: NORMAL_WINDOW_HEIGHT,
    minWidth: NORMAL_WINDOW_WIDTH,
    // Full screen must be able to grow beyond the normal window size. Manual
    // resizing is blocked below so the normal mode remains one fixed size.
    resizable: true,
    show: false,
    title: "VoiceNgon",
    fullscreenable: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    width: NORMAL_WINDOW_WIDTH,
  });

  const restoreNormalWindow = () => {
    if (!workspaceWindow || workspaceWindow.isFullScreen()) return;
    const bounds = normalWindowBounds || workspaceWindow.getBounds();
    workspaceWindow.setBounds({
      ...bounds,
      width: NORMAL_WINDOW_WIDTH,
      height: NORMAL_WINDOW_HEIGHT,
    });
  };

  workspaceWindow.once("ready-to-show", () => {
    normalWindowBounds = workspaceWindow.getBounds();
    workspaceWindow.show();
  });
  workspaceWindow.on("will-resize", (event) => {
    // Keep the normal window fixed at 1440x980 while allowing the native
    // full-screen transition to resize the content to the display bounds.
    if (!workspaceWindow.isFullScreen()) event.preventDefault();
  });
  workspaceWindow.on("leave-full-screen", restoreNormalWindow);
  workspaceWindow.on("unmaximize", restoreNormalWindow);
  workspaceWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    console.error(`VoiceNgon không tải được (${errorCode}): ${errorDescription}`);
  });
  workspaceWindow.on("closed", () => {
    workspaceWindow = null;
  });
  void workspaceWindow.loadURL(workspaceUrl);
}

app.whenReady().then(async () => {
  try {
    if (process.platform === "darwin" && app.dock?.setIcon) app.dock.setIcon(appIconPath);
    await startPackagedApi();
  } catch (error) {
    console.error(`VoiceNgon không khởi động được Local API: ${error.stack || error.message}`);
    dialog.showErrorBox("VoiceNgon không thể khởi động", error.message);
    app.quit();
    return;
  }

  createWorkspaceWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWorkspaceWindow();
  });
});

app.on("before-quit", () => {
  if (apiProcess && !apiProcess.killed) apiProcess.kill("SIGTERM");
  apiProcess = null;
});

app.on("window-all-closed", () => {
  app.quit();
});
