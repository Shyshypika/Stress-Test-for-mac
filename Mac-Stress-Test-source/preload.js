const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("stressApp", {
  getSystemInfo: () => ipcRenderer.invoke("system-info"),
  startTest: (settings) => ipcRenderer.invoke("start-test", settings),
  stopTest: () => ipcRenderer.invoke("stop-test"),
  onThermalStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("thermal-status", listener);
    return () => ipcRenderer.removeListener("thermal-status", listener);
  },
  onSystemMetrics: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("system-metrics", listener);
    return () => ipcRenderer.removeListener("system-metrics", listener);
  },
  onStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("test-status", listener);
    return () => ipcRenderer.removeListener("test-status", listener);
  }
});
