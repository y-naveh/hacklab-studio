import type { AssembleResult } from './assembler';
import {
  CYCLE_FLAG_HAS_JUMP,
  CYCLE_FLAG_IS_C,
  CYCLE_FLAG_JUMPED,
  CYCLE_FLAG_WRITES_DEST,
  HackCPU,
  MAX_RAM_ADDRESS,
  toInt16,
} from './cpu';
import { type EfficiencyReport, gradeEfficiency } from './efficiency';

export type TstFormatKind = 'D' | 'B' | 'X' | 'S';

export interface TstOutputColumn {
  rawHeader: string;
  target: string; // e.g. 'RAM[0]', 'R1', 'A', 'D', 'PC'
  kind: 'ram' | 'A' | 'D' | 'PC';
  address?: number;
  format: TstFormatKind;
  padLeft: number;
  width: number;
  padRight: number;
}

export interface TstCellComparison {
  columnIndex: number;
  header: string;
  actual: string;
  expected?: string;
  passed: boolean;
}

export interface TstRowComparison {
  rowIndex: number;
  passed: boolean;
  actualLine: string;
  expectedLine?: string;
  cells: TstCellComparison[];
}

export interface AsmTstRunResult {
  ok: boolean;
  passed: boolean;
  hasCmp: boolean;
  parseErrors: string[];
  runtimeError?: string;
  outputFile?: string;
  compareTo?: string;
  columns: TstOutputColumn[];
  outText: string;
  cmpText?: string;
  rows: TstRowComparison[];
  passedRows: number;
  totalRows: number;
  totalCycles: number;
  efficiency: EfficiencyReport | null;
}

const NAMED_RAM: Record<string, number> = {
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
};

type TstStmt =
  | { kind: 'load'; file: string }
  | { kind: 'output-file'; file: string }
  | { kind: 'compare-to'; file: string }
  | { kind: 'output-list'; columns: TstOutputColumn[] }
  | { kind: 'set'; target: string; value: number }
  | { kind: 'ticktock' }
  | { kind: 'output' }
  | { kind: 'repeat'; count: number; body: TstStmt[] };

const MAX_TST_TOTAL_CYCLES = 2_000_000;

function stripTstComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (src[i] === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      if (i < n) i += 2;
    } else {
      out += src[i++];
    }
  }
  return out;
}

function tokenizeTst(src: string): string[] {
  const clean = stripTstComments(src);
  const tokens: string[] = [];
  let i = 0;
  const n = clean.length;
  while (i < n) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '{' || ch === '}') {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === '"') {
      let s = '';
      i++;
      while (i < n && clean[i] !== '"') s += clean[i++];
      if (i < n) i++;
      tokens.push(s);
      continue;
    }
    let tok = '';
    while (i < n && !/[\s,;{}]/.test(clean[i])) {
      tok += clean[i++];
    }
    tokens.push(tok);
  }
  return tokens;
}

export function parseTstNumber(raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const t = raw.trim();
  if (/^%B[01]+$/i.test(t)) {
    const bits = t.slice(2);
    return { ok: true, value: toInt16(Number.parseInt(bits, 2)) };
  }
  if (/^%X[0-9a-fA-F]+$/i.test(t)) {
    const hex = t.slice(2);
    return { ok: true, value: toInt16(Number.parseInt(hex, 16)) };
  }
  if (/^%D[+-]?\d+$/i.test(t)) {
    return { ok: true, value: toInt16(Number(t.slice(2))) };
  }
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(t)) {
    return { ok: true, value: toInt16(Number.parseInt(t, 16)) };
  }
  if (/^0[bB][01]+$/.test(t)) {
    return { ok: true, value: toInt16(Number.parseInt(t.slice(2), 2)) };
  }
  if (/^[+-]?\d+$/.test(t)) {
    const num = Number(t);
    if (!Number.isSafeInteger(num) || num < -32768 || num > 65535) {
      return { ok: false, error: `Numeric literal '${raw}' out of 16-bit range.` };
    }
    return { ok: true, value: toInt16(num) };
  }
  return { ok: false, error: `Invalid numeric literal '${raw}'.` };
}

function parseOutputColumn(spec: string): { ok: true; col: TstOutputColumn } | { ok: false; error: string } {
  const m = /^([^%]+)(?:%([DBXS])(\d+)\.(\d+)\.(\d+))?$/i.exec(spec.trim());
  if (!m) {
    return { ok: false, error: `Invalid output-list specification '${spec}'.` };
  }
  const target = m[1].trim();
  const format = (m[2]?.toUpperCase() ?? 'D') as TstFormatKind;
  const padLeft = m[3] ? Number(m[3]) : 1;
  const width = m[4] ? Number(m[4]) : 6;
  const padRight = m[5] ? Number(m[5]) : 1;

  if (target === 'A' || target === 'D' || target === 'PC') {
    return {
      ok: true,
      col: { rawHeader: target, target, kind: target, format, padLeft, width, padRight },
    };
  }

  if (Object.prototype.hasOwnProperty.call(NAMED_RAM, target)) {
    return {
      ok: true,
      col: {
        rawHeader: target,
        target,
        kind: 'ram',
        address: NAMED_RAM[target],
        format,
        padLeft,
        width,
        padRight,
      },
    };
  }

  const ramM = /^RAM\[(\d+)\]$/i.exec(target);
  if (ramM) {
    const address = Number(ramM[1]);
    if (address < 0 || address > MAX_RAM_ADDRESS) {
      return { ok: false, error: `RAM address out of range in output-list: '${target}'.` };
    }
    return {
      ok: true,
      col: {
        rawHeader: target,
        target: `RAM[${address}]`,
        kind: 'ram',
        address,
        format,
        padLeft,
        width,
        padRight,
      },
    };
  }

  return { ok: false, error: `Unsupported output-list target '${target}'.` };
}

function parseStatements(
  tokens: string[],
  state: { pos: number },
  errors: string[],
  stopAtBrace = false
): TstStmt[] {
  const stmts: TstStmt[] = [];

  while (state.pos < tokens.length) {
    const tok = tokens[state.pos];
    if (tok === ',' || tok === ';') {
      state.pos++;
      continue;
    }
    if (tok === '}') {
      if (stopAtBrace) {
        state.pos++;
        return stmts;
      }
      errors.push("Unexpected '}' in .tst script.");
      state.pos++;
      continue;
    }

    const cmd = tok.toLowerCase();
    state.pos++;

    if (cmd === 'load') {
      const file = tokens[state.pos++] ?? '';
      stmts.push({ kind: 'load', file });
    } else if (cmd === 'output-file') {
      const file = tokens[state.pos++] ?? '';
      stmts.push({ kind: 'output-file', file });
    } else if (cmd === 'compare-to') {
      const file = tokens[state.pos++] ?? '';
      stmts.push({ kind: 'compare-to', file });
    } else if (cmd === 'output-list') {
      const columns: TstOutputColumn[] = [];
      while (
        state.pos < tokens.length &&
        tokens[state.pos] !== ';' &&
        tokens[state.pos] !== ',' &&
        tokens[state.pos] !== '}'
      ) {
        const rawCol = tokens[state.pos++];
        const parsed = parseOutputColumn(rawCol);
        if (!parsed.ok) {
          errors.push(parsed.error);
        } else {
          columns.push(parsed.col);
        }
      }
      stmts.push({ kind: 'output-list', columns });
    } else if (cmd === 'set') {
      const target = tokens[state.pos++] ?? '';
      const rawVal = tokens[state.pos++] ?? '';
      const parsedVal = parseTstNumber(rawVal);
      if (!parsedVal.ok) {
        errors.push(`set ${target}: ${parsedVal.error}`);
      } else {
        stmts.push({ kind: 'set', target, value: parsedVal.value });
      }
    } else if (cmd === 'ticktock') {
      stmts.push({ kind: 'ticktock' });
    } else if (cmd === 'output') {
      stmts.push({ kind: 'output' });
    } else if (cmd === 'repeat') {
      let count = 1;
      if (tokens[state.pos] !== '{') {
        const rawCount = tokens[state.pos++] ?? '';
        const n = Number(rawCount);
        if (!Number.isInteger(n) || n < 0) {
          errors.push(`Invalid repeat count '${rawCount}'.`);
          count = 0;
        } else {
          count = n;
        }
      }
      if (tokens[state.pos] === '{') {
        state.pos++;
        const body = parseStatements(tokens, state, errors, true);
        stmts.push({ kind: 'repeat', count, body });
      } else {
        errors.push("Expected '{' after repeat count.");
      }
    } else if (cmd === 'breakpoint' || cmd === 'clear-breakpoints' || cmd === 'echo') {
      while (state.pos < tokens.length && tokens[state.pos] !== ';' && tokens[state.pos] !== ',') {
        state.pos++;
      }
    } else {
      errors.push(`Unknown .tst command '${tok}'.`);
    }
  }

  return stmts;
}

function formatHeaderCell(col: TstOutputColumn): string {
  const totalWidth = col.padLeft + col.width + col.padRight;
  const label = col.rawHeader;
  if (label.length >= totalWidth) return label.slice(0, totalWidth);
  const diff = totalWidth - label.length;
  const left = Math.floor(diff / 2);
  const right = diff - left;
  return ' '.repeat(left) + label + ' '.repeat(right);
}

function formatValueCell(val: number, col: TstOutputColumn): string {
  let text: string;
  if (col.format === 'B') {
    const unsigned = val & 0xffff;
    const raw = unsigned.toString(2).padStart(col.width, '0');
    text = raw.length > col.width ? raw.slice(raw.length - col.width) : raw;
  } else if (col.format === 'X') {
    const unsigned = val & 0xffff;
    text = unsigned.toString(16).toUpperCase().padStart(col.width, '0');
  } else if (col.format === 'S') {
    text = String(val).padEnd(col.width, ' ');
  } else {
    // Signed decimal right-aligned in col.width
    text = String(val).padStart(col.width, ' ');
  }
  return ' '.repeat(col.padLeft) + text + ' '.repeat(col.padRight);
}

function splitPipeRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return [trimmed];
  const inner = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
  return inner.split('|');
}

function parseCmpRows(cmpText: string): string[] {
  return cmpText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
}

function isUnconditionalNoDestJump(instr: number): boolean {
  return (instr & 0xe03f) === 0xe007;
}

export function runAsmTstScript(
  program: AssembleResult,
  tstSource: string,
  cmpSource?: string
): AsmTstRunResult {
  const tokens = tokenizeTst(tstSource);
  const parseErrors: string[] = [];
  const state = { pos: 0 };
  const stmts = parseStatements(tokens, state, parseErrors, false);

  if (parseErrors.length > 0) {
    return {
      ok: false,
      passed: false,
      hasCmp: Boolean(cmpSource && cmpSource.trim().length > 0),
      parseErrors,
      columns: [],
      outText: '',
      cmpText: cmpSource,
      rows: [],
      passedRows: 0,
      totalRows: 0,
      totalCycles: 0,
      efficiency: null,
    };
  }

  const cpu = new HackCPU(program.rom);
  let columns: TstOutputColumn[] = [];
  let outputFile: string | undefined;
  let compareTo: string | undefined;
  const outputLines: string[] = [];
  let headerEmitted = false;
  let runtimeError: string | undefined;

  // Telemetry for Automatic Efficiency Grader (ignoring post-halt spin cycles)
  let totalCycles = 0;
  let activeCycles = 0;
  let totalA = 0;
  let totalC = 0;
  let totalJumps = 0;
  let totalJumpsTaken = 0;
  let totalAluMemOps = 0;
  const romExecCounts = new Uint32Array(program.rom.length);
  const terminationSet = new Set<number>();
  let inSpinLoop = false;

  const readColumnVal = (col: TstOutputColumn): number => {
    if (col.kind === 'A') return cpu.A;
    if (col.kind === 'D') return cpu.D;
    if (col.kind === 'PC') return cpu.PC;
    return cpu.ram[col.address ?? 0];
  };

  const applySet = (target: string, value: number): void => {
    const t = target.trim();
    if (t === 'PC') {
      cpu.PC = value & 0x7fff;
      inSpinLoop = false;
      return;
    }
    if (t === 'A') {
      cpu.A = toInt16(value);
      return;
    }
    if (t === 'D') {
      cpu.D = toInt16(value);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_RAM, t)) {
      cpu.writeRam(NAMED_RAM[t], value);
      return;
    }
    const ramM = /^RAM\[(\d+)\]$/i.exec(t);
    if (ramM) {
      const addr = Number(ramM[1]);
      if (addr < 0 || addr > MAX_RAM_ADDRESS) {
        runtimeError = `RAM address out of range in set '${t}'.`;
        return;
      }
      cpu.writeRam(addr, value);
      return;
    }
    runtimeError = `Unsupported set target '${target}'.`;
  };

  const execTickTock = (): void => {
    if (totalCycles >= MAX_TST_TOTAL_CYCLES) {
      runtimeError = `Script exceeded maximum total cycle limit (${MAX_TST_TOTAL_CYCLES.toLocaleString()}).`;
      return;
    }
    const pc = cpu.PC;
    if (pc < 0 || pc >= program.rom.length) {
      runtimeError = `PC (${pc}) fell past end of assembled ROM (${program.rom.length} instructions). End your program with a termination loop such as (END) / @END / 0;JMP.`;
      return;
    }

    const instr = program.rom[pc];
    // Detect entry into canonical halt loop so post-halt spins don't skew Automatic Efficiency Grader
    if (!inSpinLoop) {
      if (
        (instr & 0x8000) === 0 &&
        instr === pc &&
        pc + 1 < program.rom.length &&
        isUnconditionalNoDestJump(program.rom[pc + 1])
      ) {
        terminationSet.add(pc);
        terminationSet.add(pc + 1);
        inSpinLoop = true;
      } else if (isUnconditionalNoDestJump(instr) && cpu.A === pc) {
        terminationSet.add(pc);
        inSpinLoop = true;
      }
    }

    const flags = cpu.executeCycle();
    if (flags < 0) {
      runtimeError = cpu.lastError ?? 'CPU runtime error during ticktock.';
      return;
    }
    totalCycles++;
    if (!inSpinLoop) {
      activeCycles++;
      romExecCounts[pc]++;
      if ((flags & CYCLE_FLAG_IS_C) !== 0) {
        totalC++;
        if ((flags & CYCLE_FLAG_HAS_JUMP) !== 0) totalJumps++;
        if ((flags & CYCLE_FLAG_JUMPED) !== 0) totalJumpsTaken++;
        if ((flags & CYCLE_FLAG_WRITES_DEST) !== 0) totalAluMemOps++;
      } else {
        totalA++;
      }
    }
  };

  const execList = (list: TstStmt[]): void => {
    for (let i = 0; i < list.length; i++) {
      if (runtimeError) return;
      const st = list[i];
      switch (st.kind) {
        case 'load':
          cpu.reset(program.rom);
          inSpinLoop = false;
          break;
        case 'output-file':
          outputFile = st.file;
          break;
        case 'compare-to':
          compareTo = st.file;
          break;
        case 'output-list':
          columns = st.columns;
          if (!headerEmitted && columns.length > 0) {
            outputLines.push(`|${columns.map(formatHeaderCell).join('|')}|`);
            headerEmitted = true;
          }
          break;
        case 'set':
          applySet(st.target, st.value);
          break;
        case 'ticktock':
          execTickTock();
          break;
        case 'output':
          if (!headerEmitted && columns.length > 0) {
            outputLines.push(`|${columns.map(formatHeaderCell).join('|')}|`);
            headerEmitted = true;
          }
          outputLines.push(
            `|${columns.map((c) => formatValueCell(readColumnVal(c), c)).join('|')}|`
          );
          break;
        case 'repeat':
          for (let r = 0; r < st.count; r++) {
            execList(st.body);
            if (runtimeError) return;
          }
          break;
      }
    }
  };

  execList(stmts);

  const outText = outputLines.length > 0 ? `${outputLines.join('\n')}\n` : '';
  const hasCmp = Boolean(cmpSource && cmpSource.trim().length > 0);
  const rows: TstRowComparison[] = [];
  let passedRows = 0;

  // Compare data rows (index 1..N when header row exists)
  const actualDataLines = headerEmitted ? outputLines.slice(1) : outputLines;
  const cmpLines = hasCmp && cmpSource ? parseCmpRows(cmpSource) : [];
  const cmpDataLines =
    hasCmp && cmpLines.length > 0 && headerEmitted ? cmpLines.slice(1) : cmpLines;

  const rowCount = hasCmp
    ? Math.max(actualDataLines.length, cmpDataLines.length)
    : actualDataLines.length;

  for (let r = 0; r < rowCount; r++) {
    const actLine = actualDataLines[r] ?? '';
    const expLine = hasCmp ? cmpDataLines[r] : undefined;
    const actCells = actLine ? splitPipeRow(actLine) : [];
    const expCells = expLine !== undefined ? splitPipeRow(expLine) : [];
    const colCount = Math.max(columns.length, actCells.length, expCells.length);

    const cells: TstCellComparison[] = [];
    let rowPass = !runtimeError;

    if (hasCmp && (actLine === '' || expLine === undefined)) {
      rowPass = false;
    }

    for (let c = 0; c < colCount; c++) {
      const header = columns[c]?.rawHeader ?? `Col ${c + 1}`;
      const actual = (actCells[c] ?? '').trim();
      const expected = hasCmp ? (expCells[c] ?? '').trim() : undefined;
      let cellPass = true;
      if (hasCmp) {
        if (expected === undefined) {
          cellPass = false;
        } else if (expected === '*') {
          cellPass = true;
        } else {
          cellPass = actual === expected;
        }
      }
      if (!cellPass) rowPass = false;
      cells.push({
        columnIndex: c,
        header,
        actual,
        expected,
        passed: cellPass,
      });
    }

    if (rowPass) passedRows++;
    rows.push({
      rowIndex: r,
      passed: rowPass,
      actualLine: actLine,
      expectedLine: expLine,
      cells,
    });
  }

  const passed = !runtimeError && (hasCmp ? rowCount > 0 && passedRows === rowCount : true);

  let efficiency: EfficiencyReport | null = null;
  if (passed && hasCmp && program.rom.length > 0) {
    efficiency = gradeEfficiency(
      program,
      {
        totalCycles: activeCycles,
        totalAInstructions: totalA,
        totalCInstructions: totalC,
        totalJumpsExecuted: totalJumps,
        totalJumpsTaken,
        totalAluMemOps,
        romExecCounts: Array.from(romExecCounts),
        terminationLoopAddresses: Array.from(terminationSet).sort((a, b) => a - b),
      },
      [{ cycles: activeCycles, maxCycles: Math.max(activeCycles, 10000), isTimed: true }]
    );
  }

  return {
    ok: !runtimeError,
    passed,
    hasCmp,
    parseErrors,
    runtimeError,
    outputFile,
    compareTo,
    columns,
    outText,
    cmpText: cmpSource,
    rows,
    passedRows,
    totalRows: rowCount,
    totalCycles,
    efficiency,
  };
}
