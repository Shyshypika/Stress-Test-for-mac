const workloadCheckboxes = [...document.querySelectorAll('input[name="workload"]')];
const duration = document.getElementById("duration");
const durationValue = document.getElementById("duration-value");
const workloadHelp = document.getElementById("workload-help");
const memorySetting = document.getElementById("memory-setting");
const memory = document.getElementById("memory");
const memoryValue = document.getElementById("memory-value");
const memoryLimit = document.getElementById("memory-limit");
const runButton = document.getElementById("run-button");
const statusText = document.getElementById("status-text");
const statusDetail = document.getElementById("status-detail");
const statusIndicator = document.getElementById("status-indicator");
const thermalIndicator = document.getElementById("thermal-indicator");
const thermalStateText = document.getElementById("thermal-state");
const thermalDetail = document.getElementById("thermal-detail");
const cpuTemperature = document.getElementById("cpu-temperature");
const temperatureDetail = document.getElementById("temperature-detail");
const gpuMetrics = document.getElementById("gpu-metrics");
const gpuFps = document.getElementById("gpu-fps");
const gpuAverageFps = document.getElementById("gpu-average-fps");
const gpuCanvas = document.getElementById("gpu-canvas");
const metricsChart = document.getElementById("metrics-chart");
const elapsed = document.getElementById("elapsed");
const progressTrack = document.getElementById("progress-track");
const progressBar = document.getElementById("progress-bar");
const errorMessage = document.getElementById("error-message");

let running = false;
let startTime = 0;
let elapsedTimer;
let gpuTest;
let activeRun;
let memoryCapMegabytes = 128;
const chartHistory = [];
const latestMetrics = {
  cpuPercent: 0,
  memoryPercent: 0,
  cpuTemperatureF: null,
  fps: null
};

function selectedWorkloads() {
  return workloadCheckboxes.filter((checkbox) => checkbox.checked).map((checkbox) => checkbox.value);
}

function setDisabled(disabled) {
  workloadCheckboxes.forEach((checkbox) => {
    checkbox.disabled = disabled || (checkbox.value === "memory" && memoryCapMegabytes < 128);
  });
  duration.disabled = disabled;
  memory.disabled = disabled || memoryCapMegabytes < 128;
}

function applyMemoryLimit(maximum) {
  const memoryWasAvailable = memoryCapMegabytes >= 128;
  memoryCapMegabytes = Math.max(0, Math.floor(Number(maximum) / 128) * 128);
  if (!running) {
    memory.max = String(Math.max(128, memoryCapMegabytes));
    if (memoryCapMegabytes >= 128 && Number(memory.value) > memoryCapMegabytes) {
      memory.value = String(memoryCapMegabytes);
      memoryValue.value = `${memory.value} MB`;
    }
  }
  memoryLimit.textContent = memoryCapMegabytes < 128
    ? "macOS reports too little available RAM for a safe memory test right now."
    : `Up to ${memoryCapMegabytes} MB; keeps 20% of available RAM and the greater of 2 GB or 15% of installed RAM in reserve.`;
  setDisabled(running);
  if (memoryWasAvailable !== (memoryCapMegabytes >= 128)) updateWorkloadOptions();
}

function updateWorkloadOptions() {
  const selected = selectedWorkloads();
  memorySetting.classList.toggle("hidden", !selected.includes("memory"));
  gpuMetrics.classList.add("hidden");
  const help = {
    cpu: "CPU uses all logical cores.",
    memory: "Allocates and repeatedly touches the selected amount of memory.",
    gpu: "Runs a bounded WebGL shader workload and tracks FPS.",
    disk: "Writes and reads up to 128 MB in a temporary file, then removes it."
  };
  const selectedHelp = selected.length
    ? selected.map((workload) => help[workload]).join(" ")
    : "Select one or more tests. Selected tests run together.";
  workloadHelp.textContent = memoryCapMegabytes < 128
    ? `${selectedHelp} Memory testing is temporarily unavailable; macOS reports too little available RAM.`
    : selectedHelp;
  runButton.disabled = selected.length === 0 && !running;
}

function updateElapsed() {
  const seconds = Math.min(Math.floor((Date.now() - startTime) / 1000), Number(duration.value));
  elapsed.textContent = `Elapsed ${seconds}s`;
  progressBar.style.width = `${Math.min(seconds / Number(duration.value) * 100, 100)}%`;
}

function renderStatus({ status, detail = "" }) {
  const wasRunning = running;
  running = status === "Running" || status === "Stopping";
  setDisabled(running);
  runButton.textContent = running ? "Stop Tests" : "Start Tests";
  runButton.classList.toggle("stop", running);
  runButton.disabled = !running && selectedWorkloads().length === 0;
  statusText.textContent = status;
  statusDetail.textContent = detail || "Selected tests stop automatically when the timer ends.";
  statusIndicator.classList.toggle("active", status === "Running");
  statusIndicator.classList.toggle("error-indicator", status === "Error");
  progressTrack.classList.toggle("hidden", !running);
  errorMessage.classList.toggle("hidden", status !== "Error");
  errorMessage.textContent = status === "Error" ? detail : "";
  if (status === "Running") {
    if (!wasRunning) {
      startTime = Date.now();
      clearInterval(elapsedTimer);
      elapsedTimer = setInterval(updateElapsed, 500);
    }
    updateElapsed();
  } else {
    clearInterval(elapsedTimer);
    if (status === "Complete") {
      const seconds = Math.min(Math.floor((Date.now() - startTime) / 1000), Number(duration.value));
      elapsed.textContent = `Completed in ${seconds}s`;
      progressBar.style.width = "100%";
    } else {
      elapsed.textContent = "";
      progressBar.style.width = "0%";
    }
    applyMemoryLimit(memoryCapMegabytes);
  }
}

function showThermalState(payload) {
  const labels = {
    checking: "Checking…",
    nominal: "Normal",
    fair: "Fair",
    serious: "Serious",
    critical: "Critical",
    unknown: "Unknown",
    unavailable: "Unavailable"
  };
  thermalStateText.textContent = labels[payload.state] ?? "Unknown";
  thermalIndicator.className = `thermal-indicator ${payload.state}`;
  cpuTemperature.textContent = Number.isFinite(payload.cpuTemperatureF)
    ? `${payload.cpuTemperatureF.toFixed(1)}°F`
    : "Unavailable";
  temperatureDetail.textContent = payload.temperatureDetail;
  latestMetrics.cpuTemperatureF = Number.isFinite(payload.cpuTemperatureF) ? payload.cpuTemperatureF : null;
  drawMetricsChart();

  if (payload.state === "serious" || payload.state === "critical") {
    thermalDetail.textContent = "High thermal pressure. The test stops automatically; let your Mac cool.";
  } else if (payload.state === "unavailable") {
    thermalDetail.textContent = `Thermal status unavailable: ${payload.detail}`;
  } else {
    thermalDetail.textContent = "Thermal state comes from macOS.";
  }
  if ((payload.state === "serious" || payload.state === "critical")
    && activeRun && !activeRun.stopRequested) {
    void stopSelectedTests(`Stopped automatically: macOS reports ${payload.state} thermal pressure.`);
  }
}

function finishSelectedRun() {
  if (!activeRun || activeRun.backendActive || activeRun.gpuActive) return;
  const finishedRun = activeRun;
  activeRun = undefined;
  const status = finishedRun.stopRequested ? "Stopped" : "Complete";
  const details = [finishedRun.stopReason, ...finishedRun.backendDetails].filter(Boolean);
  renderStatus({ status, detail: details.join(" ") });
}

function handleBackendStatus({ status, detail = "" }) {
  if (!activeRun) {
    renderStatus({ status, detail });
    return;
  }
  if (status === "Running") {
    renderStatus({ status, detail });
    return;
  }
  if (status === "Complete") {
    activeRun.backendActive = false;
    if (detail) activeRun.backendDetails.push(detail);
    finishSelectedRun();
    return;
  }

  activeRun.backendActive = false;
  if (status === "Stopped") {
    activeRun.stopRequested = true;
    if (!activeRun.stopReason) activeRun.stopReason = detail;
    if (gpuTest) releaseGpuTest();
    activeRun.gpuActive = false;
    finishSelectedRun();
    return;
  }

  if (gpuTest) releaseGpuTest();
  activeRun = undefined;
  renderStatus({ status, detail });
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Could not create a GPU shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "GPU shader compilation failed.";
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function releaseGpuTest() {
  if (!gpuTest) return;
  const test = gpuTest;
  gpuTest = undefined;
  cancelAnimationFrame(test.frame);
  const elapsedMilliseconds = Math.max(1, performance.now() - test.performanceStartedAt);
  gpuAverageFps.textContent = `${Math.round(test.frameCount * 1000 / elapsedMilliseconds)} FPS`;
  test.gl.deleteBuffer(test.buffer);
  test.gl.deleteProgram(test.program);
  test.gl.deleteShader(test.vertexShader);
  test.gl.deleteShader(test.fragmentShader);
  gpuCanvas.classList.add("hidden");
  latestMetrics.fps = null;
}

function stopGpuTest() {
  if (!gpuTest) return;
  releaseGpuTest();
  if (activeRun) {
    activeRun.gpuActive = false;
    finishSelectedRun();
  }
}

function startGpuTest(seconds) {
  let gl;
  let vertexShader;
  let fragmentShader;
  let program;
  let buffer;
  try {
    gl = gpuCanvas.getContext("webgl2", { antialias: false, powerPreference: "high-performance" })
      || gpuCanvas.getContext("webgl", { antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL is unavailable on this Mac.");

    const isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    const vertexSource = isWebGL2
      ? "#version 300 es\nin vec2 aPosition;\nvoid main() { gl_Position = vec4(aPosition, 0.0, 1.0); }"
      : "attribute vec2 aPosition;\nvoid main() { gl_Position = vec4(aPosition, 0.0, 1.0); }";
    const fragmentSource = isWebGL2
      ? `#version 300 es
precision highp float;
uniform float uTime;
out vec4 outColor;
void main() {
  float value = sin(gl_FragCoord.x * 0.01 + gl_FragCoord.y * 0.02 + uTime);
  for (int i = 0; i < 128; i++) {
    value = fract(sin(value * 1.013 + float(i) * 0.001) * 43758.5453);
  }
  outColor = vec4(value, fract(value * 1.7), fract(value * 2.3), 1.0);
}`
      : `precision highp float;
uniform float uTime;
void main() {
  float value = sin(gl_FragCoord.x * 0.01 + gl_FragCoord.y * 0.02 + uTime);
  for (int i = 0; i < 128; i++) {
    value = fract(sin(value * 1.013 + float(i) * 0.001) * 43758.5453);
  }
  gl_FragColor = vec4(value, fract(value * 1.7), fract(value * 2.3), 1.0);
}`;

    vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    if (!program) throw new Error("Could not create a GPU program.");
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "GPU program linking failed.");
    }

    buffer = gl.createBuffer();
    if (!buffer) throw new Error("Could not create a GPU buffer.");
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPosition");
    if (position < 0) throw new Error("GPU shader has no position attribute.");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, gpuCanvas.width, gpuCanvas.height);

    gpuTest = {
      gl,
      vertexShader,
      fragmentShader,
      program,
      buffer,
      startedAt: Date.now(),
      durationMilliseconds: seconds * 1000,
      performanceStartedAt: performance.now(),
      fpsWindowStartedAt: performance.now(),
      fpsWindowFrames: 0,
      frameCount: 0,
      currentFps: 0,
      frame: 0
    };
    gpuFps.textContent = "—";
    gpuAverageFps.textContent = "—";
    gpuMetrics.classList.remove("hidden");
    gpuCanvas.classList.remove("hidden");

    const draw = () => {
      if (!gpuTest) return;
      if (Date.now() - gpuTest.startedAt >= gpuTest.durationMilliseconds) {
        stopGpuTest();
        return;
      }
      const timestamp = performance.now();
      gpuTest.frameCount += 1;
      gpuTest.fpsWindowFrames += 1;
      const windowMilliseconds = timestamp - gpuTest.fpsWindowStartedAt;
      if (windowMilliseconds >= 500) {
        gpuTest.currentFps = Math.round(gpuTest.fpsWindowFrames * 1000 / windowMilliseconds);
        gpuFps.textContent = `${gpuTest.currentFps} FPS`;
        gpuTest.fpsWindowFrames = 0;
        gpuTest.fpsWindowStartedAt = timestamp;
        latestMetrics.fps = gpuTest.currentFps;
      }
      const elapsedMilliseconds = Math.max(1, timestamp - gpuTest.performanceStartedAt);
      gpuAverageFps.textContent = `${Math.round(gpuTest.frameCount * 1000 / elapsedMilliseconds)} FPS`;
      gl.uniform1f(gl.getUniformLocation(program, "uTime"), (Date.now() - gpuTest.startedAt) / 1000);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.flush();
      gpuTest.frame = requestAnimationFrame(draw);
    };
    gpuTest.frame = requestAnimationFrame(draw);
  } catch (error) {
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    gpuTest = undefined;
    gpuCanvas.classList.add("hidden");
    gpuMetrics.classList.add("hidden");
    throw error;
  }
}

async function stopSelectedTests(reason = "Stopped by user.") {
  if (!activeRun) return;
  activeRun.stopRequested = true;
  activeRun.stopReason = reason;
  if (gpuTest) {
    releaseGpuTest();
    activeRun.gpuActive = false;
  }
  if (activeRun.backendActive) {
    try {
      await window.stressApp.stopTest();
    } catch (error) {
      activeRun = undefined;
      renderStatus({ status: "Error", detail: error.message });
    }
  } else {
    finishSelectedRun();
  }
}

async function startSelectedTests() {
  const tests = selectedWorkloads();
  if (tests.length === 0) {
    errorMessage.textContent = "Select at least one test.";
    errorMessage.classList.remove("hidden");
    return;
  }
  if (tests.includes("memory") && memoryCapMegabytes < 128) {
    errorMessage.textContent = "There is not enough free memory for the safety limit.";
    errorMessage.classList.remove("hidden");
    return;
  }

  errorMessage.classList.add("hidden");
  const backendTests = tests.filter((test) => test !== "gpu");
  const run = {
    backendActive: backendTests.length > 0,
    gpuActive: tests.includes("gpu"),
    stopRequested: false,
    stopReason: "",
    backendDetails: []
  };
  activeRun = run;
  renderStatus({ status: "Running", detail: `Starting ${tests.join(", ")} together.` });

  if (run.gpuActive) {
    try {
      startGpuTest(Number(duration.value));
    } catch (error) {
      activeRun = undefined;
      renderStatus({ status: "Error", detail: error.message });
      return;
    }
  }
  if (backendTests.length === 0) return;

  try {
    await window.stressApp.startTest({
      tests: backendTests,
      durationSeconds: Number(duration.value),
      memoryMegabytes: Number(memory.value)
    });
  } catch (error) {
    if (gpuTest) releaseGpuTest();
    activeRun = undefined;
    renderStatus({ status: "Error", detail: error.message });
  }
}

function recordSystemMetrics(payload) {
  latestMetrics.cpuPercent = payload.cpuPercent;
  latestMetrics.memoryPercent = payload.memoryPercent;
  applyMemoryLimit(payload.maxMemoryMegabytes);
  chartHistory.push({ timestamp: Date.now(), ...latestMetrics });
  if (chartHistory.length > 60) chartHistory.shift();
  drawMetricsChart();
}

function drawMetricsChart() {
  const bounds = metricsChart.getBoundingClientRect();
  if (bounds.width === 0) return;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = bounds.width;
  const height = 220;
  const backingWidth = Math.round(width * pixelRatio);
  const backingHeight = Math.round(height * pixelRatio);
  if (metricsChart.width !== backingWidth || metricsChart.height !== backingHeight) {
    metricsChart.width = backingWidth;
    metricsChart.height = backingHeight;
  }
  const context = metricsChart.getContext("2d");
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);

  const series = [
    { key: "cpuPercent", label: "CPU", unit: "%", min: 0, max: 100, color: "#3978df", digits: 0 },
    { key: "memoryPercent", label: "RAM", unit: "%", min: 0, max: 100, color: "#7a55c7", digits: 0 },
    { key: "cpuTemperatureF", label: "TEMP", unit: "°F", min: 50, max: 250, color: "#df7644", digits: 1 },
    { key: "fps", label: "GPU FPS", unit: "", min: 0, max: 240, color: "#278b70", digits: 0 }
  ];
  const left = 73;
  const right = width - 58;
  const rowHeight = 38;
  const gap = 12;

  series.forEach((item, row) => {
    const top = 7 + row * (rowHeight + gap);
    const bottom = top + rowHeight - 4;
    const currentValue = latestMetrics[item.key];
    context.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
    context.textBaseline = "middle";
    context.fillStyle = item.color;
    context.fillText(item.label, 2, top + rowHeight / 2);
    context.fillStyle = "#596477";
    const formattedValue = Number.isFinite(currentValue)
      ? `${currentValue.toFixed(item.digits)}${item.unit}`
      : "—";
    context.textAlign = "right";
    context.fillText(formattedValue, width - 2, top + rowHeight / 2);
    context.textAlign = "left";

    context.strokeStyle = "#e9edf3";
    context.lineWidth = 1;
    for (let grid = 0; grid <= 2; grid += 1) {
      const y = top + (rowHeight - 4) * grid / 2;
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(right, y);
      context.stroke();
    }

    const values = chartHistory.map((sample) => sample[item.key]);
    context.beginPath();
    context.strokeStyle = item.color;
    context.lineWidth = 2;
    let hasPoint = false;
    values.forEach((value, index) => {
      if (!Number.isFinite(value)) {
        hasPoint = false;
        return;
      }
      const x = left + index / Math.max(1, values.length - 1) * (right - left);
      const normalized = Math.max(0, Math.min(1, (value - item.min) / (item.max - item.min)));
      const y = bottom - normalized * (bottom - top);
      if (hasPoint) context.lineTo(x, y);
      else context.moveTo(x, y);
      hasPoint = true;
    });
    context.stroke();
  });

  context.fillStyle = "#778092";
  context.font = "10px -apple-system, BlinkMacSystemFont, sans-serif";
  context.fillText("60s ago", left, height - 2);
  context.textAlign = "right";
  context.fillText("now", right, height - 2);
  context.textAlign = "left";
}

workloadCheckboxes.forEach((checkbox) => checkbox.addEventListener("change", updateWorkloadOptions));
duration.addEventListener("input", () => {
  durationValue.value = `${duration.value} seconds`;
});
memory.addEventListener("input", () => {
  memoryValue.value = `${memory.value} MB`;
});
runButton.addEventListener("click", () => {
  if (activeRun) void stopSelectedTests();
  else void startSelectedTests();
});
window.addEventListener("resize", drawMetricsChart);

window.stressApp.onStatus(handleBackendStatus);
window.stressApp.onThermalStatus(showThermalState);
window.stressApp.onSystemMetrics(recordSystemMetrics);
window.stressApp.getSystemInfo().then((info) => {
  applyMemoryLimit(info.maxMemoryMegabytes);
  memoryValue.value = `${memory.value} MB`;
  document.getElementById("system-info").textContent =
    `${info.logicalCores} logical CPU cores · ${Math.round(info.totalMemoryMegabytes / 1024)} GB RAM`;
  showThermalState(info.thermalState);
}).catch((error) => {
  document.getElementById("system-info").textContent = `Could not read system information: ${error.message}`;
});
updateWorkloadOptions();
drawMetricsChart();
