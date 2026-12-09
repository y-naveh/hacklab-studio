import { parseHDL } from './hdlParser';
import {
  ChipSpec,
  createStandardPartRuntime,
  isStandardChipName,
  maskBits,
  PartRuntime,
  STANDARD_CHIPS,
} from './standardChips';
import { Diagnostic, PinDef, StandardChipName } from './types';

export interface CompileOptions {
  expectedName?: string;
  expectedInputs?: PinDef[];
  expectedOutputs?: PinDef[];
  allowedParts?: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  /** Optional custom user-attached .hdl files (keyed by chip name) for Vanilla Workbench composition. */
  customChips?: Record<string, string>;
  /** Internal recursion guard for custom chip compilation. */
  _compilingStack?: string[];
}

interface InputBinding {
  inPin: string;
  dstStart: number;
  width: number;
  sourceKind: 'const' | 'chipIn' | 'wire';
  constVal?: number;
  sourceName?: string;
  srcStart: number;
}

interface OutputBinding {
  outPin: string;
  srcStart: number;
  width: number;
  targetKind: 'chipOut' | 'wire';
  targetName: string;
  dstStart: number;
}

interface CompiledPart {
  index: number;
  name: string;
  spec: ChipSpec;
  runtimeFactory: () => PartRuntime;
  line: number;
  inputBindings: InputBinding[];
  inputBindingsByPin: Record<string, InputBinding[]>;
  outputBindingsByPin: Record<string, OutputBinding[]>;
}

interface TopoNode {
  partIdx: number;
  outPin: string;
  outWidth: number;
}

export interface HdlLiveSignalEntry {
  value: number;
  width: number;
}

export interface HdlLiveSignalSnapshot {
  inputs: Record<string, HdlLiveSignalEntry>;
  outputs: Record<string, HdlLiveSignalEntry>;
  internals: Record<string, HdlLiveSignalEntry>;
  timeLabel: string;
  /** Per-part output pin values keyed by deterministic schematic node ID (`PartName_1`, ...). */
  partOutputs?: Record<string, Record<string, HdlLiveSignalEntry>>;
}

export interface CompileResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  simulator: ChipSimulator | null;
  gateCost: number;
  criticalDepth: number;
  partCounts: Record<string, number>;
}

export class ChipSimulator {
  readonly name: string;
  readonly inputs: PinDef[];
  readonly outputs: PinDef[];
  readonly internalWireDefs: PinDef[];
  readonly gateCost: number;
  readonly criticalDepth: number;
  readonly partCounts: Record<string, number>;
  readonly clocked: boolean;

  private readonly parts: CompiledPart[];
  private readonly runtimes: PartRuntime[];
  private readonly topoOrder: TopoNode[];
  private readonly chipInputs: Record<string, number> = {};
  private readonly chipOutputs: Record<string, number> = {};
  private readonly internalWires: Record<string, number> = {};
  private readonly partInputValues: Record<string, number>[];
  private readonly partOutputValues: Record<string, number>[];
  private readonly inputWidthMap: Record<string, number> = {};
  private readonly outputWidthMap: Record<string, number> = {};

  private _cycle = 0;
  private _isHalfCycle = false;

  constructor(params: {
    name: string;
    inputs: PinDef[];
    outputs: PinDef[];
    internalWireDefs: PinDef[];
    parts: CompiledPart[];
    topoOrder: TopoNode[];
    gateCost: number;
    criticalDepth: number;
    partCounts: Record<string, number>;
  }) {
    this.name = params.name;
    this.inputs = params.inputs;
    this.outputs = params.outputs;
    this.internalWireDefs = params.internalWireDefs;
    this.parts = params.parts;
    this.topoOrder = params.topoOrder;
    this.gateCost = params.gateCost;
    this.criticalDepth = params.criticalDepth;
    this.partCounts = params.partCounts;
    this.clocked = params.parts.some((p) => p.spec.clocked);

    for (const p of this.inputs) {
      this.chipInputs[p.name] = 0;
      this.inputWidthMap[p.name] = p.width;
    }
    for (const p of this.outputs) {
      this.chipOutputs[p.name] = 0;
      this.outputWidthMap[p.name] = p.width;
    }
    for (const w of this.internalWireDefs) {
      this.internalWires[w.name] = 0;
    }

    this.runtimes = this.parts.map((p) => p.runtimeFactory());
    this.partInputValues = this.parts.map((p) => {
      const obj: Record<string, number> = {};
      for (const inp of p.spec.inputs) obj[inp.name] = 0;
      return obj;
    });
    this.partOutputValues = this.parts.map((p) => {
      const obj: Record<string, number> = {};
      for (const out of p.spec.outputs) obj[out.name] = 0;
      return obj;
    });

    this.eval();
  }

  get cycle(): number {
    return this._cycle;
  }

  get isHalfCycle(): boolean {
    return this._isHalfCycle;
  }

  get timeLabel(): string {
    return this._isHalfCycle ? `${this._cycle}+` : `${this._cycle}`;
  }

  setInput(name: string, value: number): void {
    const w = this.inputWidthMap[name];
    if (w === undefined) return;
    this.chipInputs[name] = value & maskBits(w);
  }

  getInput(name: string): number {
    return this.chipInputs[name] ?? 0;
  }

  getInputs(): Record<string, number> {
    return { ...this.chipInputs };
  }

  getOutput(name: string): number {
    return this.chipOutputs[name] ?? 0;
  }

  getOutputs(): Record<string, number> {
    return { ...this.chipOutputs };
  }

  getInternalPins(): Array<{ name: string; width: number; value: number }> {
    return this.internalWireDefs.map((w) => ({
      name: w.name,
      width: w.width,
      value: this.internalWires[w.name] ?? 0,
    }));
  }

  getLiveSignalSnapshot(): HdlLiveSignalSnapshot {
    const inputs: Record<string, HdlLiveSignalEntry> = {};
    for (const p of this.inputs) {
      inputs[p.name] = {
        value: (this.chipInputs[p.name] ?? 0) & maskBits(p.width),
        width: p.width,
      };
    }

    const outputs: Record<string, HdlLiveSignalEntry> = {};
    for (const p of this.outputs) {
      outputs[p.name] = {
        value: (this.chipOutputs[p.name] ?? 0) & maskBits(p.width),
        width: p.width,
      };
    }

    const internals: Record<string, HdlLiveSignalEntry> = {};
    for (const w of this.internalWireDefs) {
      internals[w.name] = {
        value: (this.internalWires[w.name] ?? 0) & maskBits(w.width),
        width: w.width,
      };
    }

    const partOutputs: Record<string, Record<string, HdlLiveSignalEntry>> = {};
    const typeCounters: Record<string, number> = {};
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      typeCounters[part.name] = (typeCounters[part.name] ?? 0) + 1;
      const nodeId = `${part.name}_${typeCounters[part.name]}`;
      const pinMap: Record<string, HdlLiveSignalEntry> = {};
      for (const outPin of part.spec.outputs) {
        pinMap[outPin.name] = {
          value: (this.partOutputValues[i][outPin.name] ?? 0) & maskBits(outPin.width),
          width: outPin.width,
        };
      }
      partOutputs[nodeId] = pinMap;
    }

    return {
      inputs,
      outputs,
      internals,
      timeLabel: this.timeLabel,
      partOutputs,
    };
  }

  private gatherPartPin(partIdx: number, inPin: string): void {
    const part = this.parts[partIdx];
    const bindings = part.inputBindingsByPin[inPin];
    if (!bindings || bindings.length === 0) {
      this.partInputValues[partIdx][inPin] = 0;
      return;
    }
    let acc = 0;
    for (let i = 0; i < bindings.length; i++) {
      const b = bindings[i];
      let bits = 0;
      if (b.sourceKind === 'const') {
        bits = b.constVal!;
      } else if (b.sourceKind === 'chipIn') {
        bits = (this.chipInputs[b.sourceName!] >>> b.srcStart) & maskBits(b.width);
      } else {
        bits = (this.internalWires[b.sourceName!] >>> b.srcStart) & maskBits(b.width);
      }
      acc |= bits << b.dstStart;
    }
    this.partInputValues[partIdx][inPin] = acc;
  }

  eval(): void {
    for (let i = 0; i < this.outputs.length; i++) {
      this.chipOutputs[this.outputs[i].name] = 0;
    }

    for (let n = 0; n < this.topoOrder.length; n++) {
      const node = this.topoOrder[n];
      const part = this.parts[node.partIdx];
      const deps = part.spec.outputDeps[node.outPin] ?? [];
      for (let d = 0; d < deps.length; d++) {
        this.gatherPartPin(node.partIdx, deps[d]);
      }

      const val =
        this.runtimes[node.partIdx].evalOutput(
          node.outPin,
          this.partInputValues[node.partIdx]
        ) & maskBits(node.outWidth);
      this.partOutputValues[node.partIdx][node.outPin] = val;

      const outBindings = part.outputBindingsByPin[node.outPin];
      if (outBindings) {
        for (let b = 0; b < outBindings.length; b++) {
          const ob = outBindings[b];
          const bits = (val >>> ob.srcStart) & maskBits(ob.width);
          if (ob.targetKind === 'wire') {
            this.internalWires[ob.targetName] = bits;
          } else {
            const m = maskBits(ob.width) << ob.dstStart;
            this.chipOutputs[ob.targetName] =
              (this.chipOutputs[ob.targetName] & ~m) | (bits << ob.dstStart);
          }
        }
      }
    }
  }

  tick(): void {
    this.eval();
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      if (!part.spec.clocked) continue;
      for (let j = 0; j < part.spec.inputs.length; j++) {
        this.gatherPartPin(i, part.spec.inputs[j].name);
      }
      this.runtimes[i].tick(this.partInputValues[i]);
    }
    this._isHalfCycle = true;
  }

  tock(): void {
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i].spec.clocked) {
        this.runtimes[i].tock();
      }
    }
    this._cycle += 1;
    this._isHalfCycle = false;
    this.eval();
  }

  tickTock(): void {
    this.tick();
    this.tock();
  }

  runCycles(count: number): void {
    for (let i = 0; i < count; i++) {
      this.tick();
      this.tock();
    }
  }

  reset(): void {
    for (const p of this.inputs) this.chipInputs[p.name] = 0;
    for (const p of this.outputs) this.chipOutputs[p.name] = 0;
    for (const w of this.internalWireDefs) this.internalWires[w.name] = 0;
    for (let i = 0; i < this.runtimes.length; i++) {
      this.runtimes[i].reset();
      for (const inp of this.parts[i].spec.inputs) {
        this.partInputValues[i][inp.name] = 0;
      }
      for (const out of this.parts[i].spec.outputs) {
        this.partOutputValues[i][out.name] = 0;
      }
    }
    this._cycle = 0;
    this._isHalfCycle = false;
    this.eval();
  }

  // === Hardware Inspection & Control Hooks ===

  loadRom(program: ArrayLike<number>): void {
    for (const rt of this.runtimes) {
      if (rt.rom) {
        rt.rom.fill(0);
        const len = Math.min(program.length, rt.rom.length);
        for (let i = 0; i < len; i++) {
          rt.rom[i] = program[i] & 0xffff;
        }
      }
    }
    this.eval();
  }

  getRom(): Uint16Array | null {
    for (const rt of this.runtimes) {
      if (rt.rom) return rt.rom;
    }
    return null;
  }

  getRamBuffer(): Int16Array | null {
    for (const rt of this.runtimes) {
      if (rt.ram && rt.ram.length >= 16384) return rt.ram;
    }
    for (const rt of this.runtimes) {
      if (rt.ram) return rt.ram;
    }
    return null;
  }

  setRam(addr: number, val: number): void {
    const buf = this.getRamBuffer();
    if (buf && addr >= 0 && addr < buf.length) {
      buf[addr] = val & 0xffff;
      this.eval();
    }
  }

  getRam(addr: number): number {
    const buf = this.getRamBuffer();
    if (buf && addr >= 0 && addr < buf.length) {
      return buf[addr] & 0xffff;
    }
    return 0;
  }

  getScreenBuffer(): Int16Array | null {
    for (const rt of this.runtimes) {
      if (rt.screen) return rt.screen;
    }
    return null;
  }

  setScreen(addr: number, val: number): void {
    const buf = this.getScreenBuffer();
    if (buf && addr >= 0 && addr < buf.length) {
      buf[addr] = val & 0xffff;
      this.eval();
    }
  }

  getScreen(addr: number): number {
    const buf = this.getScreenBuffer();
    if (buf && addr >= 0 && addr < buf.length) {
      return buf[addr] & 0xffff;
    }
    return 0;
  }

  setKeyboard(keyCode: number): void {
    const masked = keyCode & 0xffff;
    for (const rt of this.runtimes) {
      if (rt.keyboard) {
        rt.keyboard.keyCode = masked;
      }
    }
    this.eval();
  }

  getKeyboard(): number {
    for (const rt of this.runtimes) {
      if (rt.keyboard) return rt.keyboard.keyCode & 0xffff;
    }
    return 0;
  }

  getCpuRegisters(): { A: number; D: number; PC: number } | null {
    for (const rt of this.runtimes) {
      if (rt.getCpuRegisters) return rt.getCpuRegisters();
    }
    let A: number | undefined;
    let D: number | undefined;
    let PC: number | undefined;
    for (let i = 0; i < this.parts.length; i++) {
      const name = this.parts[i].name;
      const rt = this.runtimes[i];
      if (name === 'ARegister' && A === undefined && rt.getRegisterValue) {
        A = rt.getRegisterValue();
      } else if (name === 'DRegister' && D === undefined && rt.getRegisterValue) {
        D = rt.getRegisterValue();
      } else if (name === 'PC' && PC === undefined && rt.getRegisterValue) {
        PC = rt.getRegisterValue() & 0x7fff;
      }
    }
    if (A !== undefined || D !== undefined || PC !== undefined) {
      return { A: A ?? 0, D: D ?? 0, PC: PC ?? 0 };
    }
    return null;
  }

  /** Inspection hook for standard .tst scripts referencing ARegister[], DRegister[], PC[]. */
  getNamedPartRegister(partName: string): number | null {
    const regs = this.getCpuRegisters();
    if (partName === 'ARegister') return regs ? regs.A : null;
    if (partName === 'DRegister') return regs ? regs.D : null;
    if (partName === 'PC') return regs ? regs.PC : null;
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i].name === partName && this.runtimes[i].getRegisterValue) {
        return this.runtimes[i].getRegisterValue!();
      }
    }
    return null;
  }

  /** Inspection hook for standard .tst scripts referencing RAM16K[i], ROM32K[i], Screen[i], etc. */
  getNamedMemoryWord(partName: string, addr: number): number | null {
    if (partName === 'ROM32K') {
      const rom = this.getRom();
      return rom && addr >= 0 && addr < rom.length ? rom[addr] & 0xffff : 0;
    }
    if (partName === 'Screen') {
      const scr = this.getScreenBuffer();
      return scr && addr >= 0 && addr < scr.length ? scr[addr] & 0xffff : 0;
    }
    if (partName === 'RAM16K' || partName === 'Memory' || partName.startsWith('RAM')) {
      for (let i = 0; i < this.parts.length; i++) {
        if (this.parts[i].name === partName && this.runtimes[i].ram) {
          const buf = this.runtimes[i].ram!;
          return addr >= 0 && addr < buf.length ? buf[addr] & 0xffff : 0;
        }
      }
      const buf = this.getRamBuffer();
      if (buf && addr >= 0 && addr < buf.length) return buf[addr] & 0xffff;
      return 0;
    }
    return null;
  }

  setNamedMemoryWord(partName: string, addr: number, val: number): boolean {
    if (partName === 'Screen') {
      this.setScreen(addr, val);
      return true;
    }
    if (partName === 'RAM16K' || partName === 'Memory' || partName.startsWith('RAM')) {
      for (let i = 0; i < this.parts.length; i++) {
        if (this.parts[i].name === partName && this.runtimes[i].ram) {
          const buf = this.runtimes[i].ram!;
          if (addr >= 0 && addr < buf.length) {
            buf[addr] = val & 0xffff;
            this.eval();
            return true;
          }
        }
      }
      this.setRam(addr, val);
      return true;
    }
    return false;
  }

  hasHardwarePeripherals(): {
    hasRom: boolean;
    hasRam: boolean;
    hasScreen: boolean;
    hasKeyboard: boolean;
    hasCpuRegs: boolean;
  } {
    return {
      hasRom: this.getRom() !== null,
      hasRam: this.getRamBuffer() !== null,
      hasScreen: this.getScreenBuffer() !== null,
      hasKeyboard: this.runtimes.some((r) => Boolean(r.keyboard)),
      hasCpuRegs: this.getCpuRegisters() !== null,
    };
  }
}

/**
 * Compile a custom user-attached .hdl dependency into a ChipSpec + PartRuntime factory.
 */
function compileCustomChipDependency(
  name: string,
  customChips: Record<string, string>,
  stack: string[]
): { ok: true; spec: ChipSpec; factory: () => PartRuntime } | { ok: false; error: string } {
  if (stack.includes(name)) {
    return {
      ok: false,
      error: `Circular custom chip dependency detected: ${[...stack, name].join(' -> ')}.`,
    };
  }
  const src = customChips[name];
  if (!src) {
    return { ok: false, error: `Custom chip '${name}' source not found.` };
  }
  const compiled = compileHDL(src, {
    expectedName: name,
    customChips,
    _compilingStack: [...stack, name],
  });
  if (!compiled.ok || !compiled.simulator) {
    const firstErr = compiled.diagnostics[0]?.message ?? 'compilation failed';
    return { ok: false, error: `Custom chip '${name}' error: ${firstErr}` };
  }

  const template = compiled.simulator;
  const outputDeps: Record<string, string[]> = {};
  const outputDepth: Record<string, number> = {};
  const allInNames = template.inputs.map((p) => p.name);
  for (const out of template.outputs) {
    outputDeps[out.name] = template.clocked ? [] : allInNames;
    outputDepth[out.name] = template.clocked ? 0 : Math.max(1, template.criticalDepth);
  }

  const spec: ChipSpec = {
    name: template.name,
    inputs: template.inputs,
    outputs: template.outputs,
    clocked: template.clocked,
    gateCost: Math.max(1, template.gateCost),
    outputDeps,
    outputDepth,
    setupDepth: template.clocked ? Math.max(1, template.criticalDepth) : 0,
    description: `Custom workspace chip ${template.name}`,
  };

  const factory = (): PartRuntime => {
    const res = compileHDL(src, {
      expectedName: name,
      customChips,
      _compilingStack: [...stack, name],
    });
    const inst = res.simulator!;
    return {
      spec,
      ram: inst.getRamBuffer() ?? undefined,
      screen: inst.getScreenBuffer() ?? undefined,
      rom: inst.getRom() ?? undefined,
      evalOutput(outPin, inputs) {
        for (const p of inst.inputs) {
          inst.setInput(p.name, inputs[p.name] ?? 0);
        }
        inst.eval();
        return inst.getOutput(outPin);
      },
      tick(inputs) {
        for (const p of inst.inputs) {
          inst.setInput(p.name, inputs[p.name] ?? 0);
        }
        inst.tick();
      },
      tock() {
        inst.tock();
      },
      reset() {
        inst.reset();
      },
    };
  };

  return { ok: true, spec, factory };
}

export function compileHDL(source: string, options: CompileOptions = {}): CompileResult {
  const { chip, diagnostics } = parseHDL(source);
  const partCounts: Record<string, number> = {};

  if (!chip || diagnostics.some((d) => d.severity === 'error')) {
    return {
      ok: false,
      diagnostics,
      simulator: null,
      gateCost: 0,
      criticalDepth: 0,
      partCounts,
    };
  }

  const addError = (line: number, col: number, message: string, code: string, endCol?: number) => {
    diagnostics.push({
      severity: 'error',
      message,
      line,
      col,
      endLine: line,
      endCol: endCol ?? col + 1,
      code,
    });
  };

  // 1. Validate CHIP header against expected interface
  if (options.expectedName && chip.name !== options.expectedName) {
    addError(
      chip.nameLine,
      chip.nameCol,
      `CHIP name mismatch: expected '${options.expectedName}', found '${chip.name}'.`,
      'HEADER_CHIP_NAME',
      chip.nameCol + chip.name.length
    );
  }

  const inPinMap = new Map<string, number>();
  const outPinMap = new Map<string, number>();
  for (const p of chip.inputs) inPinMap.set(p.name, p.width);
  for (const p of chip.outputs) {
    if (inPinMap.has(p.name)) {
      addError(
        p.line,
        p.col,
        `Pin '${p.name}' cannot be declared in both IN and OUT.`,
        'HEADER_PIN_CONFLICT',
        p.col + p.name.length
      );
    }
    outPinMap.set(p.name, p.width);
  }

  if (options.expectedInputs) {
    const expMap = new Map(options.expectedInputs.map((p) => [p.name, p.width]));
    for (const exp of options.expectedInputs) {
      const actualWidth = inPinMap.get(exp.name);
      if (actualWidth === undefined) {
        addError(
          chip.nameLine,
          chip.nameCol,
          `Missing required IN pin '${exp.name}${exp.width > 1 ? `[${exp.width}]` : ''}'.`,
          'HEADER_MISSING_IN'
        );
      } else if (actualWidth !== exp.width) {
        const decl = chip.inputs.find((p) => p.name === exp.name)!;
        addError(
          decl.line,
          decl.col,
          `IN pin '${exp.name}' width mismatch: expected ${exp.width}, found ${actualWidth}.`,
          'HEADER_IN_WIDTH'
        );
      }
    }
    for (const act of chip.inputs) {
      if (!expMap.has(act.name)) {
        addError(
          act.line,
          act.col,
          `Unexpected IN pin '${act.name}'.`,
          'HEADER_EXTRA_IN',
          act.col + act.name.length
        );
      }
    }
  }

  if (options.expectedOutputs) {
    const expMap = new Map(options.expectedOutputs.map((p) => [p.name, p.width]));
    for (const exp of options.expectedOutputs) {
      const actualWidth = outPinMap.get(exp.name);
      if (actualWidth === undefined) {
        addError(
          chip.nameLine,
          chip.nameCol,
          `Missing required OUT pin '${exp.name}${exp.width > 1 ? `[${exp.width}]` : ''}'.`,
          'HEADER_MISSING_OUT'
        );
      } else if (actualWidth !== exp.width) {
        const decl = chip.outputs.find((p) => p.name === exp.name)!;
        addError(
          decl.line,
          decl.col,
          `OUT pin '${exp.name}' width mismatch: expected ${exp.width}, found ${actualWidth}.`,
          'HEADER_OUT_WIDTH'
        );
      }
    }
    for (const act of chip.outputs) {
      if (!expMap.has(act.name)) {
        addError(
          act.line,
          act.col,
          `Unexpected OUT pin '${act.name}'.`,
          'HEADER_EXTRA_OUT',
          act.col + act.name.length
        );
      }
    }
  }

  // 2. Validate parts, allowedParts, maxPartInstances, and wiring
  const allowedSet = options.allowedParts ? new Set<string>(options.allowedParts) : null;
  const customChipCache = new Map<string, { spec: ChipSpec; factory: () => PartRuntime }>();
  const compilingStack = options._compilingStack ?? [chip.name];

  interface WireDriver {
    partIdx: number;
    outPin: string;
    width: number;
    line: number;
    col: number;
  }

  interface WireReader {
    wireName: string;
    partIdx: number;
    partName: string;
    inPin: string;
    width: number;
    line: number;
    col: number;
    endCol: number;
  }

  const wireDrivers = new Map<string, WireDriver>();
  const wireOrder: string[] = [];
  const wireReaders: WireReader[] = [];
  const chipOutDrivenMasks: Record<string, number> = {};
  for (const p of chip.outputs) chipOutDrivenMasks[p.name] = 0;

  const compiledParts: CompiledPart[] = [];
  let gateCost = 0;

  for (let pIdx = 0; pIdx < chip.parts.length; pIdx++) {
    const part = chip.parts[pIdx];
    const isStd = isStandardChipName(part.name);
    const hasCustom = Boolean(
      !isStd &&
        options.customChips &&
        Object.prototype.hasOwnProperty.call(options.customChips, part.name)
    );

    if (!isStd && !hasCustom) {
      addError(
        part.line,
        part.col,
        `Unknown chip '${part.name}'. Use one of the 38 standard library chips or attach '${part.name}.hdl' to the workspace.`,
        'UNKNOWN_PART',
        part.col + part.name.length
      );
      continue;
    }

    if (allowedSet && !allowedSet.has(part.name)) {
      addError(
        part.line,
        part.col,
        `Chip '${part.name}' is not allowed by the active part constraints.`,
        'DISALLOWED_PART',
        part.col + part.name.length
      );
    }

    partCounts[part.name] = (partCounts[part.name] ?? 0) + 1;
    if (isStd) {
      const maxAllowed = options.maxPartInstances?.[part.name as StandardChipName];
      if (maxAllowed !== undefined && partCounts[part.name] > maxAllowed) {
        addError(
          part.line,
          part.col,
          `Exceeded maximum instances of '${part.name}' (limit: ${maxAllowed}).`,
          'MAX_INSTANCES_EXCEEDED',
          part.col + part.name.length
        );
      }
    }

    let spec: ChipSpec;
    let runtimeFactory: () => PartRuntime;

    if (isStd) {
      const stdName = part.name as StandardChipName;
      spec = STANDARD_CHIPS[stdName];
      runtimeFactory = () => createStandardPartRuntime(stdName);
    } else {
      let cached = customChipCache.get(part.name);
      if (!cached) {
        const res = compileCustomChipDependency(
          part.name,
          options.customChips!,
          compilingStack
        );
        if (!res.ok) {
          addError(part.line, part.col, res.error, 'CUSTOM_CHIP_ERROR', part.col + part.name.length);
          continue;
        }
        cached = { spec: res.spec, factory: res.factory };
        customChipCache.set(part.name, cached);
      }
      spec = cached.spec;
      runtimeFactory = cached.factory;
    }

    gateCost += spec.gateCost;

    const partInMap = new Map(spec.inputs.map((p) => [p.name, p.width]));
    const partOutMap = new Map(spec.outputs.map((p) => [p.name, p.width]));
    const partInDrivenMask: Record<string, number> = {};
    for (const inp of spec.inputs) partInDrivenMask[inp.name] = 0;

    const compiledIndex = compiledParts.length;
    const inputBindings: InputBinding[] = [];
    const inputBindingsByPin: Record<string, InputBinding[]> = {};
    const outputBindingsByPin: Record<string, OutputBinding[]> = {};

    for (const conn of part.connections) {
      const isPartIn = partInMap.has(conn.lhsPin);
      const isPartOut = partOutMap.has(conn.lhsPin);

      if (!isPartIn && !isPartOut) {
        addError(
          conn.line,
          conn.col,
          `Unknown pin '${conn.lhsPin}' on chip '${part.name}'.`,
          'UNKNOWN_PIN',
          conn.endCol
        );
        continue;
      }

      const lhsFullWidth = isPartIn ? partInMap.get(conn.lhsPin)! : partOutMap.get(conn.lhsPin)!;
      let lhsStart = 0;
      let lhsEnd = lhsFullWidth - 1;
      if (conn.lhsSlice) {
        lhsStart = conn.lhsSlice.start;
        lhsEnd = conn.lhsSlice.end;
        if (lhsStart < 0 || lhsEnd >= lhsFullWidth) {
          addError(
            conn.line,
            conn.col,
            `Bus index out of range on '${part.name}.${conn.lhsPin}' (width ${lhsFullWidth}): [${lhsStart}${lhsEnd > lhsStart ? '..' + lhsEnd : ''}].`,
            'SLICE_OUT_OF_RANGE',
            conn.endCol
          );
          continue;
        }
      }
      const lhsWidth = lhsEnd - lhsStart + 1;

      const rhsName = conn.rhsName;
      const isConst = rhsName === 'true' || rhsName === 'false';
      const isChipIn = inPinMap.has(rhsName);
      const isChipOut = outPinMap.has(rhsName);
      const isInternal = !isConst && !isChipIn && !isChipOut;

      if (isPartIn) {
        const bitMask = maskBits(lhsWidth) << lhsStart;
        if ((partInDrivenMask[conn.lhsPin] & bitMask) !== 0) {
          addError(
            conn.line,
            conn.col,
            `Multiple drivers connected to overlapping bits of '${part.name}.${conn.lhsPin}'.`,
            'MULTI_DRIVER_PART_IN',
            conn.endCol
          );
          continue;
        }
        partInDrivenMask[conn.lhsPin] |= bitMask;

        if (isConst) {
          if (conn.rhsSlice) {
            addError(
              conn.line,
              conn.col,
              `Sub-busing constant '${rhsName}' is not allowed.`,
              'SUBBUS_CONST',
              conn.endCol
            );
            continue;
          }
          const b: InputBinding = {
            inPin: conn.lhsPin,
            dstStart: lhsStart,
            width: lhsWidth,
            sourceKind: 'const',
            constVal: rhsName === 'true' ? maskBits(lhsWidth) : 0,
            srcStart: 0,
          };
          inputBindings.push(b);
          (inputBindingsByPin[conn.lhsPin] ??= []).push(b);
        } else if (isChipIn) {
          const rhsFullWidth = inPinMap.get(rhsName)!;
          let rhsStart = 0;
          let rhsEnd = rhsFullWidth - 1;
          if (conn.rhsSlice) {
            rhsStart = conn.rhsSlice.start;
            rhsEnd = conn.rhsSlice.end;
            if (rhsStart < 0 || rhsEnd >= rhsFullWidth) {
              addError(
                conn.line,
                conn.col,
                `Bus index out of range on IN pin '${rhsName}' (width ${rhsFullWidth}).`,
                'SLICE_OUT_OF_RANGE',
                conn.endCol
              );
              continue;
            }
          }
          const rhsWidth = rhsEnd - rhsStart + 1;
          if (lhsWidth !== rhsWidth) {
            addError(
              conn.line,
              conn.col,
              `Bus width mismatch: '${part.name}.${conn.lhsPin}' expects ${lhsWidth} bit(s), but '${rhsName}' provides ${rhsWidth} bit(s).`,
              'WIDTH_MISMATCH',
              conn.endCol
            );
            continue;
          }
          const b: InputBinding = {
            inPin: conn.lhsPin,
            dstStart: lhsStart,
            width: lhsWidth,
            sourceKind: 'chipIn',
            sourceName: rhsName,
            srcStart: rhsStart,
          };
          inputBindings.push(b);
          (inputBindingsByPin[conn.lhsPin] ??= []).push(b);
        } else if (isChipOut) {
          addError(
            conn.line,
            conn.col,
            `Cannot connect chip OUT pin '${rhsName}' to input '${part.name}.${conn.lhsPin}'. Bind an internal wire on the same output pin instead.`,
            'READ_CHIP_OUT',
            conn.endCol
          );
          continue;
        } else if (isInternal) {
          if (conn.rhsSlice) {
            addError(
              conn.line,
              conn.col,
              `Sub-busing internal wire '${rhsName}' is disallowed in HDL. Slice the part's pin instead.`,
              'SUBBUS_INTERNAL',
              conn.endCol
            );
            continue;
          }
          wireReaders.push({
            wireName: rhsName,
            partIdx: compiledIndex,
            partName: part.name,
            inPin: conn.lhsPin,
            width: lhsWidth,
            line: conn.line,
            col: conn.col,
            endCol: conn.endCol,
          });
          const b: InputBinding = {
            inPin: conn.lhsPin,
            dstStart: lhsStart,
            width: lhsWidth,
            sourceKind: 'wire',
            sourceName: rhsName,
            srcStart: 0,
          };
          inputBindings.push(b);
          (inputBindingsByPin[conn.lhsPin] ??= []).push(b);
        }
      } else {
        // LHS is a part OUTPUT pin
        if (isConst) {
          addError(
            conn.line,
            conn.col,
            `Cannot drive constant '${rhsName}' from output '${part.name}.${conn.lhsPin}'.`,
            'DRIVE_CONST',
            conn.endCol
          );
          continue;
        }
        if (isChipIn) {
          addError(
            conn.line,
            conn.col,
            `Cannot drive chip IN pin '${rhsName}' from output '${part.name}.${conn.lhsPin}'.`,
            'DRIVE_CHIP_IN',
            conn.endCol
          );
          continue;
        }
        if (isChipOut) {
          const rhsFullWidth = outPinMap.get(rhsName)!;
          let rhsStart = 0;
          let rhsEnd = rhsFullWidth - 1;
          if (conn.rhsSlice) {
            rhsStart = conn.rhsSlice.start;
            rhsEnd = conn.rhsSlice.end;
            if (rhsStart < 0 || rhsEnd >= rhsFullWidth) {
              addError(
                conn.line,
                conn.col,
                `Bus index out of range on OUT pin '${rhsName}' (width ${rhsFullWidth}).`,
                'SLICE_OUT_OF_RANGE',
                conn.endCol
              );
              continue;
            }
          }
          const rhsWidth = rhsEnd - rhsStart + 1;
          if (lhsWidth !== rhsWidth) {
            addError(
              conn.line,
              conn.col,
              `Bus width mismatch: '${part.name}.${conn.lhsPin}' outputs ${lhsWidth} bit(s), but OUT pin '${rhsName}' slice expects ${rhsWidth} bit(s).`,
              'WIDTH_MISMATCH',
              conn.endCol
            );
            continue;
          }
          const bitMask = maskBits(rhsWidth) << rhsStart;
          if ((chipOutDrivenMasks[rhsName] & bitMask) !== 0) {
            addError(
              conn.line,
              conn.col,
              `Multiple drivers conflict on OUT pin '${rhsName}' (overlapping bit slice).`,
              'MULTI_DRIVER_OUT',
              conn.endCol
            );
            continue;
          }
          chipOutDrivenMasks[rhsName] |= bitMask;

          const ob: OutputBinding = {
            outPin: conn.lhsPin,
            srcStart: lhsStart,
            width: lhsWidth,
            targetKind: 'chipOut',
            targetName: rhsName,
            dstStart: rhsStart,
          };
          (outputBindingsByPin[conn.lhsPin] ??= []).push(ob);
        } else if (isInternal) {
          if (conn.rhsSlice) {
            addError(
              conn.line,
              conn.col,
              `Sub-busing internal wire '${rhsName}' is disallowed in HDL. Slice the part's output pin instead.`,
              'SUBBUS_INTERNAL',
              conn.endCol
            );
            continue;
          }
          if (wireDrivers.has(rhsName)) {
            addError(
              conn.line,
              conn.col,
              `Multiple drivers conflict on internal wire '${rhsName}'.`,
              'MULTI_DRIVER_WIRE',
              conn.endCol
            );
            continue;
          }
          wireDrivers.set(rhsName, {
            partIdx: compiledIndex,
            outPin: conn.lhsPin,
            width: lhsWidth,
            line: conn.line,
            col: conn.col,
          });
          wireOrder.push(rhsName);

          const ob: OutputBinding = {
            outPin: conn.lhsPin,
            srcStart: lhsStart,
            width: lhsWidth,
            targetKind: 'wire',
            targetName: rhsName,
            dstStart: 0,
          };
          (outputBindingsByPin[conn.lhsPin] ??= []).push(ob);
        }
      }
    }

    compiledParts.push({
      index: compiledIndex,
      name: part.name,
      spec,
      runtimeFactory,
      line: part.line,
      inputBindings,
      inputBindingsByPin,
      outputBindingsByPin,
    });
  }

  // Pass 2: Check all internal wire readers have a matching driver & width
  for (const r of wireReaders) {
    const drv = wireDrivers.get(r.wireName);
    if (!drv) {
      addError(
        r.line,
        r.col,
        `Internal wire '${r.wireName}' is used on '${r.partName}.${r.inPin}' but never driven by any part output.`,
        'UNDRIVEN_WIRE',
        r.endCol
      );
    } else if (drv.width !== r.width) {
      addError(
        r.line,
        r.col,
        `Bus width mismatch on wire '${r.wireName}': driven with ${drv.width} bit(s), but '${r.partName}.${r.inPin}' expects ${r.width} bit(s).`,
        'WIDTH_MISMATCH',
        r.endCol
      );
    }
  }

  if (diagnostics.some((d) => d.severity === 'error')) {
    return {
      ok: false,
      diagnostics,
      simulator: null,
      gateCost,
      criticalDepth: 0,
      partCounts,
    };
  }

  // 3. Build output-pin-level combinational dependency graph & topological sort
  const nodes: TopoNode[] = [];
  const nodeIdMap = new Map<string, number>();
  for (let i = 0; i < compiledParts.length; i++) {
    const p = compiledParts[i];
    for (const out of p.spec.outputs) {
      const id = nodes.length;
      nodes.push({ partIdx: i, outPin: out.name, outWidth: out.width });
      nodeIdMap.set(`${i}:${out.name}`, id);
    }
  }

  const adj: number[][] = Array.from({ length: nodes.length }, () => []);
  const inDegree = new Int32Array(nodes.length);

  for (let u = 0; u < nodes.length; u++) {
    const node = nodes[u];
    const part = compiledParts[node.partIdx];
    const deps = part.spec.outputDeps[node.outPin] ?? [];
    const seenPred = new Set<number>();

    for (const inPin of deps) {
      const bindings = part.inputBindingsByPin[inPin];
      if (!bindings) continue;
      for (const b of bindings) {
        if (b.sourceKind !== 'wire') continue;
        const drv = wireDrivers.get(b.sourceName!);
        if (!drv) continue;
        const predId = nodeIdMap.get(`${drv.partIdx}:${drv.outPin}`);
        if (predId !== undefined && !seenPred.has(predId)) {
          seenPred.add(predId);
          adj[predId].push(u);
          inDegree[u]++;
        }
      }
    }
  }

  const queue: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (inDegree[i] === 0) queue.push(i);
  }

  const topoIds: number[] = [];
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    topoIds.push(u);
    const neighbors = adj[u];
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      inDegree[v]--;
      if (inDegree[v] === 0) queue.push(v);
    }
  }

  if (topoIds.length < nodes.length) {
    const cycleNodes = nodes.filter((_, idx) => inDegree[idx] > 0);
    const firstPart = compiledParts[cycleNodes[0].partIdx];
    const names = Array.from(
      new Set(cycleNodes.slice(0, 6).map((n) => `${compiledParts[n.partIdx].name}.${n.outPin}`))
    ).join(' -> ');
    addError(
      firstPart.line,
      1,
      `Combinational cycle detected involving ${names}. Break feedback loops with a clocked chip (DFF, Register, RAM, PC).`,
      'COMBINATIONAL_CYCLE'
    );
    return {
      ok: false,
      diagnostics,
      simulator: null,
      gateCost,
      criticalDepth: 0,
      partCounts,
    };
  }

  const topoOrder = topoIds.map((id) => nodes[id]);

  // 4. Compute critical combinational propagation depth
  const nodeDepth = new Float64Array(nodes.length);
  for (const id of topoIds) {
    const node = nodes[id];
    const part = compiledParts[node.partIdx];
    const deps = part.spec.outputDeps[node.outPin] ?? [];
    const intrinsic = part.spec.outputDepth[node.outPin] ?? 0;

    if (deps.length === 0) {
      nodeDepth[id] = intrinsic;
    } else {
      let maxIn = 0;
      for (const inPin of deps) {
        const bindings = part.inputBindingsByPin[inPin];
        if (!bindings) continue;
        for (const b of bindings) {
          if (b.sourceKind === 'wire') {
            const drv = wireDrivers.get(b.sourceName!);
            if (drv) {
              const predId = nodeIdMap.get(`${drv.partIdx}:${drv.outPin}`);
              if (predId !== undefined && nodeDepth[predId] > maxIn) {
                maxIn = nodeDepth[predId];
              }
            }
          }
        }
      }
      nodeDepth[id] = maxIn + intrinsic;
    }
  }

  let criticalDepth = 0;
  for (let i = 0; i < compiledParts.length; i++) {
    const part = compiledParts[i];
    for (const outPin of Object.keys(part.outputBindingsByPin)) {
      const bindings = part.outputBindingsByPin[outPin];
      if (bindings.some((b) => b.targetKind === 'chipOut')) {
        const id = nodeIdMap.get(`${i}:${outPin}`);
        if (id !== undefined && nodeDepth[id] > criticalDepth) {
          criticalDepth = nodeDepth[id];
        }
      }
    }
  }
  for (let i = 0; i < compiledParts.length; i++) {
    const part = compiledParts[i];
    if (!part.spec.clocked) continue;
    let maxIn = 0;
    for (const b of part.inputBindings) {
      if (b.sourceKind === 'wire') {
        const drv = wireDrivers.get(b.sourceName!);
        if (drv) {
          const predId = nodeIdMap.get(`${drv.partIdx}:${drv.outPin}`);
          if (predId !== undefined && nodeDepth[predId] > maxIn) {
            maxIn = nodeDepth[predId];
          }
        }
      }
    }
    const pathDepth = maxIn + part.spec.setupDepth;
    if (pathDepth > criticalDepth) {
      criticalDepth = pathDepth;
    }
  }
  if (compiledParts.length > 0 && criticalDepth === 0) {
    criticalDepth = 1;
  }

  const internalWireDefs: PinDef[] = wireOrder.map((w) => ({
    name: w,
    width: wireDrivers.get(w)!.width,
  }));

  const simulator = new ChipSimulator({
    name: chip.name,
    inputs: chip.inputs.map((p) => ({ name: p.name, width: p.width })),
    outputs: chip.outputs.map((p) => ({ name: p.name, width: p.width })),
    internalWireDefs,
    parts: compiledParts,
    topoOrder,
    gateCost,
    criticalDepth,
    partCounts,
  });

  return {
    ok: true,
    diagnostics,
    simulator,
    gateCost,
    criticalDepth,
    partCounts,
  };
}
