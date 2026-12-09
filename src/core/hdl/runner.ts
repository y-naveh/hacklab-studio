import { compileHDL, CompileOptions } from './simulator';
import { maskBits, toSigned16 } from './standardChips';
import {
  HdlDiffCell,
  HdlDiffColumn,
  HdlDiffRow,
  HdlEfficiencyTargets,
  HdlScoreBreakdown,
  HdlTestRunResult,
  HdlTestStep,
  NumberFormat,
  PinDef,
  StandardChipName,
} from './types';

export function formatBusValue(value: number, width: number, format: NumberFormat): string {
  const masked = value & maskBits(width);
  if (format === 'bin') {
    return masked.toString(2).padStart(width, '0');
  }
  if (format === 'hex') {
    const hexDigits = Math.max(1, Math.ceil(width / 4));
    return '0x' + masked.toString(16).toUpperCase().padStart(hexDigits, '0');
  }
  if (width === 16) {
    return String(toSigned16(masked));
  }
  return String(masked);
}

function interpolateMetric(
  actual: number,
  optimal: number,
  par: number,
  maxPts: number,
  parPts: number
): number {
  if (actual <= optimal) return maxPts;
  if (actual <= par) {
    if (par <= optimal) return parPts;
    const t = (actual - optimal) / (par - optimal);
    return maxPts - (maxPts - parPts) * t;
  }
  const limit = Math.max(par + 1, 3 * par);
  if (actual >= limit) return 0;
  const t = (actual - par) / (limit - par);
  return Math.max(0, parPts * (1 - t));
}

export function computeHdlScore(
  gateCost: number,
  criticalDepth: number,
  partCounts: Record<string, number>,
  targets?: HdlEfficiencyTargets
): HdlScoreBreakdown {
  const partInstanceCount = Object.values(partCounts).reduce((a, b) => a + b, 0);

  if (targets) {
    const correctness = 50;
    const areaScore = Number(
      interpolateMetric(gateCost, targets.optimalGates, targets.parGates, 30, 18).toFixed(2)
    );
    const speedScore = Number(
      interpolateMetric(criticalDepth, targets.optimalDepth, targets.parDepth, 20, 12).toFixed(2)
    );
    const total = Math.min(100, Math.max(50, Math.round(correctness + areaScore + speedScore)));
    return {
      mode: 'calibrated',
      total,
      correctness,
      areaScore,
      speedScore,
      gateCost,
      criticalDepth,
      partInstanceCount,
      summary: `Calibrated: ${gateCost} NAND-eq gates, depth ${criticalDepth} (${partInstanceCount} part${partInstanceCount === 1 ? '' : 's'})`,
    };
  }

  // Uncalibrated vanilla workbench gate-hygiene summary
  return {
    mode: 'hygiene',
    total: 100,
    correctness: 100,
    areaScore: 0,
    speedScore: 0,
    gateCost,
    criticalDepth,
    partInstanceCount,
    summary: `Verified: ${gateCost} NAND-eq gates · critical depth ${criticalDepth} · ${partInstanceCount} part instance${partInstanceCount === 1 ? '' : 's'}`,
  };
}

export interface HdlRunConfig {
  expectedName?: string;
  expectedInputs?: PinDef[];
  expectedOutputs?: PinDef[];
  allowedParts?: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  customChips?: Record<string, string>;
  targets?: HdlEfficiencyTargets;
  steps: HdlTestStep[];
}

export interface HdlAsyncOptions {
  onProgress?: (progress: { completed: number; total: number; passedSteps: number }) => void;
  signal?: AbortSignal;
  chunkTimeMs?: number;
}

function buildColumns(
  inputs: PinDef[],
  outputs: PinDef[],
  steps: HdlTestStep[]
): {
  columns: HdlDiffColumn[];
  ramAddrs: number[];
  screenAddrs: number[];
  regKeys: Array<'A' | 'D' | 'PC'>;
} {
  const columns: HdlDiffColumn[] = [];
  for (const inp of inputs) {
    columns.push({ key: `in:${inp.name}`, label: inp.name, kind: 'input', width: inp.width });
  }
  for (const out of outputs) {
    columns.push({ key: `out:${out.name}`, label: out.name, kind: 'output', width: out.width });
  }

  const ramSet = new Set<number>();
  const screenSet = new Set<number>();
  const regSet = new Set<'A' | 'D' | 'PC'>();

  for (const step of steps) {
    if (step.expectRam) {
      for (const a of Object.keys(step.expectRam)) ramSet.add(Number(a));
    }
    if (step.expectScreen) {
      for (const a of Object.keys(step.expectScreen)) screenSet.add(Number(a));
    }
    if (step.expectReg) {
      if (step.expectReg.A !== undefined) regSet.add('A');
      if (step.expectReg.D !== undefined) regSet.add('D');
      if (step.expectReg.PC !== undefined) regSet.add('PC');
    }
  }

  const ramAddrs = Array.from(ramSet).sort((a, b) => a - b);
  const screenAddrs = Array.from(screenSet).sort((a, b) => a - b);
  const regKeys = (['A', 'D', 'PC'] as const).filter((k) => regSet.has(k));

  for (const addr of ramAddrs) {
    columns.push({ key: `ram:${addr}`, label: `RAM[${addr}]`, kind: 'ram', width: 16, address: addr });
  }
  for (const addr of screenAddrs) {
    columns.push({
      key: `scr:${addr}`,
      label: `Scr[${addr}]`,
      kind: 'screen',
      width: 16,
      address: addr,
    });
  }
  for (const rk of regKeys) {
    columns.push({
      key: `reg:${rk}`,
      label: rk === 'PC' ? 'PC' : `Reg.${rk}`,
      kind: 'reg',
      width: rk === 'PC' ? 15 : 16,
    });
  }

  return { columns, ramAddrs, screenAddrs, regKeys };
}

export function runHdlTests(source: string, config: HdlRunConfig): HdlTestRunResult {
  const compileOpts: CompileOptions = {
    expectedName: config.expectedName,
    expectedInputs: config.expectedInputs,
    expectedOutputs: config.expectedOutputs,
    allowedParts: config.allowedParts,
    maxPartInstances: config.maxPartInstances,
    customChips: config.customChips,
  };

  const compiled = compileHDL(source, compileOpts);
  if (!compiled.ok || !compiled.simulator) {
    return {
      compiled: false,
      diagnostics: compiled.diagnostics,
      passed: false,
      passedSteps: 0,
      totalSteps: config.steps.length,
      columns: [],
      rows: [],
      gateCost: compiled.gateCost,
      criticalDepth: compiled.criticalDepth,
      partCounts: compiled.partCounts,
      score: null,
    };
  }

  const sim = compiled.simulator;
  const inputs = config.expectedInputs ?? sim.inputs;
  const outputs = config.expectedOutputs ?? sim.outputs;
  const { columns, ramAddrs, screenAddrs, regKeys } = buildColumns(inputs, outputs, config.steps);
  const outWidthMap = new Map(outputs.map((p) => [p.name, p.width]));

  const rows: HdlDiffRow[] = [];
  let passedSteps = 0;

  for (let i = 0; i < config.steps.length; i++) {
    const step = config.steps[i];
    if (step.resetBefore) sim.reset();
    if (step.loadRom) sim.loadRom(step.loadRom.program);
    if (step.setRam) {
      for (const [a, v] of Object.entries(step.setRam)) sim.setRam(Number(a), v);
    }
    if (step.setScreen) {
      for (const [a, v] of Object.entries(step.setScreen)) sim.setScreen(Number(a), v);
    }
    if (step.setKeyboard !== undefined) sim.setKeyboard(step.setKeyboard);
    if (step.set) {
      for (const [pin, v] of Object.entries(step.set)) sim.setInput(pin, v);
    }

    switch (step.action) {
      case 'eval':
        sim.eval();
        break;
      case 'tick':
        sim.tick();
        break;
      case 'tock':
        sim.tock();
        break;
      case 'ticktock':
        sim.tickTock();
        break;
      case 'cycles':
        sim.runCycles(step.cycles ?? 1);
        break;
    }

    const cells: Record<string, HdlDiffCell> = {};
    let rowPassed = true;

    for (const inp of inputs) {
      cells[`in:${inp.name}`] = { actual: sim.getInput(inp.name), pass: true };
    }

    for (const out of outputs) {
      const actual = sim.getOutput(out.name);
      const exp = step.expect ? step.expect[out.name] : undefined;
      let pass = true;
      if (exp !== undefined && exp !== '*') {
        const w = outWidthMap.get(out.name) ?? 16;
        pass = (actual & maskBits(w)) === (exp & maskBits(w));
      }
      if (!pass) rowPassed = false;
      cells[`out:${out.name}`] = { actual, expected: exp, pass };
    }

    for (const addr of ramAddrs) {
      const actual = sim.getRam(addr);
      const exp = step.expectRam?.[addr];
      const pass = exp === undefined || (actual & 0xffff) === (exp & 0xffff);
      if (!pass) rowPassed = false;
      cells[`ram:${addr}`] = { actual, expected: exp, pass };
    }

    for (const addr of screenAddrs) {
      const actual = sim.getScreen(addr);
      const exp = step.expectScreen?.[addr];
      const pass = exp === undefined || (actual & 0xffff) === (exp & 0xffff);
      if (!pass) rowPassed = false;
      cells[`scr:${addr}`] = { actual, expected: exp, pass };
    }

    if (regKeys.length > 0) {
      const regs = sim.getCpuRegisters() ?? { A: 0, D: 0, PC: 0 };
      for (const rk of regKeys) {
        const actual = regs[rk];
        const exp = step.expectReg?.[rk];
        const mask = rk === 'PC' ? 0x7fff : 0xffff;
        const pass = exp === undefined || (actual & mask) === (exp & mask);
        if (!pass) rowPassed = false;
        cells[`reg:${rk}`] = { actual, expected: exp, pass };
      }
    }

    if (rowPassed) passedSteps++;
    rows.push({
      stepIndex: i,
      timeLabel: sim.timeLabel,
      label: step.label,
      passed: rowPassed,
      cells,
    });
  }

  const passed = config.steps.length > 0 && passedSteps === config.steps.length;
  const score = passed
    ? computeHdlScore(compiled.gateCost, compiled.criticalDepth, compiled.partCounts, config.targets)
    : null;

  return {
    compiled: true,
    diagnostics: compiled.diagnostics,
    passed,
    passedSteps,
    totalSteps: config.steps.length,
    columns,
    rows,
    gateCost: compiled.gateCost,
    criticalDepth: compiled.criticalDepth,
    partCounts: compiled.partCounts,
    score,
  };
}

export async function runHdlTestsAsync(
  source: string,
  config: HdlRunConfig,
  options: HdlAsyncOptions = {}
): Promise<HdlTestRunResult> {
  const compileOpts: CompileOptions = {
    expectedName: config.expectedName,
    expectedInputs: config.expectedInputs,
    expectedOutputs: config.expectedOutputs,
    allowedParts: config.allowedParts,
    maxPartInstances: config.maxPartInstances,
    customChips: config.customChips,
  };

  const compiled = compileHDL(source, compileOpts);
  if (!compiled.ok || !compiled.simulator) {
    return {
      compiled: false,
      diagnostics: compiled.diagnostics,
      passed: false,
      passedSteps: 0,
      totalSteps: config.steps.length,
      columns: [],
      rows: [],
      gateCost: compiled.gateCost,
      criticalDepth: compiled.criticalDepth,
      partCounts: compiled.partCounts,
      score: null,
    };
  }

  const sim = compiled.simulator;
  const inputs = config.expectedInputs ?? sim.inputs;
  const outputs = config.expectedOutputs ?? sim.outputs;
  const { columns, ramAddrs, screenAddrs, regKeys } = buildColumns(inputs, outputs, config.steps);
  const outWidthMap = new Map(outputs.map((p) => [p.name, p.width]));
  const chunkTimeMs = options.chunkTimeMs ?? 16;

  const rows: HdlDiffRow[] = [];
  let passedSteps = 0;
  let cancelled = false;
  let chunkStart = performance.now();

  for (let i = 0; i < config.steps.length; i++) {
    if (options.signal?.aborted) {
      cancelled = true;
      break;
    }

    const step = config.steps[i];
    if (step.resetBefore) sim.reset();
    if (step.loadRom) sim.loadRom(step.loadRom.program);
    if (step.setRam) {
      for (const [a, v] of Object.entries(step.setRam)) sim.setRam(Number(a), v);
    }
    if (step.setScreen) {
      for (const [a, v] of Object.entries(step.setScreen)) sim.setScreen(Number(a), v);
    }
    if (step.setKeyboard !== undefined) sim.setKeyboard(step.setKeyboard);
    if (step.set) {
      for (const [pin, v] of Object.entries(step.set)) sim.setInput(pin, v);
    }

    switch (step.action) {
      case 'eval':
        sim.eval();
        break;
      case 'tick':
        sim.tick();
        break;
      case 'tock':
        sim.tock();
        break;
      case 'ticktock':
        sim.tickTock();
        break;
      case 'cycles':
        sim.runCycles(step.cycles ?? 1);
        break;
    }

    const cells: Record<string, HdlDiffCell> = {};
    let rowPassed = true;

    for (const inp of inputs) {
      cells[`in:${inp.name}`] = { actual: sim.getInput(inp.name), pass: true };
    }

    for (const out of outputs) {
      const actual = sim.getOutput(out.name);
      const exp = step.expect ? step.expect[out.name] : undefined;
      let pass = true;
      if (exp !== undefined && exp !== '*') {
        const w = outWidthMap.get(out.name) ?? 16;
        pass = (actual & maskBits(w)) === (exp & maskBits(w));
      }
      if (!pass) rowPassed = false;
      cells[`out:${out.name}`] = { actual, expected: exp, pass };
    }

    for (const addr of ramAddrs) {
      const actual = sim.getRam(addr);
      const exp = step.expectRam?.[addr];
      const pass = exp === undefined || (actual & 0xffff) === (exp & 0xffff);
      if (!pass) rowPassed = false;
      cells[`ram:${addr}`] = { actual, expected: exp, pass };
    }

    for (const addr of screenAddrs) {
      const actual = sim.getScreen(addr);
      const exp = step.expectScreen?.[addr];
      const pass = exp === undefined || (actual & 0xffff) === (exp & 0xffff);
      if (!pass) rowPassed = false;
      cells[`scr:${addr}`] = { actual, expected: exp, pass };
    }

    if (regKeys.length > 0) {
      const regs = sim.getCpuRegisters() ?? { A: 0, D: 0, PC: 0 };
      for (const rk of regKeys) {
        const actual = regs[rk];
        const exp = step.expectReg?.[rk];
        const mask = rk === 'PC' ? 0x7fff : 0xffff;
        const pass = exp === undefined || (actual & mask) === (exp & mask);
        if (!pass) rowPassed = false;
        cells[`reg:${rk}`] = { actual, expected: exp, pass };
      }
    }

    if (rowPassed) passedSteps++;
    rows.push({
      stepIndex: i,
      timeLabel: sim.timeLabel,
      label: step.label,
      passed: rowPassed,
      cells,
    });

    const now = performance.now();
    if (now - chunkStart >= chunkTimeMs || i === config.steps.length - 1) {
      options.onProgress?.({
        completed: i + 1,
        total: config.steps.length,
        passedSteps,
      });
      if (i < config.steps.length - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        chunkStart = performance.now();
      }
    }
  }

  const passed = !cancelled && config.steps.length > 0 && passedSteps === config.steps.length;
  const score = passed
    ? computeHdlScore(compiled.gateCost, compiled.criticalDepth, compiled.partCounts, config.targets)
    : null;

  return {
    compiled: true,
    cancelled,
    diagnostics: compiled.diagnostics,
    passed,
    passedSteps,
    totalSteps: config.steps.length,
    columns,
    rows,
    gateCost: compiled.gateCost,
    criticalDepth: compiled.criticalDepth,
    partCounts: compiled.partCounts,
    score,
  };
}
