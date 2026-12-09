import { PinDef, StandardChipName } from './types';

export interface ChipSpec {
  name: string;
  inputs: PinDef[];
  outputs: PinDef[];
  clocked: boolean;
  gateCost: number;
  /** Combinational input pins that each output pin depends on within the same clock cycle */
  outputDeps: Record<string, string[]>;
  /** Combinational propagation depth (in gate layers) added to each output pin */
  outputDepth: Record<string, number>;
  /** For clocked chips, internal combinational setup depth on clocked inputs */
  setupDepth: number;
  description: string;
}

export interface PartRuntime {
  spec: ChipSpec;
  evalOutput(outPin: string, inputs: Record<string, number>): number;
  tick(inputs: Record<string, number>): void;
  tock(): void;
  reset(): void;
  // Optional hardware inspection/control hooks
  ram?: Int16Array;
  screen?: Int16Array;
  rom?: Uint16Array;
  keyboard?: { keyCode: number };
  getRegisterValue?: () => number;
  getCpuRegisters?: () => { A: number; D: number; PC: number };
}

export function maskBits(width: number): number {
  return width >= 32 ? 0xffffffff : (1 << width) - 1;
}

export function toSigned16(val: number): number {
  const v = val & 0xffff;
  return v >= 0x8000 ? v - 0x10000 : v;
}

export function computeAlu(
  x: number,
  y: number,
  zx: number,
  nx: number,
  zy: number,
  ny: number,
  f: number,
  no: number
): { out: number; zr: number; ng: number } {
  let vx = zx ? 0 : x & 0xffff;
  if (nx) vx = ~vx & 0xffff;
  let vy = zy ? 0 : y & 0xffff;
  if (ny) vy = ~vy & 0xffff;
  let res = f ? (vx + vy) & 0xffff : (vx & vy) & 0xffff;
  if (no) res = ~res & 0xffff;
  const zr = res === 0 ? 1 : 0;
  const ng = (res >> 15) & 1;
  return { out: res, zr, ng };
}

/**
 * 38 standard library chips modeled purely as native TypeScript behavioral models.
 */
export const STANDARD_CHIPS: Record<StandardChipName, ChipSpec> = {
  // === Primitives & Hardware Built-ins (7) ===
  Nand: {
    name: 'Nand',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 1,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 1 },
    setupDepth: 0,
    description: 'Primitive 2-input NAND gate: out = !(a & b).',
  },
  DFF: {
    name: 'DFF',
    inputs: [{ name: 'in', width: 1 }],
    outputs: [{ name: 'out', width: 1 }],
    clocked: true,
    gateCost: 1,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 1,
    description: 'Data Flip-Flop: out(t) = in(t-1).',
  },
  ARegister: {
    name: 'ARegister',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 80,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 3,
    description: '16-bit CPU Address Register.',
  },
  DRegister: {
    name: 'DRegister',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 80,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 3,
    description: '16-bit CPU Data Register.',
  },
  Screen: {
    name: 'Screen',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 13 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 760000,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 38 },
    setupDepth: 30,
    description: '8K x 16-bit memory-mapped 512x256 monochrome display.',
  },
  Keyboard: {
    name: 'Keyboard',
    inputs: [],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 16,
    outputDeps: { out: [] },
    outputDepth: { out: 1 },
    setupDepth: 0,
    description: 'Memory-mapped Keyboard returning the current 16-bit keycode.',
  },
  ROM32K: {
    name: 'ROM32K',
    inputs: [{ name: 'address', width: 15 }],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 3000000,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 10 },
    setupDepth: 0,
    description: '32K x 16-bit Read-Only Instruction Memory.',
  },

  // === Basic Combinational Logic Gates (15) ===
  Not: {
    name: 'Not',
    inputs: [{ name: 'in', width: 1 }],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 1,
    outputDeps: { out: ['in'] },
    outputDepth: { out: 1 },
    setupDepth: 0,
    description: '1-bit Inverter: out = !in.',
  },
  And: {
    name: 'And',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 2,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 2 },
    setupDepth: 0,
    description: '2-input AND gate: out = a & b.',
  },
  Or: {
    name: 'Or',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 3,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 2 },
    setupDepth: 0,
    description: '2-input OR gate: out = a | b.',
  },
  Xor: {
    name: 'Xor',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 4,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 3 },
    setupDepth: 0,
    description: '2-input Exclusive-OR gate: out = a ^ b.',
  },
  Mux: {
    name: 'Mux',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'sel', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 4,
    outputDeps: { out: ['a', 'b', 'sel'] },
    outputDepth: { out: 3 },
    setupDepth: 0,
    description: '2-to-1 Multiplexor: out = sel ? b : a.',
  },
  DMux: {
    name: 'DMux',
    inputs: [
      { name: 'in', width: 1 },
      { name: 'sel', width: 1 },
    ],
    outputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    clocked: false,
    gateCost: 5,
    outputDeps: { a: ['in', 'sel'], b: ['in', 'sel'] },
    outputDepth: { a: 3, b: 3 },
    setupDepth: 0,
    description: '1-to-2 Demultiplexor: {a,b} = sel ? {0,in} : {in,0}.',
  },
  Not16: {
    name: 'Not16',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 16,
    outputDeps: { out: ['in'] },
    outputDepth: { out: 1 },
    setupDepth: 0,
    description: '16-bit bitwise NOT.',
  },
  And16: {
    name: 'And16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 32,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 2 },
    setupDepth: 0,
    description: '16-bit bitwise AND.',
  },
  Or16: {
    name: 'Or16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 48,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 2 },
    setupDepth: 0,
    description: '16-bit bitwise OR.',
  },
  Mux16: {
    name: 'Mux16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'sel', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 64,
    outputDeps: { out: ['a', 'b', 'sel'] },
    outputDepth: { out: 3 },
    setupDepth: 0,
    description: '16-bit 2-to-1 Multiplexor: out = sel ? b : a.',
  },
  Or8Way: {
    name: 'Or8Way',
    inputs: [{ name: 'in', width: 8 }],
    outputs: [{ name: 'out', width: 1 }],
    clocked: false,
    gateCost: 21,
    outputDeps: { out: ['in'] },
    outputDepth: { out: 6 },
    setupDepth: 0,
    description: '8-way OR: out = in[0] | in[1] | ... | in[7].',
  },
  DMux4Way: {
    name: 'DMux4Way',
    inputs: [
      { name: 'in', width: 1 },
      { name: 'sel', width: 2 },
    ],
    outputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'c', width: 1 },
      { name: 'd', width: 1 },
    ],
    clocked: false,
    gateCost: 15,
    outputDeps: {
      a: ['in', 'sel'],
      b: ['in', 'sel'],
      c: ['in', 'sel'],
      d: ['in', 'sel'],
    },
    outputDepth: { a: 5, b: 5, c: 5, d: 5 },
    setupDepth: 0,
    description: '4-way 1-bit Demultiplexor.',
  },
  DMux8Way: {
    name: 'DMux8Way',
    inputs: [
      { name: 'in', width: 1 },
      { name: 'sel', width: 3 },
    ],
    outputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'c', width: 1 },
      { name: 'd', width: 1 },
      { name: 'e', width: 1 },
      { name: 'f', width: 1 },
      { name: 'g', width: 1 },
      { name: 'h', width: 1 },
    ],
    clocked: false,
    gateCost: 35,
    outputDeps: {
      a: ['in', 'sel'],
      b: ['in', 'sel'],
      c: ['in', 'sel'],
      d: ['in', 'sel'],
      e: ['in', 'sel'],
      f: ['in', 'sel'],
      g: ['in', 'sel'],
      h: ['in', 'sel'],
    },
    outputDepth: { a: 7, b: 7, c: 7, d: 7, e: 7, f: 7, g: 7, h: 7 },
    setupDepth: 0,
    description: '8-way 1-bit Demultiplexor.',
  },
  Mux4Way16: {
    name: 'Mux4Way16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'c', width: 16 },
      { name: 'd', width: 16 },
      { name: 'sel', width: 2 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 192,
    outputDeps: { out: ['a', 'b', 'c', 'd', 'sel'] },
    outputDepth: { out: 6 },
    setupDepth: 0,
    description: '16-bit 4-way Multiplexor.',
  },
  Mux8Way16: {
    name: 'Mux8Way16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'c', width: 16 },
      { name: 'd', width: 16 },
      { name: 'e', width: 16 },
      { name: 'f', width: 16 },
      { name: 'g', width: 16 },
      { name: 'h', width: 16 },
      { name: 'sel', width: 3 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 448,
    outputDeps: { out: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'sel'] },
    outputDepth: { out: 9 },
    setupDepth: 0,
    description: '16-bit 8-way Multiplexor.',
  },

  // === Arithmetic & ALU (5) ===
  HalfAdder: {
    name: 'HalfAdder',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [
      { name: 'sum', width: 1 },
      { name: 'carry', width: 1 },
    ],
    clocked: false,
    gateCost: 6,
    outputDeps: { sum: ['a', 'b'], carry: ['a', 'b'] },
    outputDepth: { sum: 3, carry: 2 },
    setupDepth: 0,
    description: 'Computes the sum and carry of two bits.',
  },
  FullAdder: {
    name: 'FullAdder',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'c', width: 1 },
    ],
    outputs: [
      { name: 'sum', width: 1 },
      { name: 'carry', width: 1 },
    ],
    clocked: false,
    gateCost: 14,
    outputDeps: { sum: ['a', 'b', 'c'], carry: ['a', 'b', 'c'] },
    outputDepth: { sum: 6, carry: 5 },
    setupDepth: 0,
    description: 'Computes the sum and carry of three bits.',
  },
  Add16: {
    name: 'Add16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 224,
    outputDeps: { out: ['a', 'b'] },
    outputDepth: { out: 32 },
    setupDepth: 0,
    description: "16-bit two's complement adder (overflow ignored).",
  },
  Inc16: {
    name: 'Inc16',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    clocked: false,
    gateCost: 112,
    outputDeps: { out: ['in'] },
    outputDepth: { out: 18 },
    setupDepth: 0,
    description: '16-bit incrementer: out = in + 1.',
  },
  ALU: {
    name: 'ALU',
    inputs: [
      { name: 'x', width: 16 },
      { name: 'y', width: 16 },
      { name: 'zx', width: 1 },
      { name: 'nx', width: 1 },
      { name: 'zy', width: 1 },
      { name: 'ny', width: 1 },
      { name: 'f', width: 1 },
      { name: 'no', width: 1 },
    ],
    outputs: [
      { name: 'out', width: 16 },
      { name: 'zr', width: 1 },
      { name: 'ng', width: 1 },
    ],
    clocked: false,
    gateCost: 620,
    outputDeps: {
      out: ['x', 'y', 'zx', 'nx', 'zy', 'ny', 'f', 'no'],
      zr: ['x', 'y', 'zx', 'nx', 'zy', 'ny', 'f', 'no'],
      ng: ['x', 'y', 'zx', 'nx', 'zy', 'ny', 'f', 'no'],
    },
    outputDepth: { out: 40, zr: 46, ng: 40 },
    setupDepth: 0,
    description: '16-bit Arithmetic Logic Unit with zr and ng status flags.',
  },

  // === Sequential Logic & Memory (8) ===
  Bit: {
    name: 'Bit',
    inputs: [
      { name: 'in', width: 1 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    clocked: true,
    gateCost: 5,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 3,
    description: '1-bit register: if load(t-1) then out(t)=in(t-1) else hold.',
  },
  Register: {
    name: 'Register',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 80,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 3,
    description: '16-bit register: if load(t-1) then out(t)=in(t-1) else hold.',
  },
  RAM8: {
    name: 'RAM8',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 3 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 680,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 9 },
    setupDepth: 10,
    description: '8-word x 16-bit RAM.',
  },
  RAM64: {
    name: 'RAM64',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 6 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 5800,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 18 },
    setupDepth: 15,
    description: '64-word x 16-bit RAM.',
  },
  RAM512: {
    name: 'RAM512',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 9 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 47000,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 27 },
    setupDepth: 22,
    description: '512-word x 16-bit RAM.',
  },
  RAM4K: {
    name: 'RAM4K',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 12 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 380000,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 36 },
    setupDepth: 29,
    description: '4K-word x 16-bit RAM.',
  },
  RAM16K: {
    name: 'RAM16K',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 14 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 1520000,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 42 },
    setupDepth: 34,
    description: '16K-word x 16-bit RAM.',
  },
  PC: {
    name: 'PC',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'inc', width: 1 },
      { name: 'reset', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 420,
    outputDeps: { out: [] },
    outputDepth: { out: 0 },
    setupDepth: 28,
    description: '16-bit Program Counter (priority: reset > load > inc > hold).',
  },

  // === Computer Architecture (3) ===
  Memory: {
    name: 'Memory',
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 15 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    clocked: true,
    gateCost: 2280200,
    outputDeps: { out: ['address'] },
    outputDepth: { out: 46 },
    setupDepth: 38,
    description: 'Unified address space: 0x0000..0x3FFF RAM16K, 0x4000..0x5FFF Screen, 0x6000 Keyboard.',
  },
  CPU: {
    name: 'CPU',
    inputs: [
      { name: 'inM', width: 16 },
      { name: 'instruction', width: 16 },
      { name: 'reset', width: 1 },
    ],
    outputs: [
      { name: 'outM', width: 16 },
      { name: 'writeM', width: 1 },
      { name: 'addressM', width: 15 },
      { name: 'pc', width: 15 },
    ],
    clocked: true,
    gateCost: 1400,
    outputDeps: {
      outM: ['inM', 'instruction'],
      writeM: ['instruction'],
      addressM: [],
      pc: [],
    },
    outputDepth: { outM: 45, writeM: 2, addressM: 0, pc: 0 },
    setupDepth: 50,
    description: '16-bit Central Processing Unit.',
  },
  Computer: {
    name: 'Computer',
    inputs: [{ name: 'reset', width: 1 }],
    outputs: [],
    clocked: true,
    gateCost: 5281600,
    outputDeps: {},
    outputDepth: {},
    setupDepth: 95,
    description: 'Complete 16-bit Computer wiring ROM32K, CPU, and Memory.',
  },
};

export function isStandardChipName(name: string): name is StandardChipName {
  return Object.prototype.hasOwnProperty.call(STANDARD_CHIPS, name);
}

export function formatChipSignature(spec: Pick<ChipSpec, 'name' | 'inputs' | 'outputs'>): string {
  const ins = spec.inputs
    .map((p) => (p.width > 1 ? `${p.name}[${p.width}]` : p.name))
    .join(', ');
  const outs = spec.outputs
    .map((p) => (p.width > 1 ? `${p.name}[${p.width}]` : p.name))
    .join(', ');
  return outs.length > 0 ? `${spec.name}(${ins}) -> ${outs}` : `${spec.name}(${ins})`;
}

export function formatChipSnippet(spec: Pick<ChipSpec, 'name' | 'inputs' | 'outputs'>): string {
  const bindings = [...spec.inputs, ...spec.outputs].map((p) => `${p.name}=`).join(', ');
  return `${spec.name}(${bindings});`;
}

function createRamRuntime(spec: ChipSpec, size: number, addrMask: number): PartRuntime {
  const ram = new Int16Array(size);
  let pending: { addr: number; val: number } | null = null;
  const isScreen = spec.name === 'Screen';
  return {
    spec,
    ...(isScreen ? { screen: ram } : { ram }),
    evalOutput(_outPin, inputs) {
      const addr = (inputs.address ?? 0) & addrMask;
      return ram[addr] & 0xffff;
    },
    tick(inputs) {
      if ((inputs.load ?? 0) & 1) {
        pending = {
          addr: (inputs.address ?? 0) & addrMask,
          val: (inputs.in ?? 0) & 0xffff,
        };
      } else {
        pending = null;
      }
    },
    tock() {
      if (pending) {
        ram[pending.addr] = pending.val;
        pending = null;
      }
    },
    reset() {
      ram.fill(0);
      pending = null;
    },
  };
}

export function createStandardPartRuntime(name: StandardChipName): PartRuntime {
  const spec = STANDARD_CHIPS[name];

  switch (name) {
    case 'Nand':
      return {
        spec,
        evalOutput: (_p, inp) => (~((inp.a ?? 0) & (inp.b ?? 0))) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Not':
      return {
        spec,
        evalOutput: (_p, inp) => (~(inp.in ?? 0)) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'And':
      return {
        spec,
        evalOutput: (_p, inp) => (inp.a ?? 0) & (inp.b ?? 0) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Or':
      return {
        spec,
        evalOutput: (_p, inp) => ((inp.a ?? 0) | (inp.b ?? 0)) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Xor':
      return {
        spec,
        evalOutput: (_p, inp) => ((inp.a ?? 0) ^ (inp.b ?? 0)) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Mux':
      return {
        spec,
        evalOutput: (_p, inp) => (((inp.sel ?? 0) & 1) ? inp.b ?? 0 : inp.a ?? 0) & 1,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'DMux':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const v = (inp.in ?? 0) & 1;
          const s = (inp.sel ?? 0) & 1;
          return outPin === 'a' ? (s === 0 ? v : 0) : s === 1 ? v : 0;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Not16':
      return {
        spec,
        evalOutput: (_p, inp) => (~(inp.in ?? 0)) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'And16':
      return {
        spec,
        evalOutput: (_p, inp) => (inp.a ?? 0) & (inp.b ?? 0) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Or16':
      return {
        spec,
        evalOutput: (_p, inp) => ((inp.a ?? 0) | (inp.b ?? 0)) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Mux16':
      return {
        spec,
        evalOutput: (_p, inp) => (((inp.sel ?? 0) & 1) ? inp.b ?? 0 : inp.a ?? 0) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Or8Way':
      return {
        spec,
        evalOutput: (_p, inp) => (((inp.in ?? 0) & 0xff) !== 0 ? 1 : 0),
        tick() {},
        tock() {},
        reset() {},
      };
    case 'DMux4Way':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const v = (inp.in ?? 0) & 1;
          const s = (inp.sel ?? 0) & 3;
          const idx = outPin.charCodeAt(0) - 97;
          return s === idx ? v : 0;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'DMux8Way':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const v = (inp.in ?? 0) & 1;
          const s = (inp.sel ?? 0) & 7;
          const idx = outPin.charCodeAt(0) - 97;
          return s === idx ? v : 0;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Mux4Way16':
      return {
        spec,
        evalOutput: (_p, inp) => {
          const s = (inp.sel ?? 0) & 3;
          const keys = ['a', 'b', 'c', 'd'];
          return (inp[keys[s]] ?? 0) & 0xffff;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Mux8Way16':
      return {
        spec,
        evalOutput: (_p, inp) => {
          const s = (inp.sel ?? 0) & 7;
          const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
          return (inp[keys[s]] ?? 0) & 0xffff;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'HalfAdder':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const a = (inp.a ?? 0) & 1;
          const b = (inp.b ?? 0) & 1;
          return outPin === 'sum' ? a ^ b : a & b;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'FullAdder':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const s = ((inp.a ?? 0) & 1) + ((inp.b ?? 0) & 1) + ((inp.c ?? 0) & 1);
          return outPin === 'sum' ? s & 1 : (s >> 1) & 1;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Add16':
      return {
        spec,
        evalOutput: (_p, inp) => ((inp.a ?? 0) + (inp.b ?? 0)) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'Inc16':
      return {
        spec,
        evalOutput: (_p, inp) => ((inp.in ?? 0) + 1) & 0xffff,
        tick() {},
        tock() {},
        reset() {},
      };
    case 'ALU':
      return {
        spec,
        evalOutput: (outPin, inp) => {
          const res = computeAlu(
            inp.x ?? 0,
            inp.y ?? 0,
            (inp.zx ?? 0) & 1,
            (inp.nx ?? 0) & 1,
            (inp.zy ?? 0) & 1,
            (inp.ny ?? 0) & 1,
            (inp.f ?? 0) & 1,
            (inp.no ?? 0) & 1
          );
          if (outPin === 'out') return res.out;
          if (outPin === 'zr') return res.zr;
          return res.ng;
        },
        tick() {},
        tock() {},
        reset() {},
      };
    case 'DFF': {
      let state = 0;
      let next = 0;
      return {
        spec,
        evalOutput: () => state,
        tick(inp) {
          next = (inp.in ?? 0) & 1;
        },
        tock() {
          state = next;
        },
        reset() {
          state = 0;
          next = 0;
        },
      };
    }
    case 'Bit': {
      let state = 0;
      let next = 0;
      return {
        spec,
        evalOutput: () => state,
        tick(inp) {
          next = (inp.load ?? 0) & 1 ? (inp.in ?? 0) & 1 : state;
        },
        tock() {
          state = next;
        },
        reset() {
          state = 0;
          next = 0;
        },
      };
    }
    case 'Register':
    case 'ARegister':
    case 'DRegister': {
      let state = 0;
      let next = 0;
      return {
        spec,
        getRegisterValue: () => state,
        evalOutput: () => state,
        tick(inp) {
          next = (inp.load ?? 0) & 1 ? (inp.in ?? 0) & 0xffff : state;
        },
        tock() {
          state = next;
        },
        reset() {
          state = 0;
          next = 0;
        },
      };
    }
    case 'RAM8':
      return createRamRuntime(spec, 8, 0x7);
    case 'RAM64':
      return createRamRuntime(spec, 64, 0x3f);
    case 'RAM512':
      return createRamRuntime(spec, 512, 0x1ff);
    case 'RAM4K':
      return createRamRuntime(spec, 4096, 0xfff);
    case 'RAM16K':
      return createRamRuntime(spec, 16384, 0x3fff);
    case 'Screen':
      return createRamRuntime(spec, 8192, 0x1fff);
    case 'Keyboard': {
      const keyboard = { keyCode: 0 };
      return {
        spec,
        keyboard,
        evalOutput: () => keyboard.keyCode & 0xffff,
        tick() {},
        tock() {},
        reset() {
          keyboard.keyCode = 0;
        },
      };
    }
    case 'ROM32K': {
      const rom = new Uint16Array(32768);
      return {
        spec,
        rom,
        evalOutput: (_p, inp) => rom[(inp.address ?? 0) & 0x7fff] & 0xffff,
        tick() {},
        tock() {},
        reset() {
          // ROM persists across chip resets
        },
      };
    }
    case 'PC': {
      let state = 0;
      let next = 0;
      return {
        spec,
        getRegisterValue: () => state,
        evalOutput: () => state,
        tick(inp) {
          if ((inp.reset ?? 0) & 1) {
            next = 0;
          } else if ((inp.load ?? 0) & 1) {
            next = (inp.in ?? 0) & 0xffff;
          } else if ((inp.inc ?? 0) & 1) {
            next = (state + 1) & 0xffff;
          } else {
            next = state;
          }
        },
        tock() {
          state = next;
        },
        reset() {
          state = 0;
          next = 0;
        },
      };
    }
    case 'Memory': {
      const ram = new Int16Array(16384);
      const screen = new Int16Array(8192);
      const keyboard = { keyCode: 0 };
      let pending: { kind: 'ram' | 'screen'; addr: number; val: number } | null = null;
      return {
        spec,
        ram,
        screen,
        keyboard,
        evalOutput(_p, inp) {
          const addr = (inp.address ?? 0) & 0x7fff;
          if (addr < 0x4000) return ram[addr] & 0xffff;
          if (addr < 0x6000) return screen[addr - 0x4000] & 0xffff;
          if (addr === 0x6000) return keyboard.keyCode & 0xffff;
          return 0;
        },
        tick(inp) {
          pending = null;
          if ((inp.load ?? 0) & 1) {
            const addr = (inp.address ?? 0) & 0x7fff;
            const val = (inp.in ?? 0) & 0xffff;
            if (addr < 0x4000) {
              pending = { kind: 'ram', addr, val };
            } else if (addr < 0x6000) {
              pending = { kind: 'screen', addr: addr - 0x4000, val };
            }
          }
        },
        tock() {
          if (pending) {
            if (pending.kind === 'ram') ram[pending.addr] = pending.val;
            else screen[pending.addr] = pending.val;
            pending = null;
          }
        },
        reset() {
          ram.fill(0);
          screen.fill(0);
          keyboard.keyCode = 0;
          pending = null;
        },
      };
    }
    case 'CPU': {
      let regA = 0;
      let regD = 0;
      let pc = 0;
      let nextA = 0;
      let nextD = 0;
      let nextPc = 0;

      const runAlu = (inst: number, inM: number) => {
        const y = inst & 0x1000 ? inM & 0xffff : regA & 0xffff;
        return computeAlu(
          regD,
          y,
          (inst >> 11) & 1,
          (inst >> 10) & 1,
          (inst >> 9) & 1,
          (inst >> 8) & 1,
          (inst >> 7) & 1,
          (inst >> 6) & 1
        );
      };

      return {
        spec,
        getCpuRegisters: () => ({ A: regA, D: regD, PC: pc & 0x7fff }),
        evalOutput(outPin, inp) {
          if (outPin === 'pc') return pc & 0x7fff;
          if (outPin === 'addressM') return regA & 0x7fff;
          const inst = (inp.instruction ?? 0) & 0xffff;
          if (outPin === 'writeM') {
            return (inst & 0x8000) !== 0 && (inst & 0x0008) !== 0 ? 1 : 0;
          }
          const inM = (inp.inM ?? 0) & 0xffff;
          return runAlu(inst, inM).out;
        },
        tick(inp) {
          const inst = (inp.instruction ?? 0) & 0xffff;
          const inM = (inp.inM ?? 0) & 0xffff;
          const reset = (inp.reset ?? 0) & 1;
          const isC = (inst & 0x8000) !== 0;
          const alu = runAlu(inst, inM);

          const d1 = (inst >> 5) & 1;
          const d2 = (inst >> 4) & 1;
          const loadA = !isC || d1 === 1;
          nextA = loadA ? (isC ? alu.out : inst) : regA;
          const loadD = isC && d2 === 1;
          nextD = loadD ? alu.out : regD;

          const j1 = (inst >> 2) & 1;
          const j2 = (inst >> 1) & 1;
          const j3 = inst & 1;
          const pos = alu.zr === 0 && alu.ng === 0 ? 1 : 0;
          const jump =
            isC &&
            ((j1 === 1 && alu.ng === 1) ||
              (j2 === 1 && alu.zr === 1) ||
              (j3 === 1 && pos === 1));

          if (reset === 1) {
            nextPc = 0;
          } else if (jump) {
            nextPc = regA & 0xffff;
          } else {
            nextPc = (pc + 1) & 0xffff;
          }
        },
        tock() {
          regA = nextA;
          regD = nextD;
          pc = nextPc;
        },
        reset() {
          regA = 0;
          regD = 0;
          pc = 0;
          nextA = 0;
          nextD = 0;
          nextPc = 0;
        },
      };
    }
    case 'Computer': {
      const rom = new Uint16Array(32768);
      const mem = createStandardPartRuntime('Memory');
      const cpu = createStandardPartRuntime('CPU');
      return {
        spec,
        rom,
        ram: mem.ram,
        screen: mem.screen,
        keyboard: mem.keyboard,
        getCpuRegisters: cpu.getCpuRegisters,
        evalOutput: () => 0,
        tick(inp) {
          const pc = cpu.evalOutput('pc', {});
          const addressM = cpu.evalOutput('addressM', {});
          const instruction = rom[pc & 0x7fff] & 0xffff;
          const inM = mem.evalOutput('out', { address: addressM });
          const outM = cpu.evalOutput('outM', { inM, instruction });
          const writeM = cpu.evalOutput('writeM', { instruction });
          cpu.tick({ inM, instruction, reset: (inp.reset ?? 0) & 1 });
          mem.tick({ in: outM, load: writeM, address: addressM });
        },
        tock() {
          cpu.tock();
          mem.tock();
        },
        reset() {
          cpu.reset();
          mem.reset();
        },
      };
    }
  }
}
