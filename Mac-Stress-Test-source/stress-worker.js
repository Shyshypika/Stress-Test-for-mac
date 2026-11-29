const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const deadline = Date.now() + workerData.durationSeconds * 1000;
let stopRequested = false;

parentPort.on("message", (message) => {
  if (message.type === "stop") stopRequested = true;
});
parentPort.unref();

if (workerData.mode === "cpu") {
  let value = 1n;
  while (Date.now() < deadline) {
    for (let index = 0; index < 100_000; index += 1) {
      value = BigInt.asUintN(64, value * 2_862_933_555_777_941_757n + 3_037_000_493n);
    }
  }
  if (value === 0n) process.exitCode = 1;
} else if (workerData.mode === "memory") {
  const buffer = new Uint8Array(workerData.memoryMegabytes * 1024 * 1024);
  let pass = 1;
  while (Date.now() < deadline) {
    for (let offset = 0; offset < buffer.length; offset += 4096) {
      buffer[offset] = pass & 0xff;
    }
    pass += 1;
  }
} else if (workerData.mode === "disk") {
  runDiskTest().catch((error) => {
    throw error;
  });
} else {
  throw new Error("Unsupported workload mode.");
}

async function runDiskTest() {
  const maxBytes = 128 * 1024 * 1024;
  const chunkSize = 1024 * 1024;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "mac-stress-test-"));
  const filePath = path.join(directory, "temporary.bin");
  let file;
  let bytesWritten = 0;
  let bytesRead = 0;

  try {
    file = await fs.open(filePath, "wx+");
    const writeBuffer = Buffer.alloc(chunkSize, 0xa5);
    while (!stopRequested && Date.now() < deadline && bytesWritten < maxBytes) {
      const length = Math.min(chunkSize, maxBytes - bytesWritten);
      let chunkWritten = 0;
      while (chunkWritten < length && !stopRequested) {
        const result = await file.write(writeBuffer, chunkWritten, length - chunkWritten, bytesWritten + chunkWritten);
        if (result.bytesWritten === 0) throw new Error("Disk test could not write more data.");
        chunkWritten += result.bytesWritten;
      }
      bytesWritten += chunkWritten;
    }

    await file.sync();
    const readBuffer = Buffer.alloc(chunkSize);
    while (!stopRequested && Date.now() < deadline && bytesRead < bytesWritten) {
      const result = await file.read(
        readBuffer,
        0,
        Math.min(chunkSize, bytesWritten - bytesRead),
        bytesRead
      );
      if (result.bytesRead === 0) break;
      if (readBuffer[0] !== 0xa5 || readBuffer[result.bytesRead - 1] !== 0xa5) {
        throw new Error("Disk test data verification failed.");
      }
      bytesRead += result.bytesRead;
    }
  } finally {
    try {
      if (file) await file.close();
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }

  parentPort.postMessage({
    type: "disk-result",
    detail: `Wrote ${Math.round(bytesWritten / 1024 / 1024)} MB and read ${Math.round(bytesRead / 1024 / 1024)} MB; temporary file removed.`
  });
}
