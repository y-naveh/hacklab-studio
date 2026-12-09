import {
  CircleDot,
  FastForward,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  StepBack,
  StepForward,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { assemble, AssembledInstruction, AssembleResult } from '../../core/asm/assembler';
import {
  HackCPU,
  KBD_ADDRESS,
  MAX_RAM_ADDRESS,
  SCREEN_BASE,
  StepResult,
} from '../../core/asm/cpu';
import { expandMemoryMap, RamMap, TestCase } from '../../core/asm/testParser';
import { KeyboardPad } from '../shared/KeyboardPad';
import { ScreenCanvas } from '../shared/ScreenCanvas';

interface AsmDebuggerPanelProps {
  source: string;
  initialRam?: Record<number, number>;
  defaultRamJump?: number;
  onActivePcLineChange?: (line: number | null) => void;
  breakpointLines?: ReadonlySet<number>;
  onToggleBreakpointLine?: (line: number) => void;
  onClearBreakpoints?: () => void;
  debugTestCases?: TestCase[];
}

interface ChangedRegsState {
  A: boolean;
  D: boolean;
  M: boolean;
  PC: boolean;
}

const NO_CHANGED_REGS: ChangedRegsState = { A: false, D: false, M: false, PC: false };

const QUICK_JUMPS = [
  { label: 'R0', addr: 0 },
  { label: '16', addr: 16 },
  { label: '100', addr: 100 },
  { label: '200', addr: 200 },
  { label: '300', addr: 300 },
  { label: 'SCREEN', addr: SCREEN_BASE },
  { label: 'KBD', addr: KBD_ADDRESS },
];

export function toBin16Grouped(val: number): string {
  const bits = (val & 0xffff).toString(2).padStart(16, '0');
  return `${bits.slice(0, 4)} ${bits.slice(4, 8)} ${bits.slice(8, 12)} ${bits.slice(12, 16)}`;
}

function toHex16(val: number): string {
  return `0x${(val & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

function formatHoverBinarySummary(val: number): string {
  return `${val} · ${toHex16(val)} · ${toBin16Grouped(val)}`;
}

function formatRamCellLabel(addr: number, addrToVarName: Record<number, string>): string {
  if (addr <= 15) return `R${addr} (${addr})`;
  if (addr === KBD_ADDRESS) return `KBD (${KBD_ADDRESS})`;
  const varName = addrToVarName[addr];
  if (varName) return `${addr}(${varName})`;
  return String(addr);
}

function formatTraceRamAddr(addr: number, addrToVarName: Record<number, string>): string {
  if (addr <= 15) return `R${addr}`;
  if (addr === KBD_ADDRESS) return 'KBD';
  const varName = addrToVarName[addr];
  if (varName) return `${addr}(${varName})`;
  return String(addr);
}

function formatPhaseInSummary(inMap?: RamMap): string {
  if (!inMap) return 'no input changes';
  const entries = Object.entries(inMap);
  if (entries.length === 0) return 'no input changes';
  return entries
    .slice(0, 3)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? `[${v.length}]` : v}`)
    .join(', ');
}

function describeExecutedStep(
  ins: AssembledInstruction | undefined,
  cpu: HackCPU,
  stepRes: StepResult,
  addrToVarName: Record<number, string>,
  pcToLabel: Record<number, string>
): string {
  if (!ins) {
    return `PC ${stepRes.pcBefore} → PC ${stepRes.pcAfter}`;
  }

  if (ins.kind === 'A') {
    const val = ins.aValue ?? cpu.A;
    if (ins.aSymbol) {
      if (ins.aIsLabel) {
        return `PC ${ins.romAddress}: ${ins.rawText} → A ← ${val} (label ${ins.aSymbol})`;
      }
      const varTag = addrToVarName[val] ? ` (${val}(${addrToVarName[val]}))` : '';
      return `PC ${ins.romAddress}: ${ins.rawText} → A ← ${val}${varTag}`;
    }
    return `PC ${ins.romAddress}: ${ins.rawText} → A ← ${val}`;
  }

  const effects: string[] = [];
  if (ins.dest?.includes('M') && cpu.lastWrittenRamAddr >= 0) {
    const wAddr = cpu.lastWrittenRamAddr;
    effects.push(`RAM[${formatTraceRamAddr(wAddr, addrToVarName)}] = ${cpu.ram[wAddr]}`);
  }
  if (ins.dest?.includes('D')) {
    effects.push(`D = ${cpu.D}`);
  }
  if (ins.dest?.includes('A')) {
    effects.push(`A = ${cpu.A}`);
  }
  if (stepRes.jumped) {
    const lbl = pcToLabel[stepRes.pcAfter];
    effects.push(`jumped to PC ${stepRes.pcAfter}${lbl ? ` (${lbl})` : ''}`);
  } else if (stepRes.hasJump) {
    effects.push(`no jump → PC ${stepRes.pcAfter}`);
  }

  const detail = effects.length > 0 ? effects.join(', ') : `PC → ${stepRes.pcAfter}`;
  return `PC ${ins.romAddress}: ${ins.rawText} → ${detail}`;
}

function describeNextInstruction(
  pc: number,
  assembled: AssembleResult,
  addrToVarName: Record<number, string>,
  pcToLabel: Record<number, string>
): string {
  if (!assembled.ok) return 'Fix assembly errors to step';
  if (pc < 0 || pc >= assembled.instructions.length) {
    return `End of ROM (PC=${pc})`;
  }
  const ins = assembled.instructions[pc];
  const lblPrefix = pcToLabel[pc] ? `(${pcToLabel[pc]}) ` : '';
  if (ins.kind === 'A') {
    const val = ins.aValue ?? 0;
    const extra =
      ins.aSymbol && !ins.aIsLabel && addrToVarName[val]
        ? `A ← ${val}(${addrToVarName[val]})`
        : `A ← ${val}`;
    return `PC ${pc}: ${lblPrefix}${ins.rawText} (${extra})`;
  }
  return `PC ${pc}: ${lblPrefix}${ins.rawText}`;
}

export function AsmDebuggerPanel({
  source,
  initialRam,
  defaultRamJump = 0,
  onActivePcLineChange,
  breakpointLines,
  onToggleBreakpointLine,
  onClearBreakpoints,
  debugTestCases = [],
}: AsmDebuggerPanelProps) {
  const cpuRef = useRef<HackCPU | null>(null);
  if (!cpuRef.current) {
    const instance = new HackCPU();
    instance.recordHistory = true;
    cpuRef.current = instance;
  }
  const [assembled, setAssembled] = useState<AssembleResult>(() => assemble(source));
  const [runningMode, setRunningMode] = useState<'idle' | 'normal' | 'fast'>('idle');
  const [speedHz, setSpeedHz] = useState(30);
  const [ramBase, setRamBase] = useState(defaultRamJump);
  const [ramJumpInput, setRamJumpInput] = useState(String(defaultRamJump));
  const [activeKey, setActiveKey] = useState(0);
  const [tickVersion, setTickVersion] = useState(0);
  const [subTab, setSubTab] = useState<'ram' | 'rom' | 'screen'>('ram');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<'info' | 'breakpoint' | 'error'>('info');
  const [lastStepTrace, setLastStepTrace] = useState<string | null>(null);
  const [changedRegs, setChangedRegs] = useState<ChangedRegsState>(NO_CHANGED_REGS);
  const [hoveredRamAddr, setHoveredRamAddr] = useState<number | null>(null);

  // Local breakpoint fallback when not controlled by parent
  const [internalBpLines, setInternalBpLines] = useState<Set<number>>(() => new Set());
  const effectiveBpLines = breakpointLines ?? internalBpLines;

  // Test case loader state
  const [selectedTestId, setSelectedTestId] = useState<string>('');
  const [phaseIndex, setPhaseIndex] = useState(0);

  const selectedTest = useMemo(
    () => debugTestCases.find((tc) => tc.id === selectedTestId) ?? null,
    [debugTestCases, selectedTestId]
  );

  // Clear selectedTestId if test list changes and no longer contains it
  useEffect(() => {
    if (selectedTestId && !debugTestCases.some((tc) => tc.id === selectedTestId)) {
      setSelectedTestId('');
      setPhaseIndex(0);
    }
  }, [debugTestCases, selectedTestId]);

  const addrToVarName = useMemo(() => {
    const map: Record<number, string> = {};
    for (const v of assembled.variables) {
      map[v.address] = v.name;
    }
    return map;
  }, [assembled.variables]);

  const pcToLabel = useMemo(() => {
    const map: Record<number, string> = {};
    for (const [label, addr] of Object.entries(assembled.labels)) {
      if (!(addr in map)) map[addr] = label;
    }
    return map;
  }, [assembled.labels]);

  // Map source line breakpoints -> ROM PC addresses (handles both instruction lines & label lines)
  const romBreakpoints = useMemo(() => {
    const set = new Set<number>();
    if (!assembled.ok) return set;
    const lineToLabelPc = new Map<number, number>();
    for (const [lbl, ln] of Object.entries(assembled.labelLines)) {
      const targetPc = assembled.labels[lbl];
      if (targetPc !== undefined) lineToLabelPc.set(ln, targetPc);
    }
    for (const line of effectiveBpLines) {
      const pc = assembled.lineToRom[line];
      if (pc !== undefined) {
        set.add(pc);
      } else {
        const labelPc = lineToLabelPc.get(line);
        if (labelPc !== undefined && labelPc < assembled.rom.length) {
          set.add(labelPc);
        }
      }
    }
    return set;
  }, [assembled, effectiveBpLines]);

  const romBreakpointsRef = useRef<ReadonlySet<number>>(romBreakpoints);
  romBreakpointsRef.current = romBreakpoints;

  const toggleBreakpointForLine = (line: number) => {
    if (onToggleBreakpointLine) {
      onToggleBreakpointLine(line);
    } else {
      setInternalBpLines((prev) => {
        const next = new Set(prev);
        if (next.has(line)) next.delete(line);
        else next.add(line);
        return next;
      });
    }
  };

  const toggleBreakpointForRom = (ins: AssembledInstruction) => {
    const isCurrentlySet = romBreakpoints.has(ins.romAddress);
    if (!isCurrentlySet) {
      toggleBreakpointForLine(ins.sourceLine);
      return;
    }
    // Remove every source line (instruction line or label line) currently mapping to this ROM PC
    const linesToRemove = new Set<number>();
    if (effectiveBpLines.has(ins.sourceLine)) {
      linesToRemove.add(ins.sourceLine);
    }
    for (const [lbl, ln] of Object.entries(assembled.labelLines)) {
      if (assembled.labels[lbl] === ins.romAddress && effectiveBpLines.has(ln)) {
        linesToRemove.add(ln);
      }
    }
    if (linesToRemove.size === 0) {
      toggleBreakpointForLine(ins.sourceLine);
      return;
    }
    for (const ln of linesToRemove) {
      toggleBreakpointForLine(ln);
    }
  };

  const handleClearAllBreakpoints = () => {
    if (onClearBreakpoints) {
      onClearBreakpoints();
    } else {
      setInternalBpLines(new Set());
    }
  };

  const syncPcLine = (asm: AssembleResult) => {
    const pc = cpuRef.current!.PC;
    if (asm.ok && pc >= 0 && pc < asm.romToLine.length) {
      onActivePcLineChange?.(asm.romToLine[pc]);
    } else {
      onActivePcLineChange?.(null);
    }
  };

  const applyRamMap = (cpu: HackCPU, map?: RamMap): number | null => {
    if (!map) return null;
    const expanded = expandMemoryMap(map);
    let kbdUpdated: number | null = null;
    for (const cell of expanded.cells) {
      cpu.writeRam(cell.address, cell.value);
      if (cell.address === KBD_ADDRESS) kbdUpdated = cell.value;
    }
    for (const range of expanded.ranges) {
      cpu.fillRamRange(range.startAddress, range.endAddress, range.value);
      if (range.startAddress <= KBD_ADDRESS && range.endAddress >= KBD_ADDRESS) {
        kbdUpdated = range.value;
      }
    }
    return kbdUpdated;
  };

  const resetCpu = (src = source, testToLoad: TestCase | null = selectedTest) => {
    setRunningMode('idle');
    const res = assemble(src);
    setAssembled(res);
    const cpu = cpuRef.current!;
    cpu.recordHistory = true;
    cpu.reset(res.ok ? res.rom : new Uint16Array(0));

    let nextKey = 0;
    if (testToLoad) {
      const k1 = applyRamMap(cpu, testToLoad.in);
      if (k1 !== null) nextKey = k1;
      if (testToLoad.steps && testToLoad.steps.length > 0) {
        const k2 = applyRamMap(cpu, testToLoad.steps[0].in);
        if (k2 !== null) nextKey = k2;
      }
      setPhaseIndex(0);
      setActiveKey(nextKey);
      cpu.setKey(nextKey);
    } else {
      if (initialRam) {
        for (const [k, v] of Object.entries(initialRam)) {
          const addr = Number(k);
          if (addr >= 0 && addr <= MAX_RAM_ADDRESS) cpu.writeRam(addr, v);
        }
      }
      setPhaseIndex(0);
      cpu.setKey(activeKey);
    }

    setLastStepTrace(null);
    setChangedRegs(NO_CHANGED_REGS);
    if (!res.ok) {
      setStatusKind('error');
      setStatusMsg(`Assembly error on line ${res.errors[0]?.line ?? 1}`);
    } else if (testToLoad) {
      setStatusKind('info');
      setStatusMsg(
        testToLoad.steps && testToLoad.steps.length > 0
          ? `Loaded test "${testToLoad.name}" — Phase 1/${testToLoad.steps.length} ready.`
          : `Loaded test "${testToLoad.name}" into RAM.`
      );
    } else {
      setStatusKind('info');
      setStatusMsg(null);
    }
    syncPcLine(res);
    setTickVersion((v) => v + 1);
  };

  // Re-assemble & reset when source changes
  useEffect(() => {
    resetCpu(source, selectedTest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  useEffect(() => {
    setRamBase(defaultRamJump);
    setRamJumpInput(String(defaultRamJump));
  }, [defaultRamJump]);

  // Run loop (supports live breakpoints in both Run and Fast Run)
  useEffect(() => {
    if (runningMode === 'idle' || !assembled.ok) return;
    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const cpu = cpuRef.current!;
      const dt = Math.max(1, now - lastTime);
      lastTime = now;

      const batchSize =
        runningMode === 'fast'
          ? 25000
          : Math.max(1, Math.round((speedHz * dt) / 1000));

      const beforeA = cpu.A;
      const beforeD = cpu.D;
      const beforeM = cpu.getM();
      const beforePC = cpu.PC;
      const singleIns = assembled.instructions[beforePC];

      const res = cpu.runBatch(batchSize, {
        stopOnHaltLoop: runningMode === 'normal',
        trackModified: true,
        recordHistory: true,
        breakpoints: romBreakpointsRef.current,
      });

      setChangedRegs({
        A: cpu.A !== beforeA,
        D: cpu.D !== beforeD,
        M: cpu.getM() !== beforeM,
        PC: cpu.PC !== beforePC,
      });

      if (res.steps === 1 && singleIns) {
        const jumped =
          singleIns.kind === 'C' && Boolean(singleIns.jump) && cpu.PC !== ((beforePC + 1) & 0x7fff);
        setLastStepTrace(
          describeExecutedStep(
            singleIns,
            cpu,
            {
              ok: true,
              kind: singleIns.kind,
              pcBefore: beforePC,
              pcAfter: cpu.PC,
              hasJump: singleIns.kind === 'C' && Boolean(singleIns.jump),
              jumped,
              writesDest: singleIns.kind === 'C' && Boolean(singleIns.dest),
            },
            addrToVarName,
            pcToLabel
          )
        );
      } else if (res.steps > 1) {
        setLastStepTrace(
          `Executed ${res.steps.toLocaleString()} cycles → PC ${cpu.PC} (total ${cpu.cycles.toLocaleString()})`
        );
      }

      syncPcLine(assembled);
      setTickVersion((v) => v + 1);

      if (res.stopped) {
        if (res.reason === 'breakpoint') {
          const bpLine = assembled.romToLine[cpu.PC];
          setStatusKind('breakpoint');
          setStatusMsg(
            `Paused at breakpoint PC=${cpu.PC}${bpLine ? ` (line ${bpLine})` : ''}`
          );
          setRunningMode('idle');
          return;
        }
        if (res.reason === 'halt') {
          setStatusKind('info');
          setStatusMsg(`Halted at PC=${cpu.PC} after ${cpu.cycles.toLocaleString()} cycles`);
          setRunningMode('idle');
          return;
        }
        if (res.reason === 'eof') {
          setStatusKind('info');
          setStatusMsg(`Reached end of ROM (PC=${cpu.PC})`);
          setRunningMode('idle');
          return;
        }
        if (res.reason === 'error') {
          setStatusKind('error');
          setStatusMsg(cpu.lastError ?? 'CPU runtime error');
          setRunningMode('idle');
          return;
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningMode, speedHz, assembled, addrToVarName, pcToLabel]);

  const handleStep = () => {
    if (!assembled.ok) return;
    setRunningMode('idle');
    const cpu = cpuRef.current!;
    const beforeA = cpu.A;
    const beforeD = cpu.D;
    const beforeM = cpu.getM();
    const beforePC = cpu.PC;
    const ins = assembled.instructions[beforePC];

    const res = cpu.step(true, true);
    setChangedRegs({
      A: cpu.A !== beforeA,
      D: cpu.D !== beforeD,
      M: cpu.getM() !== beforeM,
      PC: cpu.PC !== beforePC,
    });

    if (!res.ok) {
      setStatusKind('error');
      setStatusMsg(res.error ?? 'Execution error');
    } else {
      setStatusKind('info');
      setStatusMsg(null);
      setLastStepTrace(describeExecutedStep(ins, cpu, res, addrToVarName, pcToLabel));
    }
    syncPcLine(assembled);
    setTickVersion((v) => v + 1);
  };

  const handleStepBack = () => {
    if (!assembled.ok || runningMode !== 'idle') return;
    const cpu = cpuRef.current!;
    if (!cpu.canStepBack) return;

    const beforeA = cpu.A;
    const beforeD = cpu.D;
    const beforeM = cpu.getM();
    const beforePC = cpu.PC;

    const ok = cpu.stepBack();
    if (!ok) return;

    setChangedRegs({
      A: cpu.A !== beforeA,
      D: cpu.D !== beforeD,
      M: cpu.getM() !== beforeM,
      PC: cpu.PC !== beforePC,
    });
    setStatusKind('info');
    setStatusMsg(null);
    const restoredIns = assembled.instructions[cpu.PC];
    setLastStepTrace(
      `Stepped back → PC ${cpu.PC}${restoredIns ? `: ${restoredIns.rawText}` : ''} (cycle ${cpu.cycles.toLocaleString()})`
    );
    syncPcLine(assembled);
    setTickVersion((v) => v + 1);
  };

  const handleKeyChange = (code: number) => {
    setActiveKey(code);
    cpuRef.current!.setKey(code);
    setTickVersion((v) => v + 1);
  };

  const handleSelectDebugTest = (testId: string) => {
    setSelectedTestId(testId);
    const tc = debugTestCases.find((t) => t.id === testId) ?? null;
    resetCpu(source, tc);
    if (tc?.expectScreen || tc?.steps?.some((s) => s.expectScreen)) {
      setSubTab('screen');
    }
  };

  const handleApplyNextPhase = () => {
    if (!selectedTest?.steps) return;
    const nextIdx = phaseIndex + 1;
    if (nextIdx >= selectedTest.steps.length) return;
    const step = selectedTest.steps[nextIdx];
    const cpu = cpuRef.current!;
    const kbdVal = applyRamMap(cpu, step.in);
    if (kbdVal !== null) {
      setActiveKey(kbdVal);
      cpu.setKey(kbdVal);
    }
    setPhaseIndex(nextIdx);
    setStatusKind('info');
    setStatusMsg(
      `Applied Phase ${nextIdx + 1}/${selectedTest.steps.length} IN (${formatPhaseInSummary(step.in)})${step.description ? ` — ${step.description}` : ''}`
    );
    setTickVersion((v) => v + 1);
  };

  const cpu = cpuRef.current!;
  const visibleRamRows = 24;
  const safeBase = Math.max(0, Math.min(MAX_RAM_ADDRESS - visibleRamRows + 1, ramBase));
  const nextStepText = describeNextInstruction(cpu.PC, assembled, addrToVarName, pcToLabel);
  const totalBpCount = romBreakpoints.size;

  return (
    <div className="flex h-full flex-col gap-2.5 overflow-y-auto p-3 text-xs">
      {/* Execution Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 p-2">
        <button
          type="button"
          disabled={!assembled.ok || runningMode !== 'idle' || !cpu.canStepBack}
          onClick={handleStepBack}
          title="Step back 1 cycle"
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <StepBack className="h-3.5 w-3.5 text-sky-400" />
          Step Back
        </button>

        <button
          type="button"
          disabled={!assembled.ok}
          onClick={handleStep}
          title="Step forward 1 cycle"
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
        >
          <StepForward className="h-3.5 w-3.5 text-amber-400" />
          Step
        </button>

        {runningMode === 'idle' ? (
          <>
            <button
              type="button"
              disabled={!assembled.ok}
              onClick={() => {
                setStatusMsg(null);
                setRunningMode('normal');
              }}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Run
            </button>
            <button
              type="button"
              disabled={!assembled.ok}
              onClick={() => {
                setStatusMsg(null);
                setRunningMode('fast');
              }}
              className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
            >
              <FastForward className="h-3.5 w-3.5" />
              Fast Run
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setRunningMode('idle')}
            className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
          >
            <Pause className="h-3.5 w-3.5" />
            Pause
          </button>
        )}

        <button
          type="button"
          onClick={() => resetCpu(source, selectedTest)}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300 hover:bg-slate-700"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>

        {totalBpCount > 0 && (
          <button
            type="button"
            onClick={handleClearAllBreakpoints}
            title="Clear all breakpoints"
            className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25"
          >
            <CircleDot className="h-3 w-3 text-rose-400" />
            Breakpoints ({totalBpCount}) · Clear
            <X className="h-3 w-3" />
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          {debugTestCases.length > 0 && (
            <div className="flex items-center gap-1">
              <FlaskConical className="h-3.5 w-3.5 text-sky-400" />
              <select
                aria-label="Load Test into Debugger"
                value={selectedTestId}
                onChange={(e) => handleSelectDebugTest(e.target.value)}
                className="max-w-[180px] rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
              >
                <option value="">Load Test: Clean RAM</option>
                {debugTestCases.map((tc, i) => (
                  <option key={tc.id} value={tc.id}>
                    #{i + 1}: {tc.name}
                    {tc.steps && tc.steps.length > 0 ? ` (${tc.steps.length} phases)` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <span>Speed</span>
            <input
              type="range"
              min={2}
              max={500}
              value={speedHz}
              onChange={(e) => setSpeedHz(Number(e.target.value))}
              className="w-20 accent-emerald-500"
            />
          </div>
        </div>
      </div>

      {/* Multi-Phase Test Step Bar */}
      {selectedTest?.steps && selectedTest.steps.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
          <div className="min-w-0">
            <span className="font-semibold text-sky-300">
              Phase {phaseIndex + 1}/{selectedTest.steps.length}
            </span>
            {selectedTest.steps[phaseIndex]?.description && (
              <span className="ml-1.5 text-slate-300">
                — {selectedTest.steps[phaseIndex].description}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={phaseIndex + 1 >= selectedTest.steps.length}
            onClick={handleApplyNextPhase}
            className="shrink-0 rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {phaseIndex + 1 < selectedTest.steps.length
              ? `Apply Next Phase IN (${formatPhaseInSummary(selectedTest.steps[phaseIndex + 1]?.in)})`
              : 'Final Phase Active'}
          </button>
        </div>
      )}

      {statusMsg && (
        <div
          className={`rounded border px-2.5 py-1.5 text-[11px] ${
            statusKind === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : statusKind === 'breakpoint'
                ? 'border-amber-400/50 bg-amber-500/15 font-medium text-amber-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
          }`}
        >
          {statusMsg}
        </div>
      )}

      {/* Registers (16-bit A / D / M with grouped binary + PC & Cycles) */}
      <div className="space-y-1.5 font-mono-code">
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { label: 'A', val: cpu.A, changed: changedRegs.A },
            { label: 'D', val: cpu.D, changed: changedRegs.D },
            { label: 'M', val: cpu.getM(), changed: changedRegs.M },
          ].map((reg) => (
            <div
              key={reg.label}
              title={`${reg.label} = ${formatHoverBinarySummary(reg.val)}`}
              className={`rounded border px-2 py-1.5 text-center transition-colors ${
                reg.changed
                  ? 'border-amber-400/70 bg-amber-500/15 ring-1 ring-amber-400/30'
                  : 'border-slate-800 bg-slate-950/80'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span className="font-semibold text-slate-400">{reg.label}</span>
                <span>{toHex16(reg.val)}</span>
              </div>
              <div
                className={`text-sm leading-tight font-semibold ${
                  reg.changed ? 'text-amber-200' : 'text-emerald-300'
                }`}
              >
                {reg.val}
              </div>
              <div className="mt-0.5 truncate text-[10px] tracking-tight text-slate-500">
                {toBin16Grouped(reg.val)}
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div
            className={`flex items-center justify-between rounded border px-2.5 py-1 transition-colors ${
              changedRegs.PC
                ? 'border-amber-400/70 bg-amber-500/15 ring-1 ring-amber-400/30'
                : 'border-slate-800 bg-slate-950/80'
            }`}
          >
            <span className="text-[10px] font-semibold text-slate-400">PC</span>
            <span className={`font-semibold ${changedRegs.PC ? 'text-amber-200' : 'text-emerald-300'}`}>
              {cpu.PC}
              {pcToLabel[cpu.PC] && (
                <span className="ml-1.5 rounded bg-slate-800 px-1 py-0.5 text-[9px] text-amber-300">
                  {pcToLabel[cpu.PC]}
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/80 px-2.5 py-1">
            <span className="text-[10px] font-semibold text-slate-400">Cycles</span>
            <span className="font-semibold text-emerald-300">
              {cpu.cycles.toLocaleString()}
              {cpu.historyLength > 0 && (
                <span
                  className="ml-1.5 text-[10px] font-normal text-slate-500"
                  title={`${cpu.historyLength} step${cpu.historyLength === 1 ? '' : 's'} available in Step Back buffer`}
                >
                  (↶{cpu.historyLength})
                </span>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Live Step-by-Step Execution Trace Strip */}
      <div className="space-y-0.5 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 font-mono-code text-[11px]">
        <div className="flex items-baseline gap-1.5 truncate">
          <span className="shrink-0 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Last
          </span>
          <span className="truncate text-slate-200">
            {lastStepTrace ?? 'Ready — click Step, Run, or Fast Run'}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5 truncate">
          <span className="shrink-0 text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
            Next
          </span>
          <span className="truncate text-amber-200">{nextStepText}</span>
        </div>
      </div>

      {/* Variables Watch Pills (allocated from RAM[16]) */}
      {assembled.variables.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2">
          <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            <span>Variables Watch ({assembled.variables.length})</span>
            <span className="font-normal normal-case text-slate-500">
              Click label to jump · Edit value inline
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono-code">
            {assembled.variables.map((v) => {
              const val = cpu.ram[v.address];
              const isJustWritten = cpu.lastWrittenRamAddr === v.address;
              const isModified = cpu.modifiedRam.has(v.address);
              return (
                <div
                  key={v.address}
                  title={`${v.address}(${v.name}) = ${formatHoverBinarySummary(val)}`}
                  className={`group relative inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                    isJustWritten
                      ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40'
                      : isModified
                        ? 'border-amber-500/40 bg-amber-500/10 text-slate-100'
                        : 'border-slate-700/80 bg-slate-950/80 text-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setRamBase(v.address);
                      setRamJumpInput(String(v.address));
                      setSubTab('ram');
                    }}
                    title={`Jump to RAM[${v.address}] · ${formatHoverBinarySummary(val)}`}
                    className="font-semibold text-violet-300 hover:text-violet-200 hover:underline"
                  >
                    {v.address}({v.name})
                  </button>
                  <span className="text-slate-500">=</span>
                  <input
                    type="number"
                    aria-label={`Value of ${v.address}(${v.name})`}
                    title={formatHoverBinarySummary(val)}
                    value={val}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) {
                        cpu.writeRam(v.address, n);
                        setTickVersion((ver) => ver + 1);
                      }
                    }}
                    className="w-16 rounded border border-transparent bg-transparent px-1 text-right text-emerald-300 hover:border-slate-700 focus:border-emerald-500 focus:bg-slate-900 focus:outline-none"
                  />
                  {/* Instant 16-bit binary + hex hover popover */}
                  <div className="pointer-events-none invisible absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-200 opacity-0 shadow-xl transition-opacity group-hover:visible group-hover:opacity-100">
                    <span className="text-emerald-300">{val}</span>
                    <span className="mx-1 text-slate-500">·</span>
                    <span className="text-sky-300">{toHex16(val)}</span>
                    <span className="mx-1 text-slate-500">·</span>
                    <span className="text-slate-300">{toBin16Grouped(val)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Inspector Sub-Tabs */}
      <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
        {(
          [
            ['ram', 'RAM Inspector'],
            ['rom', `ROM (${assembled.rom.length})${totalBpCount > 0 ? ` · ${totalBpCount} BP` : ''}`],
            ['screen', 'Screen & Keyboard'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`flex-1 rounded-md py-1 font-medium transition ${
              subTab === id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'ram' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            {QUICK_JUMPS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setRamBase(q.addr);
                  setRamJumpInput(String(q.addr));
                }}
                className={`rounded border px-2 py-0.5 font-mono-code text-[10px] ${
                  safeBase === q.addr
                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {q.label}
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number(ramJumpInput);
                if (Number.isInteger(n) && n >= 0 && n <= MAX_RAM_ADDRESS) {
                  setRamBase(n);
                }
              }}
              className="ml-auto flex items-center gap-1"
            >
              <input
                type="text"
                value={ramJumpInput}
                onChange={(e) => setRamJumpInput(e.target.value)}
                className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono-code text-[11px] text-slate-200"
                placeholder="Addr"
              />
              <button
                type="submit"
                className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                Go
              </button>
            </form>
          </div>

          <div
            className="max-h-72 overflow-y-auto rounded border border-slate-800"
            onMouseLeave={() => setHoveredRamAddr(null)}
          >
            <table className="w-full border-collapse font-mono-code text-[11px]">
              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                <tr>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Addr</th>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Dec (Edit)</th>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Hex</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: visibleRamRows }, (_, idx) => {
                  const addr = safeBase + idx;
                  const val = cpu.ram[addr];
                  const isModified = cpu.modifiedRam.has(addr);
                  const isLast = cpu.lastWrittenRamAddr === addr;
                  const isVar = Boolean(addrToVarName[addr]);
                  const cellLabel = formatRamCellLabel(addr, addrToVarName);
                  return (
                    <tr
                      key={addr}
                      title={`${cellLabel}: ${formatHoverBinarySummary(val)}`}
                      onMouseEnter={() => setHoveredRamAddr(addr)}
                      className={
                        isLast
                          ? 'bg-emerald-500/20 hover:bg-emerald-500/25'
                          : isModified
                            ? 'bg-amber-500/10 hover:bg-amber-500/15'
                            : 'bg-slate-950/30 hover:bg-slate-900/70'
                      }
                    >
                      <td
                        className={`border-b border-slate-800/60 px-2 py-0.5 ${
                          isVar ? 'font-semibold text-violet-300' : 'text-slate-400'
                        }`}
                      >
                        {cellLabel}
                      </td>
                      <td className="border-b border-slate-800/60 px-2 py-0.5">
                        <input
                          type="number"
                          title={formatHoverBinarySummary(val)}
                          value={val}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              cpu.writeRam(addr, n);
                              setTickVersion((v) => v + 1);
                            }
                          }}
                          className="w-24 rounded border border-transparent bg-transparent px-1 text-slate-100 hover:border-slate-700 focus:border-emerald-500 focus:bg-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="border-b border-slate-800/60 px-2 py-0.5 text-slate-400">
                        {toHex16(val)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Live 16-Bit Binary Hover Inspector Strip */}
          <div className="flex items-center justify-between gap-2 rounded border border-slate-800/90 bg-slate-950/80 px-2.5 py-1 font-mono-code text-[11px]">
            {hoveredRamAddr !== null ? (
              <>
                <span className="truncate text-slate-400">
                  RAM[{formatRamCellLabel(hoveredRamAddr, addrToVarName)}]
                </span>
                <span className="shrink-0 text-slate-200">
                  <span className="text-emerald-300">{cpu.ram[hoveredRamAddr]}</span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span className="text-sky-300">{toHex16(cpu.ram[hoveredRamAddr])}</span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span className="text-amber-200">{toBin16Grouped(cpu.ram[hoveredRamAddr])}</span>
                </span>
              </>
            ) : (
              <span className="text-[10px] text-slate-500">
                Hover any RAM row or variable pill to inspect 16-bit hex &amp; grouped binary
              </span>
            )}
          </div>
        </div>
      )}

      {subTab === 'rom' && (
        <div className="max-h-80 overflow-y-auto rounded border border-slate-800">
          <table className="w-full border-collapse font-mono-code text-[11px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="w-8 border-b border-slate-800 px-1.5 py-1 text-center" title="Toggle Breakpoint">
                  BP
                </th>
                <th className="border-b border-slate-800 px-2 py-1 text-left">PC</th>
                <th className="border-b border-slate-800 px-2 py-1 text-left">Instruction</th>
                <th className="border-b border-slate-800 px-2 py-1 text-left">Binary</th>
              </tr>
            </thead>
            <tbody>
              {assembled.instructions.map((ins) => {
                const isActive = ins.romAddress === cpu.PC;
                const hasBp = romBreakpoints.has(ins.romAddress);
                const lbl = pcToLabel[ins.romAddress];
                return (
                  <tr
                    key={ins.romAddress}
                    className={
                      isActive
                        ? 'bg-amber-500/20 text-amber-200'
                        : hasBp
                          ? 'bg-rose-500/10 text-slate-200'
                          : 'bg-slate-950/30 text-slate-300'
                    }
                  >
                    <td className="border-b border-slate-800/60 px-1.5 py-0.5 text-center">
                      <button
                        type="button"
                        onClick={() => toggleBreakpointForRom(ins)}
                        title={
                          hasBp
                            ? `Remove breakpoint at PC=${ins.romAddress} (line ${ins.sourceLine})`
                            : `Set breakpoint at PC=${ins.romAddress} (line ${ins.sourceLine})`
                        }
                        className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-rose-500/20"
                      >
                        <span
                          className={`block h-2.5 w-2.5 rounded-full transition ${
                            hasBp
                              ? 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.8)]'
                              : 'border border-slate-700 bg-transparent hover:border-rose-400'
                          }`}
                        />
                      </button>
                    </td>
                    <td className="border-b border-slate-800/60 px-2 py-0.5 whitespace-nowrap">
                      {isActive ? '▶ ' : ''}
                      {ins.romAddress}
                      {lbl && (
                        <span className="ml-1.5 rounded bg-slate-800 px-1 text-[10px] text-amber-300">
                          {lbl}
                        </span>
                      )}
                    </td>
                    <td className="border-b border-slate-800/60 px-2 py-0.5">{ins.rawText}</td>
                    <td className="border-b border-slate-800/60 px-2 py-0.5 text-slate-500">
                      {ins.word.toString(2).padStart(16, '0')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'screen' && (
        <div className="space-y-2.5">
          <ScreenCanvas
            buffer={cpu.ram.subarray(SCREEN_BASE, SCREEN_BASE + 8192)}
            version={cpu.screenVersion + tickVersion}
          />
          <KeyboardPad activeKey={activeKey} onKeyChange={handleKeyChange} />
        </div>
      )}
    </div>
  );
}
