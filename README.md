Mac Stress Test

A macOS desktop app built with Electron and JavaScript for bounded CPU, memory, GPU, and disk load checks.

## Download

- [Download the Apple Silicon DMG](https://github.com/Shyshypika/Stress-Test-for-mac/releases/latest/download/Mac.Stress.Test-1.0.0-arm64.dmg)
- [Download the ZIP app bundle](https://github.com/Shyshypika/Stress-Test-for-mac/releases/download/v1.1.0/Mac-Stress-Test-1.0.0-arm64.zip)

## Run and build

- `npm install` installs the app and packaging dependencies.
- `npm start` launches the desktop app.
- `npm run build:mac` creates a macOS `.dmg` installer under `dist/`.
- The DMG build compiles a small Objective-C helper with the macOS Command Line Tools and generates the app icon using built-in macOS image tools.

## Safety limits

- Runs last from 10 seconds to 5 minutes.
- Select multiple tests to run them concurrently.
- CPU tests use all logical CPU cores.
- GPU tests run a bounded WebGL shader workload and show current/average FPS.
- The live 60-second graph shows system CPU use, RAM use, CPU temperature, and GPU FPS.
- Disk tests write and read at most 128 MB in a temporary directory, then remove it.
- Memory allocation is dynamically capped by installed and available RAM using macOS virtual-memory statistics. It reserves at least 20% of available RAM and the greater of 2 GB or 15% of installed RAM; it cannot safely use all system memory.
- Stop Test cancels active workers.
- Disk test data is temporary and removed when the test ends or is stopped.
- Thermal pressure is shown as Normal, Fair, Serious, or Critical.
- CPU temperature is displayed in °F from macOS HID sensor data without administrator access; sensor availability varies by Mac. Serious or Critical thermal pressure stops an active test automatically.
