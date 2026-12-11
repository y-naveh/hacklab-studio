# HackLab Studio

**[Live Demo](https://y-naveh.github.io/hacklab-studio/)**

Independent open-source educational hardware description & 16-bit assembly simulator and automated test runner.

## Overview

HackLab Studio is a unified client-side browser IDE with a collapsible, resizable split-pane workspace combining:

- **HDL Workbench, Visual Schematic & Hardware Simulator**
  - Strict HDL lexer, parser, bus-slice validator, and 38 built-in standard behavioral chips
  - Bidirectional **Code ↔ Visual Schematic** editor with drag/click wiring in either direction, cursor-anchored mouse-wheel zoom, freely draggable `IN`/`OUT` terminals, persistent layouts, 16px snap-to-grid, `Ctrl`/`Shift`+Click & marquee multi-select, `Ctrl+C`/`Ctrl+V` gate copy-paste, signal-net fan-out focus highlighting, live wire probing, interactive test stepping with **Jump to Fail** (toggleable in Settings), and **SVG / 2× PNG** diagram export
  - Combinational and clocked simulation (`eval`, `tick`, `tock`) with live pin inspection, internal wires, and interactive 512x256 monochrome display + keyboard + RAM/ROM inspection
  - Dual test runner supporting standard hardware `.tst` + `.cmp` scripts (plus optional `.hack` binary ROM loading) and custom declarative `.hdltest` / `.json` suites
  - Custom `.hdl` workspace dependency files and context-aware autocomplete
- **ASM Workbench & 16-Bit CPU Debugger / Test Runner**
  - Exact two-pass 16-bit assembler (28 ALU comp codes, 7 dest codes, 7 jump codes) with line-numbered diagnostics and focused autocomplete (file `(LABEL)`s & `RAM 16+` variables after `@`, jump mnemonics after `;`, independently toggleable alongside HDL autocomplete in Settings)
  - 16-bit CPU emulator (`Int16Array(24577)` RAM, `Uint16Array` ROM, 512x256 screen canvas, interactive keyboard)
  - Live step-by-step debugger featuring **Step Back** (500-step undo buffer), grouped 16-bit binary readout on registers/RAM/variables, `addr(var)` variable watch pills, ROM table & editor-gutter breakpoints, live execution trace (last/next instruction with changed-register highlights), RAM/ROM inspectors, and one-click test-case loading (including multi-phase I/O stepping)
  - Dual test runner supporting standard `.tst` + `.cmp` CPU scripts and custom `.hacktest` / `.json` suites (Halt Loop, Single-Phase Timed Run, Multi-Phase Continuous I/O, array & RAM range shorthands)
  - 0–100 Efficiency Grader (Calibrated target mode + Automatic static/dynamic analyzer)
- **Built-In Quick-Reference Cheat Sheets & Local Pack Support (`.dev`)**
  - Built-in context-aware HDL & ASM quick-reference cheat sheets (HDL syntax, schematic/live-sim controls, full ASM `dest`/`comp`/`jump` mnemonics, predefined symbols, `RAM 16+` variable allocation, and one-click vanilla demos)
  - Optionally import declarative `.dev` curriculum packs locally in Settings or via drag-and-drop; supports the compact binary `HLDEV1` (gzip+XOR) container as well as plain JSON fallback, stored strictly in browser `IndexedDB` with zero network uploads
  - Optional 3-way **Writing | Trace | Translate** Story Mode for both HDL and ASM when bundled in a `.dev` pack: curriculum **Writing** levels, interactive **Trace** drills (truth tables, clock-cycle traces, execution traces, what-if diffs, symbols & binary encoding), and **Translate** challenges (full Pseudocode → ASM & Spec/Boolean → HDL IDE levels with highlighted spec/pseudocode sheets plus reverse/quick drills with Boolean equivalence grading and normalized ASM instruction checks)
  - Export and restore local progress (levels and drills) as JSON (`Merge` or `Replace` mode) directly from Settings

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
