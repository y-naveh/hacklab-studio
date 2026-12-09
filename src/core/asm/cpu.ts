export const RAM_SIZE = 24577; // Addresses 0..24576
export const MAX_RAM_ADDRESS = 24576;
export const SCREEN_BASE = 16384;
export const SCREEN_WORDS = 8192;
export const SCREEN_END = 24575;
export const SCREEN_WIDTH = 512;
export const SCREEN_HEIGHT = 256;
export const KBD_ADDRESS = 24576;
export const CPU_HISTORY_CAPACITY = 500;

export const CYCLE_FLAG_IS_C = 1;
export const CYCLE_FLAG_HAS_JUMP = 2;
export const CYCLE_FLAG_JUMPED = 4;
export const CYCLE_FLAG_WRITES_DEST = 8;

export function toInt16(value: number): number {
  return (value << 16) >> 16;
}

export interface StepResult {
  ok: boolean;
  kind?: 'A' | 'C';
  pcBefore: number;
  pcAfter: number;
  hasJump: boolean;
  jumped: boolean;
  writesDest: boolean;
  error?: string;
}

export interface CpuRunOptions {
  stopOnHaltLoop?: boolean;
  trackModified?: boolean;
  recordHistory?: boolean;
  breakpoints?: ReadonlySet<number>;
}

/**
 * Exact 16-bit Hack CPU Emulator.
 * - RAM: Int16Array(24577): [0..16383] data, [16384..24575] 512x256 monochrome Screen, [24576] Keyboard
 * - ROM: Uint16Array (up to 32768 instructions)
 * - Registers: signed 16-bit A and D, unsigned 15-bit PC
 */
export class HackCPU {
  public readonly ram: Int16Array;
  public rom: Uint16Array;
  public A = 0;
  public D = 0;
  public PC = 0;
  public cycles = 0;
  public lastError: string | null = null;

  /** O(1) screen trackers for fast full-screen constant checks & canvas dirtying. */
  public screenZeroCount = SCREEN_WORDS;
  public screenNegOneCount = 0;
  public screenVersion = 0;

  /** Debugger tracking of modified RAM addresses. */
  public lastWrittenRamAddr = -1;
  public readonly modifiedRam = new Set<number>();

  /** Optional lightweight 500-step ring buffer for debugger Step Back (disabled by default for zero test-runner overhead). */
  public recordHistory = false;
  private readonly histPrevA = new Int16Array(CPU_HISTORY_CAPACITY);
  private readonly histPrevD = new Int16Array(CPU_HISTORY_CAPACITY);
  private readonly histPrevPC = new Uint16Array(CPU_HISTORY_CAPACITY);
  private readonly histPrevCycles = new Float64Array(CPU_HISTORY_CAPACITY);
  private readonly histPrevLastWritten = new Int32Array(CPU_HISTORY_CAPACITY);
  private readonly histWriteAddr = new Int32Array(CPU_HISTORY_CAPACITY);
  private readonly histWritePrevVal = new Int16Array(CPU_HISTORY_CAPACITY);
  private histHead = 0;
  private histCount = 0;

  constructor(rom?: Uint16Array, ram?: Int16Array) {
    this.rom = rom ?? new Uint16Array(0);
    if (ram && ram.length === RAM_SIZE) {
      this.ram = ram;
    } else {
      this.ram = new Int16Array(RAM_SIZE);
    }
    this.recountScreenStats();
  }

  public recountScreenStats(): void {
    let zeros = 0;
    let negOnes = 0;
    for (let i = SCREEN_BASE; i <= SCREEN_END; i++) {
      const v = this.ram[i];
      if (v === 0) zeros++;
      else if (v === -1) negOnes++;
    }
    this.screenZeroCount = zeros;
    this.screenNegOneCount = negOnes;
  }

  public reset(rom?: Uint16Array): void {
    if (rom !== undefined) {
      this.rom = rom;
    }
    this.ram.fill(0);
    this.A = 0;
    this.D = 0;
    this.PC = 0;
    this.cycles = 0;
    this.lastError = null;
    this.screenZeroCount = SCREEN_WORDS;
    this.screenNegOneCount = 0;
    this.screenVersion++;
    this.lastWrittenRamAddr = -1;
    this.modifiedRam.clear();
    this.clearHistory();
  }

  public clearHistory(): void {
    this.histHead = 0;
    this.histCount = 0;
  }

  public get historyLength(): number {
    return this.histCount;
  }

  public get canStepBack(): boolean {
    return this.histCount > 0;
  }

  private pushHistory(
    prevA: number,
    prevD: number,
    prevPC: number,
    prevCycles: number,
    prevLastWritten: number,
    writeAddr: number,
    writePrevVal: number
  ): void {
    const idx = this.histHead;
    this.histPrevA[idx] = prevA;
    this.histPrevD[idx] = prevD;
    this.histPrevPC[idx] = prevPC;
    this.histPrevCycles[idx] = prevCycles;
    this.histPrevLastWritten[idx] = prevLastWritten;
    this.histWriteAddr[idx] = writeAddr;
    this.histWritePrevVal[idx] = writePrevVal;
    this.histHead = (idx + 1) % CPU_HISTORY_CAPACITY;
    if (this.histCount < CPU_HISTORY_CAPACITY) {
      this.histCount++;
    }
  }

  /**
   * Reverts one executed cycle using the lightweight ring buffer.
   * Restores A, D, PC, cycles, lastWrittenRamAddr, and any single modified RAM/Screen word.
   */
  public stepBack(): boolean {
    if (this.histCount === 0) return false;
    this.histCount--;
    this.histHead = (this.histHead - 1 + CPU_HISTORY_CAPACITY) % CPU_HISTORY_CAPACITY;
    const idx = this.histHead;

    this.A = this.histPrevA[idx];
    this.D = this.histPrevD[idx];
    this.PC = this.histPrevPC[idx];
    this.cycles = this.histPrevCycles[idx];
    this.lastWrittenRamAddr = this.histPrevLastWritten[idx];
    this.lastError = null;

    const writeAddr = this.histWriteAddr[idx];
    if (writeAddr >= 0) {
      this.writeRam(writeAddr, this.histWritePrevVal[idx]);
    }
    return true;
  }

  public readRam(address: number): number {
    if (address < 0 || address > MAX_RAM_ADDRESS) {
      throw new RangeError(`RAM address ${address} out of bounds (0..${MAX_RAM_ADDRESS})`);
    }
    return this.ram[address];
  }

  public writeRam(address: number, value: number): void {
    if (address < 0 || address > MAX_RAM_ADDRESS) {
      throw new RangeError(`RAM address ${address} out of bounds (0..${MAX_RAM_ADDRESS})`);
    }
    const signed = toInt16(value);
    if (address >= SCREEN_BASE && address <= SCREEN_END) {
      const prev = this.ram[address];
      if (prev !== signed) {
        if (prev === 0) this.screenZeroCount--;
        else if (prev === -1) this.screenNegOneCount--;
        if (signed === 0) this.screenZeroCount++;
        else if (signed === -1) this.screenNegOneCount++;
        this.ram[address] = signed;
        this.screenVersion++;
      }
    } else {
      this.ram[address] = signed;
    }
  }

  public fillRamRange(startAddress: number, endAddress: number, value: number): void {
    const signed = toInt16(value);
    const touchesScreen = startAddress <= SCREEN_END && endAddress >= SCREEN_BASE;
    this.ram.fill(signed, startAddress, endAddress + 1);
    if (touchesScreen) {
      this.recountScreenStats();
      this.screenVersion++;
    }
  }

  public setKey(keycode: number): void {
    this.ram[KBD_ADDRESS] = toInt16(keycode);
  }

  public getKey(): number {
    return this.ram[KBD_ADDRESS];
  }

  public getM(): number {
    const addr = this.A;
    return addr >= 0 && addr <= MAX_RAM_ADDRESS ? this.ram[addr] : 0;
  }

  public getScreenSnapshot(): Int16Array {
    return this.ram.slice(SCREEN_BASE, SCREEN_BASE + SCREEN_WORDS);
  }

  /**
   * Zero-allocation single clock cycle for high-throughput test execution.
   * Returns a bitmask of CYCLE_FLAG_* on success, or negative error code on failure:
   *  -1 = PC out of ROM bounds
   *  -2 = Invalid RAM address read/write
   */
  public executeCycle(trackModified = false, recordHistory = this.recordHistory): number {
    const pc = this.PC;
    if (pc < 0 || pc >= this.rom.length) {
      this.lastError = `PC out of ROM bounds: ${pc}`;
      return -1;
    }

    const instr = this.rom[pc];
    const prevLastWritten = this.lastWrittenRamAddr;

    // A-instruction (bit 15 === 0)
    if ((instr & 0x8000) === 0) {
      if (recordHistory) {
        this.pushHistory(this.A, this.D, pc, this.cycles, prevLastWritten, -1, 0);
      }
      this.lastWrittenRamAddr = -1;
      this.A = instr; // 0..32767 is identical in signed 16-bit
      this.PC = (pc + 1) & 0x7fff;
      this.cycles++;
      return 0;
    }

    // C-instruction (bits 15..13 === 111)
    const aBit = (instr >>> 12) & 1;
    const comp6 = (instr >>> 6) & 0x3f;
    const dest = (instr >>> 3) & 0x7;
    const jump = instr & 0x7;

    const oldA = this.A;
    let y = oldA;

    if (aBit === 1) {
      if (oldA < 0 || oldA > MAX_RAM_ADDRESS) {
        this.lastError = `Invalid RAM read at address ${oldA} (valid range: 0..${MAX_RAM_ADDRESS}).`;
        return -2;
      }
      y = this.ram[oldA];
    }

    if ((dest & 1) !== 0 && (oldA < 0 || oldA > MAX_RAM_ADDRESS)) {
      this.lastError = `Invalid RAM write at address ${oldA} (valid range: 0..${MAX_RAM_ADDRESS}).`;
      return -2;
    }

    // Exact 6-bit ALU equations (zx, nx, zy, ny, f, no)
    let x = this.D;
    if (comp6 & 0x20) x = 0; // zx
    if (comp6 & 0x10) x = ~x; // nx
    if (comp6 & 0x08) y = 0; // zy
    if (comp6 & 0x04) y = ~y; // ny
    let out = comp6 & 0x02 ? x + y : x & y; // f
    if (comp6 & 0x01) out = ~out; // no
    out = (out << 16) >> 16; // signed 16-bit two's complement

    if (recordHistory) {
      const writesRam = (dest & 1) !== 0 && oldA < KBD_ADDRESS;
      this.pushHistory(
        oldA,
        this.D,
        pc,
        this.cycles,
        prevLastWritten,
        writesRam ? oldA : -1,
        writesRam ? this.ram[oldA] : 0
      );
    }

    this.lastWrittenRamAddr = -1;

    // Simultaneous rising-edge writes: RAM[oldA], D, A, and PC all sample oldA
    if (dest & 1) {
      // KBD (24576) is hardware read-only when written by CPU
      if (oldA < KBD_ADDRESS) {
        if (oldA >= SCREEN_BASE) {
          const prev = this.ram[oldA];
          if (prev !== out) {
            if (prev === 0) this.screenZeroCount--;
            else if (prev === -1) this.screenNegOneCount--;
            if (out === 0) this.screenZeroCount++;
            else if (out === -1) this.screenNegOneCount++;
            this.ram[oldA] = out;
            this.screenVersion++;
          }
        } else {
          this.ram[oldA] = out;
        }
        this.lastWrittenRamAddr = oldA;
        if (trackModified) {
          this.modifiedRam.add(oldA);
        }
      }
    }
    if (dest & 2) {
      this.D = out;
    }
    if (dest & 4) {
      this.A = out;
    }

    let shouldJump = false;
    if (jump !== 0) {
      if ((jump & 4) !== 0 && out < 0) shouldJump = true;
      else if ((jump & 2) !== 0 && out === 0) shouldJump = true;
      else if ((jump & 1) !== 0 && out > 0) shouldJump = true;
    }

    if (shouldJump) {
      this.PC = oldA & 0x7fff;
    } else {
      this.PC = (pc + 1) & 0x7fff;
    }

    this.cycles++;

    let flags = CYCLE_FLAG_IS_C;
    if (jump !== 0) flags |= CYCLE_FLAG_HAS_JUMP;
    if (shouldJump) flags |= CYCLE_FLAG_JUMPED;
    if (dest !== 0) flags |= CYCLE_FLAG_WRITES_DEST;
    return flags;
  }

  public isAtHaltLoop(): boolean {
    const pc = this.PC;
    if (pc < 0 || pc >= this.rom.length) return false;
    const instr = this.rom[pc];
    // Pattern A: @addr followed immediately by unconditional no-dest jump
    if (
      (instr & 0x8000) === 0 &&
      instr === pc &&
      pc + 1 < this.rom.length &&
      (this.rom[pc + 1] & 0xe03f) === 0xe007
    ) {
      return true;
    }
    // Pattern B: unconditional no-dest jump while A == PC
    if ((instr & 0xe03f) === 0xe007 && this.A === pc) {
      return true;
    }
    return false;
  }

  public step(trackModified = false, recordHistory = this.recordHistory): StepResult {
    const pcBefore = this.PC;
    const flags = this.executeCycle(trackModified, recordHistory);
    if (flags < 0) {
      return {
        ok: false,
        pcBefore,
        pcAfter: this.PC,
        hasJump: false,
        jumped: false,
        writesDest: false,
        error: this.lastError ?? 'Execution error',
      };
    }

    return {
      ok: true,
      kind: (flags & CYCLE_FLAG_IS_C) !== 0 ? 'C' : 'A',
      pcBefore,
      pcAfter: this.PC,
      hasJump: (flags & CYCLE_FLAG_HAS_JUMP) !== 0,
      jumped: (flags & CYCLE_FLAG_JUMPED) !== 0,
      writesDest: (flags & CYCLE_FLAG_WRITES_DEST) !== 0,
    };
  }

  public runBatch(
    maxSteps: number,
    options: CpuRunOptions = {}
  ): { steps: number; stopped: boolean; reason?: 'halt' | 'eof' | 'error' | 'breakpoint' } {
    const stopOnHaltLoop = options.stopOnHaltLoop ?? false;
    const trackModified = options.trackModified ?? false;
    const recordHistory = options.recordHistory ?? this.recordHistory;
    const breakpoints = options.breakpoints;
    let steps = 0;

    while (steps < maxSteps) {
      if (steps > 0 && breakpoints?.has(this.PC)) {
        return { steps, stopped: true, reason: 'breakpoint' };
      }
      if (this.PC >= this.rom.length) {
        return { steps, stopped: true, reason: 'eof' };
      }
      if (stopOnHaltLoop && this.isAtHaltLoop()) {
        return { steps, stopped: true, reason: 'halt' };
      }
      const flags = this.executeCycle(trackModified, recordHistory);
      if (flags < 0) {
        return { steps, stopped: true, reason: 'error' };
      }
      steps++;
      if (breakpoints?.has(this.PC)) {
        return { steps, stopped: true, reason: 'breakpoint' };
      }
    }
    return { steps, stopped: false };
  }
}
