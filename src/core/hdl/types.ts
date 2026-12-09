export const STANDARD_CHIP_NAMES = [
  // Primitives & Hardware Built-ins (7)
  'Nand',
  'DFF',
  'ARegister',
  'DRegister',
  'Screen',
  'Keyboard',
  'ROM32K',
  // Basic Logic Gates (15)
  'Not',
  'And',
  'Or',
  'Xor',
  'Mux',
  'DMux',
  'Not16',
  'And16',
  'Or16',
  'Mux16',
  'Or8Way',
  'DMux4Way',
  'DMux8Way',
  'Mux4Way16',
  'Mux8Way16',
  // Arithmetic & ALU (5)
  'HalfAdder',
  'FullAdder',
  'Add16',
  'Inc16',
  'ALU',
  // Sequential Logic & Memory (8)
  'Bit',
  'Register',
  'RAM8',
  'RAM64',
  'RAM512',
  'RAM4K',
  'RAM16K',
  'PC',
  // Computer Architecture (3)
  'Memory',
  'CPU',
  'Computer',
] as const;

export type StandardChipName = (typeof STANDARD_CHIP_NAMES)[number];

export interface PinDef {
  name: string;
  width: number;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  line: number; // 1-based
  col: number; // 1-based
  endLine?: number;
  endCol?: number;
  code?: string;
}

export interface BusSlice {
  start: number;
  end: number; // inclusive, start <= end
}

export interface ParsedConnection {
  lhsPin: string;
  lhsSlice?: BusSlice;
  rhsName: string;
  rhsSlice?: BusSlice;
  line: number;
  col: number;
  endCol: number;
}

export interface ParsedPart {
  name: string;
  connections: ParsedConnection[];
  line: number;
  col: number;
  endCol: number;
}

export interface ParsedPinDecl extends PinDef {
  line: number;
  col: number;
}

export interface ParsedChip {
  name: string;
  nameLine: number;
  nameCol: number;
  inputs: ParsedPinDecl[];
  outputs: ParsedPinDecl[];
  parts: ParsedPart[];
  hasInSection: boolean;
  hasOutSection: boolean;
  hasPartsSection: boolean;
}

export type NumberFormat = 'dec' | 'bin' | 'hex';

export interface RomProgram {
  name: string;
  description?: string;
  program: number[];
  disassembly?: string[];
}

export interface RomPreset extends RomProgram {
  initialRam?: Record<number, number>;
  initialKeyboard?: number;
  recommendedCycles?: number;
}

export type HdlTestAction = 'eval' | 'tick' | 'tock' | 'ticktock' | 'cycles';

export interface HdlTestStep {
  id?: string;
  label?: string;
  resetBefore?: boolean;
  loadRom?: RomProgram;
  setRam?: Record<number, number>;
  setScreen?: Record<number, number>;
  setKeyboard?: number;
  set?: Record<string, number>;
  action: HdlTestAction;
  cycles?: number;
  expect?: Record<string, number | '*'>;
  expectRam?: Record<number, number>;
  expectScreen?: Record<number, number>;
  expectReg?: { A?: number; D?: number; PC?: number };
}

export interface HdlEfficiencyTargets {
  parGates: number;
  optimalGates: number;
  parDepth: number;
  optimalDepth: number;
}

export interface HdlTestSuite {
  name?: string;
  chipName?: string;
  allowedParts?: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  targets?: HdlEfficiencyTargets;
  steps: HdlTestStep[];
}

export interface HdlScoreBreakdown {
  mode: 'calibrated' | 'hygiene';
  total: number;
  correctness: number;
  areaScore: number;
  speedScore: number;
  gateCost: number;
  criticalDepth: number;
  partInstanceCount: number;
  summary: string;
}

export interface HdlDiffColumn {
  key: string;
  label: string;
  kind: 'input' | 'output' | 'ram' | 'screen' | 'reg';
  width: number;
  address?: number;
}

export interface HdlDiffCell {
  actual: number;
  expected?: number | '*';
  pass: boolean;
}

export interface HdlDiffRow {
  stepIndex: number;
  timeLabel: string;
  label?: string;
  passed: boolean;
  cells: Record<string, HdlDiffCell>;
}

export interface HdlTestRunResult {
  compiled: boolean;
  cancelled?: boolean;
  diagnostics: Diagnostic[];
  passed: boolean;
  passedSteps: number;
  totalSteps: number;
  columns: HdlDiffColumn[];
  rows: HdlDiffRow[];
  gateCost: number;
  criticalDepth: number;
  partCounts: Record<string, number>;
  score: HdlScoreBreakdown | null;
}
