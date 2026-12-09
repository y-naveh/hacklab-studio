import { MAX_RAM_ADDRESS, toInt16 } from './cpu';

export const DEFAULT_MAX_CYCLES = 100000;

export interface EfficiencyTargets {
  parSize?: number;
  optimalSize?: number;
  parCycles?: number;
  optimalCycles?: number;
  /** Optional Story Mode correctness base (e.g. 50 -> 50 base + 25 speed + 25 size). */
  correctnessBase?: number;
}

export type MemoryValue = number | number[];
export type RamMap = Record<string, MemoryValue>;

export interface ScreenExpectation {
  /** If true (default), check all 8192 words in 16384..24575 (unspecified words must equal defaultWord ?? 0). */
  checkFullScreen?: boolean;
  /** Default expected word value for full-screen checks (defaults to 0). */
  defaultWord?: number;
  /** Map from absolute screen address (16384..24575) to expected 16-bit signed word. */
  words?: Record<number, number>;
}

export interface TestStep {
  cycles: number;
  description?: string;
  in?: RamMap;
  expect?: RamMap;
  expectScreen?: ScreenExpectation;
  /** Optional convergence cycle measurement for interactive Story Mode levels. */
  measureSpeed?: boolean;
  ramLabels?: Record<number, string>;
}

export interface TestCase {
  id: string;
  name: string;
  description?: string;
  in: RamMap;
  expect: RamMap;
  expectScreen?: ScreenExpectation;
  ramLabels?: Record<number, string>;
  maxCycles?: number;
  runCycles?: number;
  steps?: TestStep[];
}

export interface TestSuite {
  name?: string;
  defaultMaxCycles: number;
  runCycles?: number;
  targets?: EfficiencyTargets;
  tests: TestCase[];
}

export interface TestParseError {
  line?: number;
  message: string;
}

export interface TestParseResult {
  ok: boolean;
  format: 'hacktest' | 'json';
  suite?: TestSuite;
  errors: TestParseError[];
}

export interface ResolvedMemoryCell {
  address: number;
  label: string;
  value: number;
}

export interface ResolvedMemoryRange {
  startAddress: number;
  endAddress: number;
  label: string;
  value: number;
}

export type MemoryEntry =
  | { kind: 'cell'; address: number; label: string; value: number }
  | { kind: 'range'; startAddress: number; endAddress: number; label: string; value: number };

const NAMED_ADDRESSES: Readonly<Record<string, number>> = Object.freeze({
  SP: 0,
  LCL: 1,
  ARG: 2,
  THIS: 3,
  THAT: 4,
  R0: 0,
  R1: 1,
  R2: 2,
  R3: 3,
  R4: 4,
  R5: 5,
  R6: 6,
  R7: 7,
  R8: 8,
  R9: 9,
  R10: 10,
  R11: 11,
  R12: 12,
  R13: 13,
  R14: 14,
  R15: 15,
  SCREEN: 16384,
  KBD: 24576,
});

const RAM_BRACKET_REGEX = /^RAM\[\s*(\d+)\s*\]$/i;
const RAM_RANGE_REGEX = /^RAM\[\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*\]$/i;

let generatedIdCounter = 0;
export function createTestId(): string {
  generatedIdCounter += 1;
  return `test-${Date.now().toString(36)}-${generatedIdCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function resolveAddressTarget(
  rawKey: string
):
  | { ok: true; address: number; endAddress?: number; canonicalKey: string }
  | { ok: false; error: string } {
  const key = rawKey.trim();
  if (key.length === 0) {
    return { ok: false, error: 'Empty register or RAM address target.' };
  }

  if (Object.prototype.hasOwnProperty.call(NAMED_ADDRESSES, key)) {
    return { ok: true, address: NAMED_ADDRESSES[key], canonicalKey: key };
  }

  const rangeMatch = RAM_RANGE_REGEX.exec(key);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < 0 ||
      start > MAX_RAM_ADDRESS ||
      end > MAX_RAM_ADDRESS
    ) {
      return {
        ok: false,
        error: `RAM range '${key}' out of bounds (must satisfy 0 <= start <= end <= ${MAX_RAM_ADDRESS}).`,
      };
    }
    if (start > end) {
      return {
        ok: false,
        error: `RAM range '${key}' has start (${start}) greater than end (${end}).`,
      };
    }
    return {
      ok: true,
      address: start,
      endAddress: end,
      canonicalKey: `RAM[${start}..${end}]`,
    };
  }

  const ramMatch = RAM_BRACKET_REGEX.exec(key);
  if (ramMatch) {
    const addr = Number(ramMatch[1]);
    if (!Number.isSafeInteger(addr) || addr < 0 || addr > MAX_RAM_ADDRESS) {
      return {
        ok: false,
        error: `RAM address '${key}' out of bounds (must be RAM[0]..RAM[${MAX_RAM_ADDRESS}]).`,
      };
    }
    return { ok: true, address: addr, canonicalKey: `RAM[${addr}]` };
  }

  return {
    ok: false,
    error: `Unknown register or memory target '${key}'. Use R0..R15, SP, LCL, ARG, THIS, THAT, SCREEN, KBD, RAM[addr], or RAM[start..end].`,
  };
}

export function parseInt16Literal(
  raw: string
): { ok: true; value: number } | { ok: false; error: string } {
  const token = raw.trim();
  if (token.length === 0) {
    return { ok: false, error: 'Missing integer value.' };
  }

  if (/^[+-]?\d+$/.test(token)) {
    const num = Number(token);
    if (!Number.isSafeInteger(num) || num < -32768 || num > 32767) {
      return {
        ok: false,
        error: `Value '${token}' out of 16-bit signed integer range (-32768..32767).`,
      };
    }
    return { ok: true, value: num };
  }

  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(token)) {
    const isNeg = token.startsWith('-');
    const clean = token.replace(/^[+-]/, '');
    const mag = Number.parseInt(clean.slice(2), 16);
    if (!Number.isSafeInteger(mag)) {
      return { ok: false, error: `Hex literal '${token}' is too large.` };
    }
    if (isNeg) {
      const signed = -mag;
      if (signed < -32768) {
        return { ok: false, error: `Hex literal '${token}' out of 16-bit range.` };
      }
      return { ok: true, value: signed };
    }
    if (mag > 0xffff) {
      return { ok: false, error: `Hex literal '${token}' exceeds 16 bits (max 0xFFFF).` };
    }
    return { ok: true, value: toInt16(mag) };
  }

  if (/^0[bB][01]+$/.test(token)) {
    const bits = token.slice(2);
    if (bits.length > 16) {
      return { ok: false, error: `Binary literal '${token}' exceeds 16 bits.` };
    }
    return { ok: true, value: toInt16(Number.parseInt(bits, 2)) };
  }

  return {
    ok: false,
    error: `Invalid 16-bit integer '${token}'. Use signed decimal (-32768..32767), hex (0x...), or binary (0b...).`,
  };
}

export function formatCellLabel(baseKey: string, baseAddress: number, offset: number): string {
  const addr = baseAddress + offset;
  if (offset === 0) return baseKey;
  if (/^R\d+$/.test(baseKey) && addr >= 0 && addr <= 15) {
    return `R${addr}`;
  }
  return `RAM[${addr}]`;
}

export function expandMemoryMap(map: RamMap): {
  cells: ResolvedMemoryCell[];
  ranges: ResolvedMemoryRange[];
  entries: MemoryEntry[];
  errors: string[];
} {
  const cells: ResolvedMemoryCell[] = [];
  const ranges: ResolvedMemoryRange[] = [];
  const entries: MemoryEntry[] = [];
  const errors: string[] = [];

  for (const [key, val] of Object.entries(map)) {
    const resolved = resolveAddressTarget(key);
    if (!resolved.ok) {
      errors.push(resolved.error);
      continue;
    }

    if (resolved.endAddress !== undefined) {
      if (Array.isArray(val)) {
        errors.push(
          `Range target '${resolved.canonicalKey}' expects a single integer value, not an array.`
        );
        continue;
      }
      if (typeof val !== 'number' || !Number.isInteger(val) || val < -32768 || val > 32767) {
        errors.push(
          `Value for '${resolved.canonicalKey}' (${String(val)}) is not a valid 16-bit integer (-32768..32767).`
        );
        continue;
      }
      const range: ResolvedMemoryRange = {
        startAddress: resolved.address,
        endAddress: resolved.endAddress,
        label: resolved.canonicalKey,
        value: val,
      };
      ranges.push(range);
      entries.push({ kind: 'range', ...range });
      continue;
    }

    if (Array.isArray(val)) {
      if (val.length === 0) {
        errors.push(`Array value for '${resolved.canonicalKey}' cannot be empty.`);
        continue;
      }
      if (resolved.address + val.length - 1 > MAX_RAM_ADDRESS) {
        errors.push(
          `Array for '${resolved.canonicalKey}' (length ${val.length}) overflows RAM limit ${MAX_RAM_ADDRESS}.`
        );
        continue;
      }
      for (let i = 0; i < val.length; i++) {
        const item = val[i];
        if (typeof item !== 'number' || !Number.isInteger(item) || item < -32768 || item > 32767) {
          errors.push(
            `Element [${i}] of '${resolved.canonicalKey}' (${String(item)}) is not a valid 16-bit integer (-32768..32767).`
          );
          continue;
        }
        const cell: ResolvedMemoryCell = {
          address: resolved.address + i,
          label: formatCellLabel(resolved.canonicalKey, resolved.address, i),
          value: item,
        };
        cells.push(cell);
        entries.push({ kind: 'cell', ...cell });
      }
    } else if (typeof val === 'number') {
      if (!Number.isInteger(val) || val < -32768 || val > 32767) {
        errors.push(
          `Value for '${resolved.canonicalKey}' (${String(val)}) is not a valid 16-bit integer (-32768..32767).`
        );
        continue;
      }
      const cell: ResolvedMemoryCell = {
        address: resolved.address,
        label: resolved.canonicalKey,
        value: val,
      };
      cells.push(cell);
      entries.push({ kind: 'cell', ...cell });
    } else {
      errors.push(
        `Invalid value type for '${resolved.canonicalKey}'. Expected integer or integer array.`
      );
    }
  }

  return { cells, ranges, entries, errors };
}

export function parseMemoryValueInput(
  raw: string
): { ok: true; value: MemoryValue } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    if (!trimmed.endsWith(']')) {
      return { ok: false, error: "Unclosed '[' in array literal." };
    }
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      return { ok: false, error: 'Array literal cannot be empty.' };
    }
    const parts = inner.split(',');
    const values: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const parsed = parseInt16Literal(parts[i]);
      if (!parsed.ok) {
        return { ok: false, error: `Array item ${i + 1}: ${parsed.error}` };
      }
      values.push(parsed.value);
    }
    return { ok: true, value: values };
  }

  if (trimmed.includes(']')) {
    return { ok: false, error: "Unexpected ']' without matching '['." };
  }

  const single = parseInt16Literal(trimmed);
  if (!single.ok) return single;
  return { ok: true, value: single.value };
}

function splitTopLevelAssignments(
  text: string
): { ok: true; parts: string[] } | { ok: false; error: string } {
  const parts: string[] = [];
  let depth = 0;
  let current = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '[') {
      depth++;
      current += ch;
    } else if (ch === ']') {
      depth--;
      if (depth < 0) {
        return { ok: false, error: "Unexpected ']' without matching '['." };
      }
      current += ch;
    } else if (ch === ',' && depth === 0) {
      const trimmed = current.trim();
      if (trimmed.length === 0) {
        return { ok: false, error: 'Empty assignment before comma.' };
      }
      parts.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  if (depth !== 0) {
    return { ok: false, error: "Unclosed '[' in array assignment." };
  }

  const tail = current.trim();
  if (tail.length > 0) {
    parts.push(tail);
  }
  return { ok: true, parts };
}

function stripInlineComment(line: string): string {
  const slashIdx = line.indexOf('//');
  const hashIdx = line.indexOf('#');
  let cut = line.length;
  if (slashIdx !== -1 && slashIdx < cut) cut = slashIdx;
  if (hashIdx !== -1 && hashIdx < cut) cut = hashIdx;
  return line.slice(0, cut).trim();
}

function parsePositiveInt(
  raw: string,
  fieldName: string
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `${fieldName} must be a positive integer, got '${trimmed}'.` };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { ok: false, error: `${fieldName} must be >= 1, got '${trimmed}'.` };
  }
  return { ok: true, value };
}

function validateTargets(
  targets: EfficiencyTargets,
  errors: TestParseError[],
  line?: number
): EfficiencyTargets | undefined {
  const hasAny =
    targets.parSize !== undefined ||
    targets.optimalSize !== undefined ||
    targets.parCycles !== undefined ||
    targets.optimalCycles !== undefined;

  if (!hasAny) return undefined;

  if (
    targets.parSize !== undefined &&
    targets.optimalSize !== undefined &&
    targets.optimalSize > targets.parSize
  ) {
    errors.push({
      line,
      message: `OPTIMAL_SIZE (${targets.optimalSize}) cannot exceed PAR_SIZE (${targets.parSize}).`,
    });
  }

  if (
    targets.parCycles !== undefined &&
    targets.optimalCycles !== undefined &&
    targets.optimalCycles > targets.parCycles
  ) {
    errors.push({
      line,
      message: `OPTIMAL_CYCLES (${targets.optimalCycles}) cannot exceed PAR_CYCLES (${targets.parCycles}).`,
    });
  }

  return targets;
}

export function parseHackTestFile(content: string): TestParseResult {
  const lines = content.split(/\r?\n/);
  const errors: TestParseError[] = [];
  let suiteName: string | undefined;
  let defaultMaxCycles = DEFAULT_MAX_CYCLES;
  let defaultRunCycles: number | undefined;
  const targets: EfficiencyTargets = {};
  const tests: TestCase[] = [];

  let currentTest: TestCase | null = null;
  let currentStep: TestStep | null = null;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawTrimmed = lines[i].trim();

    if (rawTrimmed.length === 0 || rawTrimmed.startsWith('#') || rawTrimmed.startsWith('//')) {
      continue;
    }

    const testMatch = /^TEST(?:\s*:?\s*(.*))?$/i.exec(rawTrimmed);
    if (testMatch && (rawTrimmed.length === 4 || /^TEST[\s:]/i.test(rawTrimmed))) {
      const rawName = (testMatch[1] ?? '').split('//')[0].trim();
      const index = tests.length + 1;
      currentTest = {
        id: createTestId(),
        name: rawName.length > 0 ? rawName : `Test ${index}`,
        in: {},
        expect: {},
      };
      currentStep = null;
      tests.push(currentTest);
      continue;
    }

    const cleaned = stripInlineComment(rawTrimmed);
    if (cleaned.length === 0) continue;

    const stepMatch = /^STEP(?:\s*:\s*(.*)|\s+(.*))?$/i.exec(cleaned);
    if (stepMatch && (cleaned.length === 4 || /^STEP[\s:]/i.test(cleaned))) {
      if (currentTest === null) {
        errors.push({
          line: lineNum,
          message: 'STEP directive must appear inside a TEST block.',
        });
        continue;
      }
      if (currentTest.runCycles !== undefined) {
        errors.push({
          line: lineNum,
          message: 'Cannot combine per-test RUN_CYCLES with STEP phases in the same TEST block.',
        });
        continue;
      }
      const stepArg = (stepMatch[1] ?? stepMatch[2] ?? '').trim();
      const parsed = parsePositiveInt(stepArg, 'STEP');
      if (!parsed.ok) {
        errors.push({ line: lineNum, message: parsed.error });
        continue;
      }
      const step: TestStep = { cycles: parsed.value };
      if (!currentTest.steps) {
        currentTest.steps = [];
      }
      currentTest.steps.push(step);
      currentStep = step;
      continue;
    }

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx === -1) {
      errors.push({
        line: lineNum,
        message: `Unrecognized line '${cleaned}'. Expected TEST, STEP, IN:, EXPECT:, or header directive.`,
      });
      continue;
    }

    const directive = cleaned.slice(0, colonIdx).trim().toUpperCase();
    const rest = cleaned.slice(colonIdx + 1).trim();

    switch (directive) {
      case 'NAME': {
        if (currentTest !== null) {
          errors.push({
            line: lineNum,
            message: 'NAME directive must appear in the file header before any TEST block.',
          });
        } else {
          const rawAfterColon = rawTrimmed.slice(rawTrimmed.indexOf(':') + 1).split('//')[0].trim();
          suiteName = rawAfterColon || undefined;
        }
        break;
      }

      case 'MAX_CYCLES': {
        const parsed = parsePositiveInt(rest, 'MAX_CYCLES');
        if (!parsed.ok) {
          errors.push({ line: lineNum, message: parsed.error });
        } else if (currentTest === null) {
          defaultMaxCycles = parsed.value;
        } else {
          currentTest.maxCycles = parsed.value;
        }
        break;
      }

      case 'RUN_CYCLES': {
        const parsed = parsePositiveInt(rest, 'RUN_CYCLES');
        if (!parsed.ok) {
          errors.push({ line: lineNum, message: parsed.error });
        } else if (currentTest === null) {
          defaultRunCycles = parsed.value;
        } else if (currentTest.steps && currentTest.steps.length > 0) {
          errors.push({
            line: lineNum,
            message: 'Cannot combine per-test RUN_CYCLES with STEP phases in the same TEST block.',
          });
        } else {
          currentTest.runCycles = parsed.value;
        }
        break;
      }

      case 'PAR_SIZE': {
        if (currentTest !== null) {
          errors.push({
            line: lineNum,
            message: 'PAR_SIZE must appear in the file header before any TEST block.',
          });
        } else {
          const parsed = parsePositiveInt(rest, 'PAR_SIZE');
          if (!parsed.ok) errors.push({ line: lineNum, message: parsed.error });
          else targets.parSize = parsed.value;
        }
        break;
      }

      case 'OPTIMAL_SIZE': {
        if (currentTest !== null) {
          errors.push({
            line: lineNum,
            message: 'OPTIMAL_SIZE must appear in the file header before any TEST block.',
          });
        } else {
          const parsed = parsePositiveInt(rest, 'OPTIMAL_SIZE');
          if (!parsed.ok) errors.push({ line: lineNum, message: parsed.error });
          else targets.optimalSize = parsed.value;
        }
        break;
      }

      case 'PAR_CYCLES': {
        if (currentTest !== null) {
          errors.push({
            line: lineNum,
            message: 'PAR_CYCLES must appear in the file header before any TEST block.',
          });
        } else {
          const parsed = parsePositiveInt(rest, 'PAR_CYCLES');
          if (!parsed.ok) errors.push({ line: lineNum, message: parsed.error });
          else targets.parCycles = parsed.value;
        }
        break;
      }

      case 'OPTIMAL_CYCLES': {
        if (currentTest !== null) {
          errors.push({
            line: lineNum,
            message: 'OPTIMAL_CYCLES must appear in the file header before any TEST block.',
          });
        } else {
          const parsed = parsePositiveInt(rest, 'OPTIMAL_CYCLES');
          if (!parsed.ok) errors.push({ line: lineNum, message: parsed.error });
          else targets.optimalCycles = parsed.value;
        }
        break;
      }

      case 'IN':
      case 'EXPECT': {
        if (currentTest === null) {
          errors.push({
            line: lineNum,
            message: `${directive}: directive must appear inside a TEST block.`,
          });
          break;
        }

        if (rest.length === 0) break;

        const split = splitTopLevelAssignments(rest);
        if (!split.ok) {
          errors.push({ line: lineNum, message: split.error });
          break;
        }

        let bucket: RamMap;
        if (currentStep !== null) {
          if (directive === 'IN') {
            if (!currentStep.in) currentStep.in = {};
            bucket = currentStep.in;
          } else {
            if (!currentStep.expect) currentStep.expect = {};
            bucket = currentStep.expect;
          }
        } else {
          bucket = directive === 'IN' ? currentTest.in : currentTest.expect;
        }

        for (const part of split.parts) {
          const eqIdx = part.indexOf('=');
          if (eqIdx === -1) {
            errors.push({
              line: lineNum,
              message: `Malformed assignment '${part}' in ${directive}: (expected TARGET=VALUE).`,
            });
            continue;
          }

          const rawTarget = part.slice(0, eqIdx).trim();
          const rawValue = part.slice(eqIdx + 1).trim();

          const resolved = resolveAddressTarget(rawTarget);
          if (!resolved.ok) {
            errors.push({ line: lineNum, message: resolved.error });
            continue;
          }

          const parsedVal = parseMemoryValueInput(rawValue);
          if (!parsedVal.ok) {
            errors.push({
              line: lineNum,
              message: `${resolved.canonicalKey}: ${parsedVal.error}`,
            });
            continue;
          }

          if (resolved.endAddress !== undefined && Array.isArray(parsedVal.value)) {
            errors.push({
              line: lineNum,
              message: `Range target '${resolved.canonicalKey}' expects a single integer value, not an array.`,
            });
            continue;
          }

          if (
            Array.isArray(parsedVal.value) &&
            resolved.address + parsedVal.value.length - 1 > MAX_RAM_ADDRESS
          ) {
            errors.push({
              line: lineNum,
              message: `Array for '${resolved.canonicalKey}' overflows RAM address limit (${MAX_RAM_ADDRESS}).`,
            });
            continue;
          }

          bucket[resolved.canonicalKey] = parsedVal.value;
        }
        break;
      }

      default: {
        errors.push({
          line: lineNum,
          message: `Unknown directive '${directive}:'. Supported directives: TEST, STEP, IN, EXPECT, MAX_CYCLES, RUN_CYCLES, PAR_SIZE, OPTIMAL_SIZE, PAR_CYCLES, OPTIMAL_CYCLES.`,
        });
      }
    }
  }

  const validatedTargets = validateTargets(targets, errors);

  if (tests.length === 0 && errors.length === 0) {
    errors.push({ message: 'No TEST blocks found in test file.' });
  }

  if (errors.length > 0) {
    return { ok: false, format: 'hacktest', errors };
  }

  const suite: TestSuite = {
    name: suiteName,
    defaultMaxCycles,
    targets: validatedTargets,
    tests,
  };
  if (defaultRunCycles !== undefined) {
    suite.runCycles = defaultRunCycles;
  }

  return {
    ok: true,
    format: 'hacktest',
    suite,
    errors: [],
  };
}

function getLineFromCharOffset(content: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, content.length);
  for (let i = 0; i < limit; i++) {
    if (content[i] === '\n') line++;
  }
  return line;
}

function validateJsonMemoryMap(
  rawObj: unknown,
  pathPrefix: string,
  errors: TestParseError[]
): RamMap {
  const out: RamMap = {};
  if (rawObj === undefined) return out;
  if (typeof rawObj !== 'object' || rawObj === null || Array.isArray(rawObj)) {
    errors.push({ message: `${pathPrefix} must be a JSON object mapping address/register to value.` });
    return out;
  }

  for (const [key, val] of Object.entries(rawObj as Record<string, unknown>)) {
    const resolved = resolveAddressTarget(key);
    if (!resolved.ok) {
      errors.push({ message: `${pathPrefix}["${key}"]: ${resolved.error}` });
      continue;
    }

    if (resolved.endAddress !== undefined) {
      if (Array.isArray(val)) {
        errors.push({
          message: `${pathPrefix}["${key}"]: Range target '${resolved.canonicalKey}' expects a single integer value, not an array.`,
        });
        continue;
      }
      if (typeof val !== 'number' || !Number.isInteger(val) || val < -32768 || val > 32767) {
        errors.push({
          message: `${pathPrefix}["${key}"]: Value ${String(val)} must be a 16-bit signed integer (-32768..32767).`,
        });
        continue;
      }
      out[resolved.canonicalKey] = val;
      continue;
    }

    if (typeof val === 'number') {
      if (!Number.isInteger(val) || val < -32768 || val > 32767) {
        errors.push({
          message: `${pathPrefix}["${key}"]: Value ${val} must be a 16-bit signed integer (-32768..32767).`,
        });
        continue;
      }
      out[resolved.canonicalKey] = val;
    } else if (Array.isArray(val)) {
      if (val.length === 0) {
        errors.push({ message: `${pathPrefix}["${key}"]: Array cannot be empty.` });
        continue;
      }
      if (resolved.address + val.length - 1 > MAX_RAM_ADDRESS) {
        errors.push({
          message: `${pathPrefix}["${key}"]: Array overflows RAM limit (${MAX_RAM_ADDRESS}).`,
        });
        continue;
      }
      const nums: number[] = [];
      let bad = false;
      for (let idx = 0; idx < val.length; idx++) {
        const elem = val[idx];
        if (typeof elem !== 'number' || !Number.isInteger(elem) || elem < -32768 || elem > 32767) {
          errors.push({
            message: `${pathPrefix}["${key}"][${idx}]: Value ${String(elem)} must be a 16-bit signed integer (-32768..32767).`,
          });
          bad = true;
          break;
        }
        nums.push(elem);
      }
      if (!bad) {
        out[resolved.canonicalKey] = nums;
      }
    } else {
      errors.push({
        message: `${pathPrefix}["${key}"]: Expected integer or array of integers.`,
      });
    }
  }

  return out;
}

export function parseJsonTestFile(content: string): TestParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax.';
    let line: number | undefined;
    const posMatch = /position\s+(\d+)/i.exec(msg);
    const lineMatch = /line\s+(\d+)/i.exec(msg);
    if (lineMatch) {
      line = Number(lineMatch[1]);
    } else if (posMatch) {
      line = getLineFromCharOffset(content, Number(posMatch[1]));
    }
    return {
      ok: false,
      format: 'json',
      errors: [{ line, message: `JSON parse error: ${msg}` }],
    };
  }

  const errors: TestParseError[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      format: 'json',
      errors: [{ line: 1, message: 'JSON root must be an object containing a "tests" array.' }],
    };
  }

  const obj = raw as Record<string, unknown>;
  let suiteName: string | undefined;
  if (obj.name !== undefined) {
    if (typeof obj.name !== 'string') {
      errors.push({ message: '"name" must be a string.' });
    } else if (obj.name.trim().length > 0) {
      suiteName = obj.name.trim();
    }
  }

  let defaultMaxCycles = DEFAULT_MAX_CYCLES;
  if (obj.defaultMaxCycles !== undefined) {
    if (
      typeof obj.defaultMaxCycles !== 'number' ||
      !Number.isInteger(obj.defaultMaxCycles) ||
      obj.defaultMaxCycles < 1
    ) {
      errors.push({ message: '"defaultMaxCycles" must be a positive integer.' });
    } else {
      defaultMaxCycles = obj.defaultMaxCycles;
    }
  }

  let defaultRunCycles: number | undefined;
  const rawSuiteRunCycles = obj.runCycles !== undefined ? obj.runCycles : obj.defaultRunCycles;
  if (rawSuiteRunCycles !== undefined) {
    if (
      typeof rawSuiteRunCycles !== 'number' ||
      !Number.isInteger(rawSuiteRunCycles) ||
      rawSuiteRunCycles < 1
    ) {
      errors.push({ message: '"runCycles" must be a positive integer.' });
    } else {
      defaultRunCycles = rawSuiteRunCycles;
    }
  }

  const targets: EfficiencyTargets = {};
  if (obj.targets !== undefined) {
    if (typeof obj.targets !== 'object' || obj.targets === null || Array.isArray(obj.targets)) {
      errors.push({ message: '"targets" must be an object.' });
    } else {
      const t = obj.targets as Record<string, unknown>;
      const fields: Array<keyof EfficiencyTargets> = [
        'parSize',
        'optimalSize',
        'parCycles',
        'optimalCycles',
      ];
      for (const field of fields) {
        if (t[field] !== undefined) {
          const val = t[field];
          if (typeof val !== 'number' || !Number.isInteger(val) || val < 1) {
            errors.push({ message: `"targets.${field}" must be a positive integer.` });
          } else {
            targets[field] = val;
          }
        }
      }
      if (t.correctnessBase !== undefined) {
        if (typeof t.correctnessBase === 'number' && t.correctnessBase >= 0 && t.correctnessBase <= 100) {
          targets.correctnessBase = t.correctnessBase;
        }
      }
    }
  }
  const validatedTargets = validateTargets(targets, errors);

  if (!Array.isArray(obj.tests)) {
    errors.push({ message: 'Missing required "tests" array.' });
    return { ok: false, format: 'json', errors };
  }

  if (obj.tests.length === 0) {
    errors.push({ message: '"tests" array must contain at least one test case.' });
  }

  const tests: TestCase[] = [];
  for (let i = 0; i < obj.tests.length; i++) {
    const item = obj.tests[i];
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push({ message: `tests[${i}] must be a JSON object.` });
      continue;
    }
    const tObj = item as Record<string, unknown>;
    let name = `Test ${i + 1}`;
    if (tObj.name !== undefined) {
      if (typeof tObj.name !== 'string') {
        errors.push({ message: `tests[${i}].name must be a string.` });
      } else if (tObj.name.trim().length > 0) {
        name = tObj.name.trim();
      }
    }

    let maxCycles: number | undefined;
    if (tObj.maxCycles !== undefined) {
      if (
        typeof tObj.maxCycles !== 'number' ||
        !Number.isInteger(tObj.maxCycles) ||
        tObj.maxCycles < 1
      ) {
        errors.push({ message: `tests[${i}].maxCycles must be a positive integer.` });
      } else {
        maxCycles = tObj.maxCycles;
      }
    }

    let runCycles: number | undefined;
    if (tObj.runCycles !== undefined) {
      if (
        typeof tObj.runCycles !== 'number' ||
        !Number.isInteger(tObj.runCycles) ||
        tObj.runCycles < 1
      ) {
        errors.push({ message: `tests[${i}].runCycles must be a positive integer.` });
      } else {
        runCycles = tObj.runCycles;
      }
    }

    let steps: TestStep[] | undefined;
    if (tObj.steps !== undefined) {
      if (!Array.isArray(tObj.steps) || tObj.steps.length === 0) {
        errors.push({ message: `tests[${i}].steps must be a non-empty array of step objects.` });
      } else {
        if (runCycles !== undefined) {
          errors.push({
            message: `tests[${i}] cannot specify both "runCycles" and "steps".`,
          });
        }
        const parsedSteps: TestStep[] = [];
        for (let s = 0; s < tObj.steps.length; s++) {
          const stepRaw = tObj.steps[s];
          if (typeof stepRaw !== 'object' || stepRaw === null || Array.isArray(stepRaw)) {
            errors.push({ message: `tests[${i}].steps[${s}] must be a JSON object.` });
            continue;
          }
          const sObj = stepRaw as Record<string, unknown>;
          if (
            typeof sObj.cycles !== 'number' ||
            !Number.isInteger(sObj.cycles) ||
            sObj.cycles < 1
          ) {
            errors.push({
              message: `tests[${i}].steps[${s}].cycles must be a positive integer.`,
            });
            continue;
          }
          const stepIn = validateJsonMemoryMap(sObj.in, `tests[${i}].steps[${s}].in`, errors);
          const stepExpect = validateJsonMemoryMap(
            sObj.expect,
            `tests[${i}].steps[${s}].expect`,
            errors
          );
          const step: TestStep = { cycles: sObj.cycles };
          if (typeof sObj.description === 'string') step.description = sObj.description;
          if (typeof sObj.measureSpeed === 'boolean') step.measureSpeed = sObj.measureSpeed;
          if (Object.keys(stepIn).length > 0) step.in = stepIn;
          if (Object.keys(stepExpect).length > 0) step.expect = stepExpect;
          parsedSteps.push(step);
        }
        if (parsedSteps.length > 0) {
          steps = parsedSteps;
        }
      }
    }

    const inputMap = validateJsonMemoryMap(tObj.in, `tests[${i}].in`, errors);
    const expectMap = validateJsonMemoryMap(tObj.expect, `tests[${i}].expect`, errors);

    const testCase: TestCase = {
      id: createTestId(),
      name,
      in: inputMap,
      expect: expectMap,
    };
    if (maxCycles !== undefined) testCase.maxCycles = maxCycles;
    if (runCycles !== undefined) testCase.runCycles = runCycles;
    if (steps !== undefined) testCase.steps = steps;
    tests.push(testCase);
  }

  if (errors.length > 0) {
    return { ok: false, format: 'json', errors };
  }

  const suite: TestSuite = {
    name: suiteName,
    defaultMaxCycles,
    targets: validatedTargets,
    tests,
  };
  if (defaultRunCycles !== undefined) {
    suite.runCycles = defaultRunCycles;
  }

  return {
    ok: true,
    format: 'json',
    suite,
    errors: [],
  };
}

export function parseTestFile(content: string, filename?: string): TestParseResult {
  const trimmed = content.trimStart();
  const looksJson =
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    (filename !== undefined && filename.toLowerCase().endsWith('.json'));

  if (looksJson) {
    return parseJsonTestFile(content);
  }
  return parseHackTestFile(content);
}

function formatMemoryMapPlainText(map: Record<string, MemoryValue>): string {
  return Object.entries(map)
    .map(([key, value]) => {
      if (Array.isArray(value)) {
        return `${key}=[${value.join(', ')}]`;
      }
      return `${key}=${value}`;
    })
    .join(', ');
}

export function serializeHackTest(suite: TestSuite): string {
  const lines: string[] = [];

  if (suite.name && suite.name.trim().length > 0) {
    lines.push(`NAME: ${suite.name.trim()}`);
  }
  lines.push(`MAX_CYCLES: ${suite.defaultMaxCycles}`);
  if (suite.runCycles !== undefined) {
    lines.push(`RUN_CYCLES: ${suite.runCycles}`);
  }

  if (suite.targets) {
    if (suite.targets.parSize !== undefined) {
      lines.push(`PAR_SIZE: ${suite.targets.parSize}`);
    }
    if (suite.targets.optimalSize !== undefined) {
      lines.push(`OPTIMAL_SIZE: ${suite.targets.optimalSize}`);
    }
    if (suite.targets.parCycles !== undefined) {
      lines.push(`PAR_CYCLES: ${suite.targets.parCycles}`);
    }
    if (suite.targets.optimalCycles !== undefined) {
      lines.push(`OPTIMAL_CYCLES: ${suite.targets.optimalCycles}`);
    }
  }

  for (let i = 0; i < suite.tests.length; i++) {
    const test = suite.tests[i];
    lines.push('');
    const title = test.name.trim();
    lines.push(title.length > 0 ? `TEST ${title}` : `TEST Test ${i + 1}`);

    if (test.steps && test.steps.length > 0) {
      const initInStr = formatMemoryMapPlainText(test.in);
      if (initInStr.length > 0) {
        lines.push(`IN: ${initInStr}`);
      }
      for (const step of test.steps) {
        lines.push(`STEP ${step.cycles}`);
        if (step.in) {
          const stepInStr = formatMemoryMapPlainText(step.in);
          if (stepInStr.length > 0) {
            lines.push(`IN: ${stepInStr}`);
          }
        }
        if (step.expect) {
          const stepExpectStr = formatMemoryMapPlainText(step.expect);
          if (stepExpectStr.length > 0) {
            lines.push(`EXPECT: ${stepExpectStr}`);
          }
        }
      }
    } else {
      if (test.runCycles !== undefined) {
        lines.push(`RUN_CYCLES: ${test.runCycles}`);
      }
      if (test.maxCycles !== undefined) {
        lines.push(`MAX_CYCLES: ${test.maxCycles}`);
      }
      const inStr = formatMemoryMapPlainText(test.in);
      lines.push(inStr.length > 0 ? `IN: ${inStr}` : 'IN:');
      const expectStr = formatMemoryMapPlainText(test.expect);
      lines.push(expectStr.length > 0 ? `EXPECT: ${expectStr}` : 'EXPECT:');
    }
  }

  return `${lines.join('\n')}\n`;
}

export function serializeJson(suite: TestSuite): string {
  const payload: Record<string, unknown> = {};
  if (suite.name && suite.name.trim().length > 0) {
    payload.name = suite.name.trim();
  }
  payload.defaultMaxCycles = suite.defaultMaxCycles;
  if (suite.runCycles !== undefined) {
    payload.runCycles = suite.runCycles;
  }

  if (
    suite.targets &&
    (suite.targets.parSize !== undefined ||
      suite.targets.optimalSize !== undefined ||
      suite.targets.parCycles !== undefined ||
      suite.targets.optimalCycles !== undefined)
  ) {
    const cleanTargets: Record<string, number> = {};
    if (suite.targets.parSize !== undefined) cleanTargets.parSize = suite.targets.parSize;
    if (suite.targets.optimalSize !== undefined) cleanTargets.optimalSize = suite.targets.optimalSize;
    if (suite.targets.parCycles !== undefined) cleanTargets.parCycles = suite.targets.parCycles;
    if (suite.targets.optimalCycles !== undefined) {
      cleanTargets.optimalCycles = suite.targets.optimalCycles;
    }
    payload.targets = cleanTargets;
  }

  payload.tests = suite.tests.map((test, i) => {
    const item: Record<string, unknown> = {
      name: test.name.trim() || `Test ${i + 1}`,
    };
    if (test.steps && test.steps.length > 0) {
      if (Object.keys(test.in).length > 0) {
        item.in = test.in;
      }
      if (Object.keys(test.expect).length > 0) {
        item.expect = test.expect;
      }
      item.steps = test.steps.map((step) => {
        const sObj: Record<string, unknown> = { cycles: step.cycles };
        if (step.in && Object.keys(step.in).length > 0) {
          sObj.in = step.in;
        }
        if (step.expect && Object.keys(step.expect).length > 0) {
          sObj.expect = step.expect;
        }
        return sObj;
      });
    } else {
      item.in = test.in;
      item.expect = test.expect;
      if (test.maxCycles !== undefined) {
        item.maxCycles = test.maxCycles;
      }
      if (test.runCycles !== undefined) {
        item.runCycles = test.runCycles;
      }
    }
    return item;
  });

  return `${JSON.stringify(payload, null, 2)}\n`;
}
