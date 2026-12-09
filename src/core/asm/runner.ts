import type { AssembleResult } from './assembler';
import {
  CYCLE_FLAG_HAS_JUMP,
  CYCLE_FLAG_IS_C,
  CYCLE_FLAG_JUMPED,
  CYCLE_FLAG_WRITES_DEST,
  HackCPU,
  MAX_RAM_ADDRESS,
  RAM_SIZE,
  SCREEN_BASE,
  SCREEN_END,
  SCREEN_WORDS,
} from './cpu';
import {
  type EfficiencyReport,
  type PerTestBudgetSample,
  gradeEfficiency,
} from './efficiency';
import {
  DEFAULT_MAX_CYCLES,
  expandMemoryMap,
  type MemoryEntry,
  type RamMap,
  type ScreenExpectation,
  type TestCase,
  type TestSuite,
} from './testParser';

export type TestStatus = 'PASS' | 'MISMATCH' | 'MISSING_LOOP' | 'TIMEOUT' | 'RUNTIME_ERROR';
export type ExecutionMode = 'halt' | 'timed' | 'steps';

export const MAX_RANGE_MISMATCH_ROWS = 20;

export interface DiffRow {
  label: string;
  address: number;
  expected: number;
  actual: number;
  passed: boolean;
  rangeEndAddress?: number;
  wordCount?: number;
  summaryOnly?: boolean;
  omittedCount?: number;
  rangeLabel?: string;
}

export interface ScreenDiffData {
  expectedScreen: Int16Array;
  actualScreen: Int16Array;
  mismatchedWords: number;
  mismatchedPixels: number;
  checkpointLabel?: string;
}

export interface TestStepResult {
  stepIndex: number;
  description?: string;
  targetCycles: number;
  cycles: number;
  status: TestStatus;
  passed: boolean;
  haltedEarly: boolean;
  in: RamMap;
  diffs: DiffRow[];
  screenDiff?: ScreenDiffData;
  error?: string;
  finalRegisters: {
    A: number;
    D: number;
    PC: number;
  };
}

export interface TestCaseResult {
  testId: string;
  testIndex: number;
  name: string;
  description?: string;
  executionMode: ExecutionMode;
  status: TestStatus;
  passed: boolean;
  cycles: number;
  /** Convergence cycles for interactive speed grading when measureSpeed is enabled. */
  scoredCycles?: number;
  maxCycles: number;
  terminationAddress?: number;
  terminationPattern?: 'A' | 'B';
  error?: string;
  diffs: DiffRow[];
  screenDiff?: ScreenDiffData;
  stepResults?: TestStepResult[];
  finalRegisters: {
    A: number;
    D: number;
    PC: number;
  };
}

export interface ExecutionTelemetry {
  totalCycles: number;
  totalAInstructions: number;
  totalCInstructions: number;
  totalJumpsExecuted: number;
  totalJumpsTaken: number;
  totalAluMemOps: number;
  romExecCounts: number[];
  terminationLoopAddresses: number[];
}

export interface SuiteRunResult {
  cancelled: boolean;
  allPassed: boolean;
  totalTests: number;
  passedCount: number;
  failedCount: number;
  durationMs: number;
  romSize: number;
  results: TestCaseResult[];
  telemetry: ExecutionTelemetry;
  efficiency: EfficiencyReport | null;
}

export interface RunnerProgress {
  completed: number;
  total: number;
  passedCount: number;
  failedCount: number;
}

export interface AsyncRunOptions {
  onProgress?: (progress: RunnerProgress) => void;
  signal?: AbortSignal;
  chunkTimeMs?: number;
}

/**
 * Unconditional jump with no destination write:
 *  bits 15..13 === 111 (C-instruction)
 *  bits  5..3  === 000 (dest = null)
 *  bits  2..0  === 111 (jump = JMP)
 */
function isUnconditionalNoDestJump(instr: number): boolean {
  return (instr & 0xe03f) === 0xe007;
}

function isMemorySafeForJump(instr: number, address: number): boolean {
  return (instr & 0x1000) === 0 || (address >= 0 && address <= MAX_RAM_ADDRESS);
}

function popcount16(v: number): number {
  let x = v & 0xffff;
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

function buildExpectedScreenArray(exp: ScreenExpectation): Int16Array {
  const arr = new Int16Array(SCREEN_WORDS);
  const def = ((exp.defaultWord ?? 0) << 16) >> 16;
  if (def !== 0) {
    arr.fill(def);
  }
  if (exp.words) {
    for (const [k, v] of Object.entries(exp.words)) {
      const addr = Number(k);
      if (addr >= SCREEN_BASE && addr <= SCREEN_END) {
        arr[addr - SCREEN_BASE] = (v << 16) >> 16;
      }
    }
  }
  return arr;
}

function evaluateScreenExpectation(
  cpu: HackCPU,
  exp: ScreenExpectation,
  checkpointPrefix?: string
): { passed: boolean; diffs: DiffRow[]; failedAssertions: number; screenDiff: ScreenDiffData } {
  const expectedScreen = buildExpectedScreenArray(exp);
  const actualScreen = cpu.getScreenSnapshot();
  const diffs: DiffRow[] = [];
  let mismatchedWords = 0;
  let mismatchedPixels = 0;

  if (exp.checkFullScreen !== false) {
    for (let i = 0; i < SCREEN_WORDS; i++) {
      const expVal = expectedScreen[i];
      const actVal = actualScreen[i];
      if (expVal !== actVal) {
        mismatchedWords++;
        mismatchedPixels += popcount16(expVal ^ actVal);
        if (diffs.length < MAX_RANGE_MISMATCH_ROWS) {
          const addr = SCREEN_BASE + i;
          diffs.push({
            label: checkpointPrefix ? `${checkpointPrefix} · RAM[${addr}]` : `RAM[${addr}]`,
            address: addr,
            expected: expVal,
            actual: actVal,
            passed: false,
          });
        }
      }
    }

    if (mismatchedWords === 0) {
      diffs.push({
        label: checkpointPrefix ? `${checkpointPrefix} · RAM[16384..24575]` : 'RAM[16384..24575]',
        address: SCREEN_BASE,
        rangeEndAddress: SCREEN_END,
        wordCount: SCREEN_WORDS,
        expected: exp.defaultWord ?? 0,
        actual: exp.defaultWord ?? 0,
        passed: true,
      });
    } else if (mismatchedWords > MAX_RANGE_MISMATCH_ROWS) {
      const omitted = mismatchedWords - MAX_RANGE_MISMATCH_ROWS;
      diffs.push({
        label: `...and ${omitted} more mismatched ${omitted === 1 ? 'address' : 'addresses'} in RAM[16384..24575]`,
        address: SCREEN_BASE,
        rangeEndAddress: SCREEN_END,
        expected: exp.defaultWord ?? 0,
        actual: diffs[0].actual,
        passed: false,
        summaryOnly: true,
        omittedCount: omitted,
        rangeLabel: 'RAM[16384..24575]',
      });
    }
  } else if (exp.words) {
    const addrs = Object.keys(exp.words)
      .map(Number)
      .sort((a, b) => a - b);
    for (const addr of addrs) {
      if (addr < SCREEN_BASE || addr > SCREEN_END) continue;
      const idx = addr - SCREEN_BASE;
      const expVal = expectedScreen[idx];
      const actVal = actualScreen[idx];
      const ok = expVal === actVal;
      if (!ok) {
        mismatchedWords++;
        mismatchedPixels += popcount16(expVal ^ actVal);
      }
      if (diffs.length < MAX_RANGE_MISMATCH_ROWS) {
        diffs.push({
          label: checkpointPrefix ? `${checkpointPrefix} · RAM[${addr}]` : `RAM[${addr}]`,
          address: addr,
          expected: expVal,
          actual: actVal,
          passed: ok,
        });
      }
    }
  }

  return {
    passed: mismatchedWords === 0,
    diffs,
    failedAssertions: mismatchedWords,
    screenDiff: {
      expectedScreen,
      actualScreen,
      mismatchedWords,
      mismatchedPixels,
      checkpointLabel: checkpointPrefix,
    },
  };
}

function fastCheckMatches(
  cpu: HackCPU,
  entries: MemoryEntry[],
  screenExp?: ScreenExpectation
): boolean {
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.kind === 'cell') {
      if (cpu.ram[e.address] !== e.value) return false;
    } else {
      if (e.startAddress === SCREEN_BASE && e.endAddress === SCREEN_END) {
        if (e.value === 0 && cpu.screenZeroCount !== SCREEN_WORDS) return false;
        if (e.value === -1 && cpu.screenNegOneCount !== SCREEN_WORDS) return false;
      }
      for (let addr = e.startAddress; addr <= e.endAddress; addr++) {
        if (cpu.ram[addr] !== e.value) return false;
      }
    }
  }
  if (screenExp) {
    const def = ((screenExp.defaultWord ?? 0) << 16) >> 16;
    const hasCustomWords = screenExp.words && Object.keys(screenExp.words).length > 0;
    if (screenExp.checkFullScreen !== false && !hasCustomWords) {
      if (def === 0) return cpu.screenZeroCount === SCREEN_WORDS;
      if (def === -1) return cpu.screenNegOneCount === SCREEN_WORDS;
    }
    if (screenExp.words) {
      for (const [k, v] of Object.entries(screenExp.words)) {
        const addr = Number(k);
        if (cpu.ram[addr] !== ((v << 16) >> 16)) return false;
      }
    }
    if (screenExp.checkFullScreen !== false) {
      const customCount = screenExp.words ? Object.keys(screenExp.words).length : 0;
      if (def === 0 && customCount > 0) {
        let nonZeroCustom = 0;
        let negOneCustom = 0;
        for (const v of Object.values(screenExp.words!)) {
          const s = (v << 16) >> 16;
          if (s !== 0) nonZeroCustom++;
          if (s === -1) negOneCustom++;
        }
        if (cpu.screenZeroCount !== SCREEN_WORDS - nonZeroCustom) return false;
        if (negOneCustom === nonZeroCustom && cpu.screenNegOneCount !== negOneCustom) return false;
      }
    }
  }
  return true;
}

interface TelemetryAccumulator {
  totalCycles: number;
  totalAInstructions: number;
  totalCInstructions: number;
  totalJumpsExecuted: number;
  totalJumpsTaken: number;
  totalAluMemOps: number;
  romExecCounts: Uint32Array;
  terminationSet: Set<number>;
}

function applyMemoryEntries(cpu: HackCPU, entries: MemoryEntry[]): void {
  for (const entry of entries) {
    if (entry.kind === 'cell') {
      cpu.writeRam(entry.address, entry.value);
    } else {
      cpu.fillRamRange(entry.startAddress, entry.endAddress, entry.value);
    }
  }
}

function evaluateExpectations(
  ram: Int16Array,
  entries: MemoryEntry[],
  ramLabels?: Record<number, string>
): { diffs: DiffRow[]; allMatch: boolean; failedAssertions: number; derivedScreenDiff?: ScreenDiffData } {
  const diffs: DiffRow[] = [];
  let failedAssertions = 0;
  let hasScreenAssertion = false;
  const expectedScreen = new Int16Array(SCREEN_WORDS);

  for (const entry of entries) {
    if (entry.kind === 'cell') {
      const actual = ram[entry.address];
      const passed = actual === entry.value;
      if (!passed) failedAssertions++;
      const label = ramLabels?.[entry.address] ?? entry.label;
      diffs.push({
        label,
        address: entry.address,
        expected: entry.value,
        actual,
        passed,
      });
      if (entry.address >= SCREEN_BASE && entry.address <= SCREEN_END) {
        hasScreenAssertion = true;
        expectedScreen[entry.address - SCREEN_BASE] = entry.value;
      }
    } else {
      const { startAddress, endAddress, label, value } = entry;
      if (startAddress <= SCREEN_END && endAddress >= SCREEN_BASE) {
        hasScreenAssertion = true;
        const sStart = Math.max(startAddress, SCREEN_BASE) - SCREEN_BASE;
        const sEnd = Math.min(endAddress, SCREEN_END) - SCREEN_BASE;
        expectedScreen.fill(value, sStart, sEnd + 1);
      }

      let mismatchCount = 0;
      const mismatchRows: DiffRow[] = [];

      for (let addr = startAddress; addr <= endAddress; addr++) {
        const actual = ram[addr];
        if (actual !== value) {
          mismatchCount++;
          if (mismatchRows.length < MAX_RANGE_MISMATCH_ROWS) {
            mismatchRows.push({
              label: `RAM[${addr}]`,
              address: addr,
              expected: value,
              actual,
              passed: false,
            });
          }
        }
      }

      if (mismatchCount === 0) {
        diffs.push({
          label,
          address: startAddress,
          rangeEndAddress: endAddress,
          wordCount: endAddress - startAddress + 1,
          expected: value,
          actual: value,
          passed: true,
        });
      } else {
        failedAssertions += mismatchCount;
        for (const row of mismatchRows) {
          diffs.push(row);
        }
        if (mismatchCount > MAX_RANGE_MISMATCH_ROWS) {
          const omitted = mismatchCount - MAX_RANGE_MISMATCH_ROWS;
          diffs.push({
            label: `...and ${omitted} more mismatched ${omitted === 1 ? 'address' : 'addresses'} in ${label}`,
            address: startAddress,
            rangeEndAddress: endAddress,
            expected: value,
            actual: mismatchRows[0].actual,
            passed: false,
            summaryOnly: true,
            omittedCount: omitted,
            rangeLabel: label,
          });
        }
      }
    }
  }

  let derivedScreenDiff: ScreenDiffData | undefined;
  if (hasScreenAssertion) {
    const actualScreen = ram.slice(SCREEN_BASE, SCREEN_BASE + SCREEN_WORDS);
    let mismatchedWords = 0;
    let mismatchedPixels = 0;
    for (let i = 0; i < SCREEN_WORDS; i++) {
      if (expectedScreen[i] !== actualScreen[i]) {
        mismatchedWords++;
        mismatchedPixels += popcount16(expectedScreen[i] ^ actualScreen[i]);
      }
    }
    derivedScreenDiff = {
      expectedScreen,
      actualScreen,
      mismatchedWords,
      mismatchedPixels,
    };
  }

  return {
    diffs,
    allMatch: failedAssertions === 0,
    failedAssertions,
    derivedScreenDiff,
  };
}

interface PhaseRunOutcome {
  outcome: 'HALTED' | 'COMPLETED' | 'TIMEOUT' | 'MISSING_LOOP' | 'RUNTIME_ERROR';
  cycles: number;
  convergedAt?: number;
  error?: string;
  terminationAddress?: number;
  terminationPattern?: 'A' | 'B';
}

function executePhase(
  cpu: HackCPU,
  rom: Uint16Array,
  cycleLimit: number,
  isTimed: boolean,
  acc: TelemetryAccumulator,
  convergenceCheck?: { entries: MemoryEntry[]; screenExp?: ScreenExpectation }
): PhaseRunOutcome {
  const romLen = rom.length;
  let cycles = 0;
  let convergedAt = -1;
  const checkStride = cycleLimit <= 5000 ? 16 : 256;

  while (true) {
    const pc = cpu.PC;

    // 1. Missing Infinite Loop check: execution fell past the end of ROM
    if (pc >= romLen) {
      return {
        outcome: 'MISSING_LOOP',
        cycles,
        error: `Missing infinite termination loop: execution fell past the end of ROM (PC = ${pc}). End your program with an infinite loop such as (END) / @END / 0;JMP.`,
      };
    }

    const instr = rom[pc];

    // 2. Proper Termination Pattern A: @addr followed immediately by unconditional no-dest jump
    if (
      (instr & 0x8000) === 0 &&
      instr === pc &&
      pc + 1 < romLen &&
      isUnconditionalNoDestJump(rom[pc + 1]) &&
      isMemorySafeForJump(rom[pc + 1], pc)
    ) {
      acc.terminationSet.add(pc);
      acc.terminationSet.add(pc + 1);
      return {
        outcome: 'HALTED',
        cycles,
        convergedAt: convergedAt >= 0 ? convergedAt : cycles,
        terminationAddress: pc,
        terminationPattern: 'A',
      };
    }

    // 3. Proper Termination Pattern B: unconditional no-dest jump while A == addr
    if (
      isUnconditionalNoDestJump(instr) &&
      cpu.A === pc &&
      isMemorySafeForJump(instr, pc)
    ) {
      acc.terminationSet.add(pc);
      return {
        outcome: 'HALTED',
        cycles,
        convergedAt: convergedAt >= 0 ? convergedAt : cycles,
        terminationAddress: pc,
        terminationPattern: 'B',
      };
    }

    // 4. Execution cycle limit check
    if (cycles >= cycleLimit) {
      if (isTimed) {
        return {
          outcome: 'COMPLETED',
          cycles,
          convergedAt: convergedAt >= 0 ? convergedAt : cycles,
        };
      }
      return {
        outcome: 'TIMEOUT',
        cycles,
        error: `Timeout: exceeded maxCycles (${cycleLimit}) without reaching a termination infinite loop.`,
      };
    }

    const flags = cpu.executeCycle();
    if (flags < 0) {
      return {
        outcome: 'RUNTIME_ERROR',
        cycles,
        error: cpu.lastError ?? 'CPU runtime error during execution.',
      };
    }

    cycles++;
    acc.totalCycles++;
    acc.romExecCounts[pc]++;

    if ((flags & CYCLE_FLAG_IS_C) !== 0) {
      acc.totalCInstructions++;
      if ((flags & CYCLE_FLAG_HAS_JUMP) !== 0) acc.totalJumpsExecuted++;
      if ((flags & CYCLE_FLAG_JUMPED) !== 0) acc.totalJumpsTaken++;
      if ((flags & CYCLE_FLAG_WRITES_DEST) !== 0) acc.totalAluMemOps++;
    } else {
      acc.totalAInstructions++;
    }

    if (
      convergenceCheck &&
      convergedAt < 0 &&
      (cycles % checkStride === 0 || cycles === cycleLimit)
    ) {
      if (fastCheckMatches(cpu, convergenceCheck.entries, convergenceCheck.screenExp)) {
        convergedAt = cycles;
      }
    }
  }
}

export function runSingleTest(
  cpu: HackCPU,
  rom: Uint16Array,
  test: TestCase,
  testIndex: number,
  defaultMaxCycles: number,
  acc: TelemetryAccumulator,
  defaultRunCycles?: number
): TestCaseResult {
  const hasSteps = Array.isArray(test.steps) && test.steps.length > 0;
  const effectiveRunCycles = hasSteps ? undefined : (test.runCycles ?? defaultRunCycles);
  const executionMode: ExecutionMode = hasSteps
    ? 'steps'
    : effectiveRunCycles !== undefined
      ? 'timed'
      : 'halt';

  cpu.reset(rom);

  // ===== Multi-Phase Continuous I/O Steps Mode =====
  if (hasSteps && test.steps) {
    const totalTargetCycles = test.steps.reduce((sum, s) => sum + s.cycles, 0);
    const expandedInitIn = expandMemoryMap(test.in);
    const expandedFinalExpect = expandMemoryMap(test.expect);

    const compiledSteps = test.steps.map((step) => ({
      step,
      inSpec: expandMemoryMap(step.in ?? {}),
      expectSpec: expandMemoryMap(step.expect ?? {}),
    }));

    const configErrors: string[] = [
      ...expandedInitIn.errors,
      ...expandedFinalExpect.errors,
    ];
    for (let s = 0; s < compiledSteps.length; s++) {
      if (
        !Number.isInteger(compiledSteps[s].step.cycles) ||
        compiledSteps[s].step.cycles < 1
      ) {
        configErrors.push(`Step ${s + 1}: cycles must be a positive integer (>= 1).`);
      }
      for (const e of compiledSteps[s].inSpec.errors) {
        configErrors.push(`Step ${s + 1} IN: ${e}`);
      }
      for (const e of compiledSteps[s].expectSpec.errors) {
        configErrors.push(`Step ${s + 1} EXPECT: ${e}`);
      }
    }

    if (configErrors.length > 0) {
      return {
        testId: test.id,
        testIndex,
        name: test.name || `Test ${testIndex + 1}`,
        description: test.description,
        executionMode,
        status: 'RUNTIME_ERROR',
        passed: false,
        cycles: 0,
        maxCycles: Math.max(1, totalTargetCycles),
        error: `Invalid test configuration: ${configErrors.join(' ')}`,
        diffs: [],
        stepResults: [],
        finalRegisters: { A: 0, D: 0, PC: 0 },
      };
    }

    applyMemoryEntries(cpu, expandedInitIn.entries);

    const stepResults: TestStepResult[] = [];
    const allDiffs: DiffRow[] = [];
    let totalCycles = 0;
    let scoredCycles = 0;
    let hasMeasuredSpeed = false;
    let terminationAddress: number | undefined;
    let terminationPattern: 'A' | 'B' | undefined;
    let fatalStatus: 'MISSING_LOOP' | 'RUNTIME_ERROR' | null = null;
    let fatalError: string | undefined;
    let lastScreenDiff: ScreenDiffData | undefined;
    let firstFailedScreenDiff: ScreenDiffData | undefined;

    for (let s = 0; s < compiledSteps.length; s++) {
      const { step, inSpec, expectSpec } = compiledSteps[s];

      // Patch RAM inputs mid-execution WITHOUT resetting RAM, A, D, or PC
      applyMemoryEntries(cpu, inSpec.entries);

      const hasChecks = expectSpec.entries.length > 0 || step.expectScreen !== undefined;
      const shouldMeasure = step.measureSpeed === true && hasChecks;

      const phase = executePhase(
        cpu,
        rom,
        step.cycles,
        true,
        acc,
        shouldMeasure
          ? { entries: expectSpec.entries, screenExp: step.expectScreen }
          : undefined
      );
      totalCycles += phase.cycles;
      if (shouldMeasure) {
        hasMeasuredSpeed = true;
        scoredCycles += phase.convergedAt ?? phase.cycles;
      }

      if (phase.outcome === 'HALTED') {
        terminationAddress = phase.terminationAddress;
        terminationPattern = phase.terminationPattern;
      }

      const stepDiffs: DiffRow[] = [];
      let failedAssertions = 0;
      let stepScreenDiff: ScreenDiffData | undefined;

      const evalRes = evaluateExpectations(
        cpu.ram,
        expectSpec.entries,
        step.ramLabels ?? test.ramLabels
      );
      stepDiffs.push(...evalRes.diffs);
      failedAssertions += evalRes.failedAssertions;
      if (evalRes.derivedScreenDiff) {
        stepScreenDiff = evalRes.derivedScreenDiff;
      }

      if (step.expectScreen) {
        const cpLabel = step.description
          ? `Step ${s + 1}: ${step.description}`
          : `Step ${s + 1}`;
        const scrEval = evaluateScreenExpectation(cpu, step.expectScreen, cpLabel);
        stepDiffs.push(...scrEval.diffs);
        failedAssertions += scrEval.failedAssertions;
        stepScreenDiff = scrEval.screenDiff;
      }

      for (const d of stepDiffs) {
        allDiffs.push(d);
      }

      if (stepScreenDiff) {
        lastScreenDiff = stepScreenDiff;
        if (stepScreenDiff.mismatchedWords > 0 && !firstFailedScreenDiff) {
          firstFailedScreenDiff = stepScreenDiff;
        }
      }

      let stepStatus: TestStatus;
      let stepError: string | undefined;
      if (phase.outcome === 'COMPLETED' || phase.outcome === 'HALTED') {
        stepStatus = failedAssertions === 0 ? 'PASS' : 'MISMATCH';
        if (failedAssertions > 0) {
          stepError = `${failedAssertions} assertion${failedAssertions === 1 ? '' : 's'} failed.`;
        }
      } else {
        stepStatus = phase.outcome;
        stepError = phase.error;
      }

      stepResults.push({
        stepIndex: s,
        description: step.description,
        targetCycles: step.cycles,
        cycles: phase.cycles,
        status: stepStatus,
        passed: stepStatus === 'PASS',
        haltedEarly: phase.outcome === 'HALTED',
        in: step.in ?? {},
        diffs: stepDiffs,
        screenDiff: stepScreenDiff,
        error: stepError,
        finalRegisters: {
          A: cpu.A,
          D: cpu.D,
          PC: cpu.PC,
        },
      });

      if (phase.outcome === 'MISSING_LOOP' || phase.outcome === 'RUNTIME_ERROR') {
        fatalStatus = phase.outcome;
        fatalError = `Step ${s + 1}: ${phase.error}`;
        break;
      }
    }

    let topLevelFailed = 0;
    if (!fatalStatus && expandedFinalExpect.entries.length > 0) {
      const finalEval = evaluateExpectations(cpu.ram, expandedFinalExpect.entries, test.ramLabels);
      for (const d of finalEval.diffs) {
        allDiffs.push(d);
      }
      topLevelFailed += finalEval.failedAssertions;
      if (finalEval.derivedScreenDiff) {
        lastScreenDiff = finalEval.derivedScreenDiff;
      }
    }
    if (!fatalStatus && test.expectScreen) {
      const scrEval = evaluateScreenExpectation(cpu, test.expectScreen);
      for (const d of scrEval.diffs) {
        allDiffs.push(d);
      }
      topLevelFailed += scrEval.failedAssertions;
      lastScreenDiff = scrEval.screenDiff;
      if (!scrEval.passed && !firstFailedScreenDiff) {
        firstFailedScreenDiff = scrEval.screenDiff;
      }
    }

    let finalStatus: TestStatus;
    let overallError: string | undefined;
    if (fatalStatus) {
      finalStatus = fatalStatus;
      overallError = fatalError;
    } else {
      const failedSteps = stepResults.filter((sr) => !sr.passed);
      if (failedSteps.length > 0) {
        finalStatus = 'MISMATCH';
        const first = failedSteps[0];
        overallError = `Failed in ${failedSteps.length} of ${stepResults.length} steps (Step ${first.stepIndex + 1}: ${first.error}).`;
      } else if (topLevelFailed > 0) {
        finalStatus = 'MISMATCH';
        overallError = `${topLevelFailed} assertion${topLevelFailed === 1 ? '' : 's'} failed.`;
      } else {
        finalStatus = 'PASS';
      }
    }

    return {
      testId: test.id,
      testIndex,
      name: test.name || `Test ${testIndex + 1}`,
      description: test.description,
      executionMode,
      status: finalStatus,
      passed: finalStatus === 'PASS',
      cycles: totalCycles,
      scoredCycles: hasMeasuredSpeed ? scoredCycles : totalCycles,
      maxCycles: Math.max(1, totalTargetCycles),
      terminationAddress,
      terminationPattern,
      error: overallError,
      diffs: allDiffs,
      screenDiff: firstFailedScreenDiff ?? lastScreenDiff,
      stepResults,
      finalRegisters: {
        A: cpu.A,
        D: cpu.D,
        PC: cpu.PC,
      },
    };
  }

  // ===== Single-Phase Mode (Standard Halt Loop OR Fixed-Cycle Timed Run) =====
  const cycleBudget =
    executionMode === 'timed'
      ? effectiveRunCycles!
      : (test.maxCycles ?? defaultMaxCycles ?? DEFAULT_MAX_CYCLES);

  const expandedInputs = expandMemoryMap(test.in);
  const expandedExpects = expandMemoryMap(test.expect);

  if (expandedInputs.errors.length > 0 || expandedExpects.errors.length > 0) {
    const errMsg = [...expandedInputs.errors, ...expandedExpects.errors].join(' ');
    return {
      testId: test.id,
      testIndex,
      name: test.name || `Test ${testIndex + 1}`,
      description: test.description,
      executionMode,
      status: 'RUNTIME_ERROR',
      passed: false,
      cycles: 0,
      maxCycles: cycleBudget,
      error: `Invalid test configuration: ${errMsg}`,
      diffs: [],
      finalRegisters: { A: 0, D: 0, PC: 0 },
    };
  }

  applyMemoryEntries(cpu, expandedInputs.entries);

  const phase = executePhase(cpu, rom, cycleBudget, executionMode === 'timed', acc);

  const evalRes = evaluateExpectations(cpu.ram, expandedExpects.entries, test.ramLabels);
  const allDiffs = [...evalRes.diffs];
  let totalFailed = evalRes.failedAssertions;
  let screenDiff = evalRes.derivedScreenDiff;

  if (test.expectScreen) {
    const scrEval = evaluateScreenExpectation(cpu, test.expectScreen);
    allDiffs.push(...scrEval.diffs);
    totalFailed += scrEval.failedAssertions;
    screenDiff = scrEval.screenDiff;
  }

  let finalStatus: TestStatus;
  let error = phase.error;
  if (phase.outcome === 'HALTED' || phase.outcome === 'COMPLETED') {
    finalStatus = totalFailed === 0 ? 'PASS' : 'MISMATCH';
    if (totalFailed > 0) {
      error = `${totalFailed} assertion${totalFailed === 1 ? '' : 's'} failed.`;
    }
  } else {
    finalStatus = phase.outcome;
  }

  return {
    testId: test.id,
    testIndex,
    name: test.name || `Test ${testIndex + 1}`,
    description: test.description,
    executionMode,
    status: finalStatus,
    passed: finalStatus === 'PASS',
    cycles: phase.cycles,
    scoredCycles: phase.cycles,
    maxCycles: cycleBudget,
    terminationAddress: phase.terminationAddress,
    terminationPattern: phase.terminationPattern,
    error,
    diffs: allDiffs,
    screenDiff,
    finalRegisters: {
      A: cpu.A,
      D: cpu.D,
      PC: cpu.PC,
    },
  };
}

function finalizeSuiteResult(
  program: AssembleResult,
  suite: TestSuite,
  results: TestCaseResult[],
  acc: TelemetryAccumulator,
  cancelled: boolean,
  startMs: number
): SuiteRunResult {
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  const allPassed = !cancelled && suite.tests.length > 0 && passedCount === suite.tests.length;

  const telemetry: ExecutionTelemetry = {
    totalCycles: acc.totalCycles,
    totalAInstructions: acc.totalAInstructions,
    totalCInstructions: acc.totalCInstructions,
    totalJumpsExecuted: acc.totalJumpsExecuted,
    totalJumpsTaken: acc.totalJumpsTaken,
    totalAluMemOps: acc.totalAluMemOps,
    romExecCounts: Array.from(acc.romExecCounts),
    terminationLoopAddresses: Array.from(acc.terminationSet).sort((a, b) => a - b),
  };

  let efficiency: EfficiencyReport | null = null;
  if (allPassed) {
    const samples: PerTestBudgetSample[] = results.map((r) => ({
      cycles: r.cycles,
      maxCycles: r.maxCycles,
      isTimed: r.executionMode === 'timed' || r.executionMode === 'steps',
    }));
    const scoredCyclesSum = results.reduce((sum, r) => sum + (r.scoredCycles ?? r.cycles), 0);
    efficiency = gradeEfficiency(
      program,
      telemetry,
      samples,
      suite.targets,
      scoredCyclesSum
    );
  }

  return {
    cancelled,
    allPassed,
    totalTests: suite.tests.length,
    passedCount,
    failedCount,
    durationMs: Math.max(0, performance.now() - startMs),
    romSize: program.rom.length,
    results,
    telemetry,
    efficiency,
  };
}

export function runTestSuite(program: AssembleResult, suite: TestSuite): SuiteRunResult {
  const startMs = performance.now();
  const sharedRam = new Int16Array(RAM_SIZE);
  const cpu = new HackCPU(program.rom, sharedRam);
  const defaultMaxCycles = suite.defaultMaxCycles || DEFAULT_MAX_CYCLES;

  const acc: TelemetryAccumulator = {
    totalCycles: 0,
    totalAInstructions: 0,
    totalCInstructions: 0,
    totalJumpsExecuted: 0,
    totalJumpsTaken: 0,
    totalAluMemOps: 0,
    romExecCounts: new Uint32Array(program.rom.length),
    terminationSet: new Set<number>(),
  };

  const results: TestCaseResult[] = new Array(suite.tests.length);
  for (let i = 0; i < suite.tests.length; i++) {
    results[i] = runSingleTest(
      cpu,
      program.rom,
      suite.tests[i],
      i,
      defaultMaxCycles,
      acc,
      suite.runCycles
    );
  }

  return finalizeSuiteResult(program, suite, results, acc, false, startMs);
}

export async function runTestSuiteAsync(
  program: AssembleResult,
  suite: TestSuite,
  options: AsyncRunOptions = {}
): Promise<SuiteRunResult> {
  const startMs = performance.now();
  const chunkTimeMs = options.chunkTimeMs ?? 16;
  const sharedRam = new Int16Array(RAM_SIZE);
  const cpu = new HackCPU(program.rom, sharedRam);
  const defaultMaxCycles = suite.defaultMaxCycles || DEFAULT_MAX_CYCLES;

  const acc: TelemetryAccumulator = {
    totalCycles: 0,
    totalAInstructions: 0,
    totalCInstructions: 0,
    totalJumpsExecuted: 0,
    totalJumpsTaken: 0,
    totalAluMemOps: 0,
    romExecCounts: new Uint32Array(program.rom.length),
    terminationSet: new Set<number>(),
  };

  const total = suite.tests.length;
  const results: TestCaseResult[] = [];
  let passedCount = 0;
  let failedCount = 0;
  let cancelled = false;
  let chunkStart = performance.now();

  for (let i = 0; i < total; i++) {
    if (options.signal?.aborted) {
      cancelled = true;
      break;
    }

    const res = runSingleTest(
      cpu,
      program.rom,
      suite.tests[i],
      i,
      defaultMaxCycles,
      acc,
      suite.runCycles
    );
    results.push(res);
    if (res.passed) passedCount++;
    else failedCount++;

    const now = performance.now();
    if (now - chunkStart >= chunkTimeMs || i === total - 1) {
      options.onProgress?.({
        completed: i + 1,
        total,
        passedCount,
        failedCount,
      });
      if (i < total - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        chunkStart = performance.now();
      }
    }
  }

  return finalizeSuiteResult(program, suite, results, acc, cancelled, startMs);
}
