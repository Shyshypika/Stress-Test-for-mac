const { app, BrowserWindow, ipcMain } = require("electron");
const { execFile } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

let mainWindow;
let activeWorkers = [];
let currentRun = 0;
let running = false;
let diskCleanupPending = false;
let diskCleanupPromise = Promise.resolve();
let allowQuit = false;
let thermalTimer;
let metricsTimer;
let memoryTimer;
let thermalReadPending = false;
let memoryStatsPromise;
let availableMemoryMegabytes = os.freemem() / 1024 / 1024;
let thermalState = {
  state: "checking",
  detail: "",
  cpuTemperatureF: null,
  temperatureDetail: "Waiting for a sensor reading."
};

function getMaxMemoryMegabytes() {
  const megabytesPerGigabyte = 1024 * 1024;
  const totalMegabytes = os.totalmem() / megabytesPerGigabyte;
  const reserveMegabytes = Math.max(2048, totalMegabytes * 0.15);
  const safeLimit = Math.min(
    totalMegabytes * 0.75,
    availableMemoryMegabytes * 0.8,
    availableMemoryMegabytes - reserveMegabytes
  );
  return Math.max(0, Math.floor(safeLimit / 128) * 128);
}

function refreshAvailableMemory() {
  if (memoryStatsPromise) return memoryStatsPromise;
  memoryStatsPromise = new Promise((resolve, reject) => {
    execFile("vm_stat", [], { timeout: 2000, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }

      const pageSizeMatch = stdout.match(/page size of\s+(\d+)\s+bytes/i);
      const pageCount = (name) => {
        const match = stdout.match(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.?$`, "m"));
        return match ? Number(match[1]) : null;
      };
      const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : null;
      const freePages = pageCount("free");
      const inactivePages = pageCount("inactive");
      const speculativePages = pageCount("speculative");
      if (![pageSize, freePages, inactivePages, speculativePages].every(Number.isFinite)) {
        reject(new Error("macOS returned unrecognized virtual-memory statistics."));
        return;
      }

      const reclaimableBytes = (freePages + inactivePages + speculativePages) * pageSize;
      availableMemoryMegabytes = Math.floor(Math.min(os.totalmem(), reclaimableBytes) / 1024 / 1024);
      resolve(availableMemoryMegabytes);
    });
  }).finally(() => {
    memoryStatsPromise = undefined;
  });
  return memoryStatsPromise;
}

function cpuTimeSnapshot() {
  return os.cpus().reduce((snapshot, cpu) => {
    for (const [mode, time] of Object.entries(cpu.times)) {
      snapshot.total += time;
      if (mode === "idle") snapshot.idle += time;
    }
    return snapshot;
  }, { total: 0, idle: 0 });
}

let previousCpuTimes = cpuTimeSnapshot();

function sendSystemMetrics() {
  const currentCpuTimes = cpuTimeSnapshot();
  const totalDelta = currentCpuTimes.total - previousCpuTimes.total;
  const idleDelta = currentCpuTimes.idle - previousCpuTimes.idle;
  previousCpuTimes = currentCpuTimes;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const totalMemory = os.totalmem();
  mainWindow.webContents.send("system-metrics", {
    cpuPercent: totalDelta > 0 ? Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)) : 0,
    memoryPercent: (1 - availableMemoryMegabytes * 1024 * 1024 / totalMemory) * 100,
    availableMemoryMegabytes,
    maxMemoryMegabytes: getMaxMemoryMegabytes()
  });
}

function readThermalState() {
  if (thermalReadPending) return;
  thermalReadPending = true;
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, "thermal-state")
    : path.join(__dirname, "native", "thermal-state");
  execFile(helperPath, [], { timeout: 2000, encoding: "utf8" }, (error, stdout, stderr) => {
    thermalReadPending = false;
    let updatedState;
    if (error) {
      const message = stderr.trim() || error.message;
      updatedState = {
        state: "unavailable",
        detail: message,
        cpuTemperatureF: null,
        temperatureDetail: `CPU temperature unavailable: ${message}`
      };
    } else {
      try {
        const reading = JSON.parse(stdout);
        const validStates = ["nominal", "fair", "serious", "critical", "unknown"];
        if (!validStates.includes(reading.thermalState)) {
          throw new Error("The thermal helper returned an unrecognized state.");
        }
        const temperature = reading.cpuTemperatureF;
        const hasTemperature = Number.isFinite(temperature) && temperature >= -4 && temperature <= 302;
        updatedState = {
          state: reading.thermalState,
          detail: "",
          cpuTemperatureF: hasTemperature ? temperature : null,
          temperatureDetail: hasTemperature
            ? "Sensor reading in Fahrenheit; availability varies by Mac."
            : "No compatible CPU temperature sensor was found."
        };
      } catch (parseError) {
        updatedState = {
          state: "unavailable",
          detail: parseError.message,
          cpuTemperatureF: null,
          temperatureDetail: `CPU temperature unavailable: ${parseError.message}`
        };
      }
    }
    thermalState = updatedState;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("thermal-status", thermalState);
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 580,
    height: 920,
    minWidth: 520,
    minHeight: 690,
    title: "Mac Stress Test",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile("index.html");
}

function sendStatus(status, detail = "") {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("test-status", { status, detail });
  }
}

function finishRun(run, status, detail = "") {
  if (run !== currentRun || !running) return;
  running = false;
  activeWorkers = [];
  sendStatus(status, detail);
}

function stopRun(status = "Stopped", detail = "") {
  if (!running) return diskCleanupPromise;
  const workers = activeWorkers;
  currentRun += 1;
  running = false;
  activeWorkers = [];
  const diskWorkers = workers.filter((worker) => worker.stressMode === "disk" && worker.threadId !== -1);
  const diskExits = diskWorkers.map((worker) => new Promise((resolve) => worker.once("exit", resolve)));
  for (const worker of workers) {
    if (worker.stressMode === "disk") {
      worker.postMessage({ type: "stop" });
    } else {
      worker.terminate();
    }
  }
  if (diskExits.length > 0) {
    diskCleanupPending = true;
    diskCleanupPromise = Promise.all(diskExits).finally(() => {
      diskCleanupPending = false;
    });
  }
  sendStatus(status, detail);
  return diskCleanupPromise;
}

function startRun(settings) {
  if (running || diskCleanupPending) throw new Error("A test is running or cleaning up.");

  const { tests, durationSeconds, memoryMegabytes } = settings ?? {};
  const validTests = new Set(["cpu", "memory", "disk"]);
  if (!Array.isArray(tests) || tests.length === 0 || tests.some((test) => !validTests.has(test))
    || new Set(tests).size !== tests.length) {
    throw new Error("Choose one or more valid non-GPU tests.");
  }
  if (!Number.isInteger(durationSeconds) || durationSeconds < 10 || durationSeconds > 300) {
    throw new Error("Duration must be between 10 and 300 seconds.");
  }
  const maxMemoryMegabytes = getMaxMemoryMegabytes();
  if (tests.includes("memory")) {
    if (maxMemoryMegabytes < 128) {
      throw new Error("There is not enough free memory for the safety reserve.");
    }
    if (!Number.isInteger(memoryMegabytes) || memoryMegabytes < 128 || memoryMegabytes > maxMemoryMegabytes) {
      throw new Error(`Memory allocation must be between 128 and ${maxMemoryMegabytes} MB to preserve system memory.`);
    }
  }

  const workerModes = [];
  if (tests.includes("cpu")) {
    const cpuCount = Math.max(1, os.availableParallelism?.() ?? os.cpus().length);
    for (let index = 0; index < cpuCount; index += 1) workerModes.push("cpu");
  }
  if (tests.includes("memory")) workerModes.push("memory");
  if (tests.includes("disk")) workerModes.push("disk");

  const run = ++currentRun;
  running = true;
  let completionDetail = "";
  activeWorkers = workerModes.map((mode) => {
    const worker = new Worker(path.join(__dirname, "stress-worker.js"), {
      workerData: { mode, durationSeconds, memoryMegabytes }
    });
    worker.stressMode = mode;
    return worker;
  });
  const cpuWorkerCount = workerModes.filter((mode) => mode === "cpu").length;
  sendStatus("Running", `Running ${tests.join(", ")} together; using ${cpuWorkerCount} CPU worker(s).`);

  for (const worker of activeWorkers) {
    worker.on("message", (message) => {
      if (message.type === "disk-result") completionDetail = message.detail;
    });
    worker.on("error", (error) => {
      if (run !== currentRun || !running) return;
      stopRun("Error", error.message);
    });
    worker.on("exit", (code) => {
      if (run !== currentRun || !running) return;
      if (code !== 0) {
        stopRun("Error", `A workload worker exited with code ${code}.`);
        return;
      }
      if (activeWorkers.every((activeWorker) => activeWorker.threadId === -1)) {
        finishRun(run, "Complete", completionDetail);
      }
    });
  }
}

ipcMain.handle("system-info", async () => {
  await refreshAvailableMemory();
  return {
    logicalCores: Math.max(1, os.availableParallelism?.() ?? os.cpus().length),
    totalMemoryMegabytes: Math.floor(os.totalmem() / 1024 / 1024),
    maxMemoryMegabytes: getMaxMemoryMegabytes(),
    thermalState
  };
});

ipcMain.handle("start-test", (_event, settings) => startRun(settings));
ipcMain.handle("stop-test", () => stopRun());

app.whenReady().then(() => {
  createWindow();
  void refreshAvailableMemory().catch((error) => {
    console.error(`Could not read available memory from macOS: ${error.message}`);
  });
  readThermalState();
  thermalTimer = setInterval(readThermalState, 3000);
  sendSystemMetrics();
  metricsTimer = setInterval(sendSystemMetrics, 1000);
  memoryTimer = setInterval(() => {
    void refreshAvailableMemory().catch((error) => {
      console.error(`Could not refresh available memory from macOS: ${error.message}`);
    });
  }, 3000);
});
app.on("before-quit", (event) => {
  clearInterval(thermalTimer);
  clearInterval(metricsTimer);
  clearInterval(memoryTimer);
  if (allowQuit) return;
  if (running || diskCleanupPending) {
    event.preventDefault();
    allowQuit = true;
    const cleanup = running ? stopRun() : diskCleanupPromise;
    cleanup.then(() => app.quit());
  } else {
    stopRun();
  }
});
app.on("window-all-closed", () => app.quit());
