import { assemble } from '../asm/assembler';
import { compileHDL, CompileOptions } from './simulator';
import { maskBits, toSigned16 } from './standardChips';
import { Diagnostic, NumberFormat } from './types';

export type HdlTstFormatKind = 'B' | 'D' | 'X' | 'S';

export interface HdlTstColumn {
  rawHeader: string;
  target: string;
  kind: 'time' | 'pin' | 'ram' | 'reg';
  partName?: string;
  address?: number;
  width: number;
  format: HdlTstFormatKind;
  padLeft: number;
  fieldWidth: number;
  padRight: number;
}

export interface HdlTstCellDiff {
  columnIndex: number;
  header: string;
  actualRaw: string;
  expectedRaw?: string;
  numericActual?: number;
  width: number;
  passed: boolean;
}

export interface HdlTstRowDiff {
  rowIndex: number;
  passed: boolean;
  actualLine: string;
  expectedLine?: string;
  cells: HdlTstCellDiff[];
}

export interface HdlTstRunResult {
  compiled: boolean;
  ok: boolean;
  passed: boolean;
  hasCmp: boolean;
  diagnostics: Diagnostic[];
  parseErrors: string[];
  runtimeError?: string;
  outputFile?: string;
  compareTo?: string;
  columns: HdlTstColumn[];
  outText: string;
  cmpText?: string;
  rows: HdlTstRowDiff[];
  passedRows: number;
  totalRows: number;
  gateCost: number;
  criticalDepth: number;
}

type HdlTstStmt =
  | { kind: 'load'; file: string }
  | { kind: 'output-file'; file: string }
  | { kind: 'compare-to'; file: string }
  | { kind: 'output-list'; specs: string[] }
  | { kind: 'set'; target: string; value: number }
  | { kind: 'rom-load'; file: string }
  | { kind: 'eval' }
  | { kind: 'tick' }
  | { kind: 'tock' }
  | { kind: 'output' }
  | { kind: 'repeat'; count: number; body: HdlTstStmt[] };

const MAX_HDL_TST_STEPS = 500_000;

function stripComments(src: string): string {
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

function tokenize(src: string): string[] {
  const clean = stripComments(src);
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

function parseHdlTstVal(raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const t = raw.trim();
  if (t === 'true') return { ok: true, value: 0xffff };
  if (t === 'false') return { ok: true, value: 0 };
  if (/^%B[01]+$/i.test(t)) {
    return { ok: true, value: Number.parseInt(t.slice(2), 2) & 0xffff };
  }
  if (/^%X[0-9a-fA-F]+$/i.test(t)) {
    return { ok: true, value: Number.parseInt(t.slice(2), 16) & 0xffff };
  }
  if (/^%D[+-]?\d+$/i.test(t)) {
    return { ok: true, value: Number(t.slice(2)) & 0xffff };
  }
  if (/^0[bB][01]+$/.test(t)) {
    return { ok: true, value: Number.parseInt(t.slice(2), 2) & 0xffff };
  }
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(t)) {
    return { ok: true, value: Number.parseInt(t, 16) & 0xffff };
  }
  if (/^[+-]?\d+$/.test(t)) {
    const n = Number(t);
    if (!Number.isSafeInteger(n) || n < -32768 || n > 65535) {
      return { ok: false, error: `Numeric literal '${raw}' out of 16-bit range.` };
    }
    return { ok: true, value: n & 0xffff };
  }
  return { ok: false, error: `Invalid numeric literal '${raw}'.` };
}

function parseStatements(
  tokens: string[],
  state: { pos: number },
  errors: string[],
  stopAtBrace = false
): HdlTstStmt[] {
  const stmts: HdlTstStmt[] = [];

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
      stmts.push({ kind: 'load', file: tokens[state.pos++] ?? '' });
    } else if (cmd === 'output-file') {
      stmts.push({ kind: 'output-file', file: tokens[state.pos++] ?? '' });
    } else if (cmd === 'compare-to') {
      stmts.push({ kind: 'compare-to', file: tokens[state.pos++] ?? '' });
    } else if (cmd === 'output-list') {
      const specs: string[] = [];
      while (
        state.pos < tokens.length &&
        tokens[state.pos] !== ';' &&
        tokens[state.pos] !== ',' &&
        tokens[state.pos] !== '}'
      ) {
        specs.push(tokens[state.pos++]);
      }
      stmts.push({ kind: 'output-list', specs });
    } else if (cmd === 'set') {
      const target = tokens[state.pos++] ?? '';
      const rawVal = tokens[state.pos++] ?? '';
      const parsed = parseHdlTstVal(rawVal);
      if (!parsed.ok) errors.push(`set ${target}: ${parsed.error}`);
      else stmts.push({ kind: 'set', target, value: parsed.value });
    } else if (cmd === 'rom32k') {
      const sub = (tokens[state.pos++] ?? '').toLowerCase();
      if (sub === 'load') {
        const file = tokens[state.pos++] ?? '';
        stmts.push({ kind: 'rom-load', file });
      } else {
        errors.push(`Unsupported ROM32K subcommand '${sub}'.`);
      }
    } else if (cmd === 'eval') {
      stmts.push({ kind: 'eval' });
    } else if (cmd === 'tick') {
      stmts.push({ kind: 'tick' });
    } else if (cmd === 'tock') {
      stmts.push({ kind: 'tock' });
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
    } else if (cmd === 'echo' || cmd === 'breakpoint' || cmd === 'clear-breakpoints') {
      while (state.pos < tokens.length && tokens[state.pos] !== ';' && tokens[state.pos] !== ',') {
        state.pos++;
      }
    } else {
      errors.push(`Unknown .tst command '${tok}'.`);
    }
  }

  return stmts;
}

export function parseHackBinaryFile(content: string): number[] {
  const words: number[] = [];
  const lines = content.split(/\r?\n/);
  let looksBinary = true;
  for (const raw of lines) {
    const clean = raw.split('//')[0].trim();
    if (!clean) continue;
    if (/^[01]{16}$/.test(clean)) {
      words.push(Number.parseInt(clean, 2) & 0xffff);
    } else {
      looksBinary = false;
      break;
    }
  }
  if (looksBinary && words.length > 0) return words;

  // Fallback: if user attached an .asm file for ROM32K load, assemble it
  const asm = assemble(content);
  if (asm.ok) return Array.from(asm.rom);
  return words;
}

function resolveColumns(
  specs: string[],
  pinWidths: Map<string, number>,
  errors: string[]
): HdlTstColumn[] {
  const cols: HdlTstColumn[] = [];
  for (const spec of specs) {
    const m = /^([^%]+)(?:%([BDXS])(\d+)\.(\d+)\.(\d+))?$/i.exec(spec.trim());
    if (!m) {
      errors.push(`Invalid output-list specification '${spec}'.`);
      continue;
    }
    const target = m[1].trim();
    const format = (m[2]?.toUpperCase() ?? 'B') as HdlTstFormatKind;
    const padLeft = m[3] ? Number(m[3]) : 1;
    const fieldWidth = m[4] ? Number(m[4]) : 1;
    const padRight = m[5] ? Number(m[5]) : 1;

    if (target === 'time') {
      cols.push({
        rawHeader: 'time',
        target: 'time',
        kind: 'time',
        width: 16,
        format,
        padLeft,
        fieldWidth,
        padRight,
      });
      continue;
    }

    const regM = /^(ARegister|DRegister|PC|Register)\[\s*\]$/i.exec(target);
    if (regM) {
      const partName = regM[1];
      cols.push({
        rawHeader: target,
        target,
        kind: 'reg',
        partName,
        width: partName === 'PC' ? 15 : 16,
        format,
        padLeft,
        fieldWidth,
        padRight,
      });
      continue;
    }

    const memM = /^(RAM16K|RAM4K|RAM512|RAM64|RAM8|ROM32K|Screen|Memory)\[\s*(\d+)\s*\]$/i.exec(target);
    if (memM) {
      cols.push({
        rawHeader: target,
        target,
        kind: 'ram',
        partName: memM[1],
        address: Number(memM[2]),
        width: 16,
        format,
        padLeft,
        fieldWidth,
        padRight,
      });
      continue;
    }

    const pinW = pinWidths.get(target);
    if (pinW !== undefined) {
      cols.push({
        rawHeader: target,
        target,
        kind: 'pin',
        width: pinW,
        format,
        padLeft,
        fieldWidth,
        padRight,
      });
      continue;
    }

    // Allow referencing internal pins even if not in header
    cols.push({
      rawHeader: target,
      target,
      kind: 'pin',
      width: format === 'B' ? fieldWidth : 16,
      format,
      padLeft,
      fieldWidth,
      padRight,
    });
  }
  return cols;
}

function formatHeaderCell(col: HdlTstColumn): string {
  const totalWidth = col.padLeft + col.fieldWidth + col.padRight;
  const label = col.rawHeader;
  if (label.length >= totalWidth) return label.slice(0, totalWidth);
  const diff = totalWidth - label.length;
  const left = Math.floor(diff / 2);
  const right = diff - left;
  return ' '.repeat(left) + label + ' '.repeat(right);
}

function formatCellValue(col: HdlTstColumn, val: number | string): string {
  let text: string;
  if (typeof val === 'string') {
    text = val.padEnd(col.fieldWidth, ' ');
  } else if (col.format === 'B') {
    const masked = val & maskBits(col.width);
    const bin = masked.toString(2).padStart(col.fieldWidth, '0');
    text = bin.length > col.fieldWidth ? bin.slice(bin.length - col.fieldWidth) : bin;
  } else if (col.format === 'X') {
    const masked = val & maskBits(col.width);
    text = masked.toString(16).toUpperCase().padStart(col.fieldWidth, '0');
  } else if (col.format === 'S') {
    text = String(val).padEnd(col.fieldWidth, ' ');
  } else {
    const num = col.width === 16 ? toSigned16(val) : val & maskBits(col.width);
    text = String(num).padStart(col.fieldWidth, ' ');
  }
  return ' '.repeat(col.padLeft) + text + ' '.repeat(col.padRight);
}

function splitPipeRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return [trimmed];
  const inner = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
  return inner.split('|');
}

export function formatHdlCellDisplay(
  cell: HdlTstCellDiff,
  displayFormat: NumberFormat | 'raw'
): string {
  if (displayFormat === 'raw' || cell.numericActual === undefined) {
    return cell.actualRaw;
  }
  const masked = cell.numericActual & maskBits(cell.width);
  if (displayFormat === 'bin') return masked.toString(2).padStart(cell.width, '0');
  if (displayFormat === 'hex') {
    return '0x' + masked.toString(16).toUpperCase().padStart(Math.max(1, Math.ceil(cell.width / 4)), '0');
  }
  return cell.width === 16 ? String(toSigned16(masked)) : String(masked);
}

export interface HdlTstOptions {
  compileOptions?: CompileOptions;
  /** Optional map of filename -> file text (e.g. .hack binary for ROM32K load). */
  romFiles?: Record<string, string>;
}

export function runHdlTstScript(
  hdlSource: string,
  tstSource: string,
  cmpSource?: string,
  options: HdlTstOptions = {}
): HdlTstRunResult {
  const compiled = compileHDL(hdlSource, options.compileOptions ?? {});
  const hasCmp = Boolean(cmpSource && cmpSource.trim().length > 0);

  if (!compiled.ok || !compiled.simulator) {
    return {
      compiled: false,
      ok: false,
      passed: false,
      hasCmp,
      diagnostics: compiled.diagnostics,
      parseErrors: [],
      columns: [],
      outText: '',
      cmpText: cmpSource,
      rows: [],
      passedRows: 0,
      totalRows: 0,
      gateCost: compiled.gateCost,
      criticalDepth: compiled.criticalDepth,
    };
  }

  const tokens = tokenize(tstSource);
  const parseErrors: string[] = [];
  const state = { pos: 0 };
  const stmts = parseStatements(tokens, state, parseErrors, false);

  if (parseErrors.length > 0) {
    return {
      compiled: true,
      ok: false,
      passed: false,
      hasCmp,
      diagnostics: compiled.diagnostics,
      parseErrors,
      columns: [],
      outText: '',
      cmpText: cmpSource,
      rows: [],
      passedRows: 0,
      totalRows: 0,
      gateCost: compiled.gateCost,
      criticalDepth: compiled.criticalDepth,
    };
  }

  const sim = compiled.simulator;
  const pinWidths = new Map<string, number>();
  const inputNames = new Set<string>();
  const outputNames = new Set<string>();
  for (const p of sim.inputs) {
    pinWidths.set(p.name, p.width);
    inputNames.add(p.name);
  }
  for (const p of sim.outputs) {
    pinWidths.set(p.name, p.width);
    outputNames.add(p.name);
  }
  for (const w of sim.internalWireDefs) {
    pinWidths.set(w.name, w.width);
  }

  let columns: HdlTstColumn[] = [];
  let outputFile: string | undefined;
  let compareTo: string | undefined;
  const outputLines: string[] = [];
  const rowNumericVals: Array<Array<number | undefined>> = [];
  let headerEmitted = false;
  let runtimeError: string | undefined;
  let executedSteps = 0;

  const readCol = (col: HdlTstColumn): { display: number | string; numeric?: number } => {
    if (col.kind === 'time') {
      return { display: sim.timeLabel };
    }
    if (col.kind === 'reg') {
      const v = sim.getNamedPartRegister(col.partName ?? '') ?? 0;
      return { display: v, numeric: v };
    }
    if (col.kind === 'ram') {
      const v = sim.getNamedMemoryWord(col.partName ?? '', col.address ?? 0) ?? 0;
      return { display: v, numeric: v };
    }
    if (inputNames.has(col.target)) {
      const v = sim.getInput(col.target);
      return { display: v, numeric: v };
    }
    if (outputNames.has(col.target)) {
      const v = sim.getOutput(col.target);
      return { display: v, numeric: v };
    }
    const internal = sim.getInternalPins().find((w) => w.name === col.target);
    const v = internal?.value ?? 0;
    return { display: v, numeric: v };
  };

  const applySet = (target: string, value: number): void => {
    const memM = /^(RAM16K|RAM4K|RAM512|RAM64|RAM8|Screen|Memory)\[\s*(\d+)\s*\]$/i.exec(target);
    if (memM) {
      sim.setNamedMemoryWord(memM[1], Number(memM[2]), value);
      return;
    }
    if (target === 'Keyboard') {
      sim.setKeyboard(value);
      return;
    }
    if (inputNames.has(target)) {
      sim.setInput(target, value);
      return;
    }
    runtimeError = `Cannot set unknown input pin '${target}' on chip '${sim.name}'.`;
  };

  const execList = (list: HdlTstStmt[]): void => {
    for (let i = 0; i < list.length; i++) {
      if (runtimeError) return;
      const st = list[i];
      switch (st.kind) {
        case 'load':
          sim.reset();
          break;
        case 'output-file':
          outputFile = st.file;
          break;
        case 'compare-to':
          compareTo = st.file;
          break;
        case 'output-list': {
          const colErrors: string[] = [];
          columns = resolveColumns(st.specs, pinWidths, colErrors);
          if (colErrors.length > 0) {
            runtimeError = colErrors.join(' ');
            return;
          }
          if (!headerEmitted && columns.length > 0) {
            outputLines.push(`|${columns.map(formatHeaderCell).join('|')}|`);
            headerEmitted = true;
          }
          break;
        }
        case 'set':
          applySet(st.target, st.value);
          break;
        case 'rom-load': {
          const files = options.romFiles ?? {};
          const exact = files[st.file];
          const fallbackKey = Object.keys(files).find(
            (k) => k.toLowerCase().endsWith(st.file.toLowerCase()) || k.toLowerCase().endsWith('.hack')
          );
          const content = exact ?? (fallbackKey ? files[fallbackKey] : undefined);
          if (!content) {
            runtimeError = `ROM32K load '${st.file}': attach '${st.file}' (.hack binary) to run this script.`;
            return;
          }
          const words = parseHackBinaryFile(content);
          sim.loadRom(words);
          break;
        }
        case 'eval':
          if (++executedSteps > MAX_HDL_TST_STEPS) {
            runtimeError = `Script exceeded maximum step limit (${MAX_HDL_TST_STEPS}).`;
            return;
          }
          sim.eval();
          break;
        case 'tick':
          if (++executedSteps > MAX_HDL_TST_STEPS) {
            runtimeError = `Script exceeded maximum step limit (${MAX_HDL_TST_STEPS}).`;
            return;
          }
          sim.tick();
          break;
        case 'tock':
          if (++executedSteps > MAX_HDL_TST_STEPS) {
            runtimeError = `Script exceeded maximum step limit (${MAX_HDL_TST_STEPS}).`;
            return;
          }
          sim.tock();
          break;
        case 'output': {
          if (!headerEmitted && columns.length > 0) {
            outputLines.push(`|${columns.map(formatHeaderCell).join('|')}|`);
            headerEmitted = true;
          }
          const nums: Array<number | undefined> = [];
          const formattedCells = columns.map((c) => {
            const r = readCol(c);
            nums.push(r.numeric);
            return formatCellValue(c, r.display);
          });
          outputLines.push(`|${formattedCells.join('|')}|`);
          rowNumericVals.push(nums);
          break;
        }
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
  const actualDataLines = headerEmitted ? outputLines.slice(1) : outputLines;
  const cmpLines = hasCmp && cmpSource
    ? cmpSource
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0)
    : [];
  const cmpDataLines =
    hasCmp && cmpLines.length > 0 && headerEmitted ? cmpLines.slice(1) : cmpLines;

  const rowCount = hasCmp
    ? Math.max(actualDataLines.length, cmpDataLines.length)
    : actualDataLines.length;

  const rows: HdlTstRowDiff[] = [];
  let passedRows = 0;

  for (let r = 0; r < rowCount; r++) {
    const actLine = actualDataLines[r] ?? '';
    const expLine = hasCmp ? cmpDataLines[r] : undefined;
    const actCells = actLine ? splitPipeRow(actLine) : [];
    const expCells = expLine !== undefined ? splitPipeRow(expLine) : [];
    const colCount = Math.max(columns.length, actCells.length, expCells.length);

    const cells: HdlTstCellDiff[] = [];
    let rowPass = !runtimeError;

    if (hasCmp && (actLine === '' || expLine === undefined)) {
      rowPass = false;
    }

    for (let c = 0; c < colCount; c++) {
      const col = columns[c];
      const header = col?.rawHeader ?? `Col ${c + 1}`;
      const actualRaw = (actCells[c] ?? '').trim();
      const expectedRaw = hasCmp ? (expCells[c] ?? '').trim() : undefined;
      let cellPass = true;
      if (hasCmp) {
        if (expectedRaw === undefined) {
          cellPass = false;
        } else if (expectedRaw === '*' || /^\*+$/.test(expectedRaw)) {
          cellPass = true;
        } else {
          cellPass = actualRaw === expectedRaw;
        }
      }
      if (!cellPass) rowPass = false;
      cells.push({
        columnIndex: c,
        header,
        actualRaw,
        expectedRaw,
        numericActual: rowNumericVals[r]?.[c],
        width: col?.width ?? 16,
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

  return {
    compiled: true,
    ok: !runtimeError,
    passed,
    hasCmp,
    diagnostics: compiled.diagnostics,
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
    gateCost: compiled.gateCost,
    criticalDepth: compiled.criticalDepth,
  };
}
