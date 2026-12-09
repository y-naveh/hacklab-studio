# HackLab Studio

Independent open-source educational hardware description & 16-bit assembly simulator and automated test runner.

## Overview

HackLab Studio is a unified client-side browser IDE combining:

- **HDL Workbench & Hardware Simulator**
  - Strict HDL lexer, parser, bus-slice validator, and 38 built-in standard behavioral chips
  - Combinational and clocked simulation (`eval`, `tick`, `tock`) with live pin inspection, internal wires, and interactive 512x256 monochrome display + keyboard + RAM/ROM inspection
  - Dual test runner supporting standard hardware `.tst` + `.cmp` scripts (plus optional `.hack` binary ROM loading) and custom declarative `.hdltest` / `.json` suites
  - Custom `.hdl` workspace dependency files and context-aware autocomplete
- **ASM Workbench & 16-Bit CPU Test Runner**
  - Exact two-pass 16-bit assembler (28 ALU comp codes, 7 dest codes, 7 jump codes) with line-numbered diagnostics
  - 16-bit CPU emulator (`Int16Array(24577)` RAM, `Uint16Array` ROM, 512x256 screen canvas, interactive keyboard) with live step/run debugger and RAM/ROM inspectors
  - Dual test runner supporting standard `.tst` + `.cmp` CPU scripts and custom `.hacktest` / `.json` suites (Halt Loop, Single-Phase Timed Run, Multi-Phase Continuous I/O, array & RAM range shorthands)
  - 0–100 Efficiency Grader (Calibrated target mode + Automatic static/dynamic analyzer)
- **Local-Only External Pack Support (`.dev`)**
  - Optionally import declarative `.dev` curriculum packs locally in Settings (or via drag-and-drop); stored strictly in browser `IndexedDB` with zero network uploads.

## Quick Start

```bash
npm install
npm run dev
```

## Scripts

- `npm run dev` — Start Vite development server
- `npm test` — Run Vitest unit test suite
- `npm run build` — Type-check and build static production site to `dist/`
- `npm run build:offline` — Build single-file standalone HTML to `offline-app/index.html`

## License

MIT — see [LICENSE](./LICENSE).
