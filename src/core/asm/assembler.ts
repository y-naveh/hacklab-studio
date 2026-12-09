export const MAX_ROM_SIZE = 32768;
export const MAX_A_VALUE = 32767;
export const MAX_RAM_ADDRESS = 24576;
export const FIRST_VARIABLE_ADDRESS = 16;
export const MAX_VARIABLE_ADDRESS = 16383;

export const PREDEFINED_SYMBOLS: Readonly<Record<string, number>> = Object.freeze({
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

// Exact 28 standard 7-bit ALU comp encodings: (a << 6) | c1..c6
export const COMP_TABLE: Readonly<Record<string, number>> = Object.freeze({
  // a = 0 (18 computations)
  '0': 0b0101010,
  '1': 0b0111111,
  '-1': 0b0111010,
  D: 0b0001100,
  A: 0b0110000,
  '!D': 0b0001101,
  '!A': 0b0110001,
  '-D': 0b0001111,
  '-A': 0b0110011,
  'D+1': 0b0011111,
  'A+1': 0b0110111,
  'D-1': 0b0001110,
  'A-1': 0b0110010,
  'D+A': 0b0000010,
  'D-A': 0b0010011,
  'A-D': 0b0000111,
  'D&A': 0b0000000,
  'D|A': 0b0010101,
  // a = 1 (10 computations)
  M: 0b1110000,
  '!M': 0b1110001,
  '-M': 0b1110011,
  'M+1': 0b1110111,
  'M-1': 0b1110010,
  'D+M': 0b1000010,
  'D-M': 0b1010011,
  'M-D': 0b1000111,
  'D&M': 0b1000000,
  'D|M': 0b1010101,
});

// Exact 7 standard dest encodings
export const DEST_TABLE: Readonly<Record<string, number>> = Object.freeze({
  M: 0b001,
  D: 0b010,
  MD: 0b011,
  A: 0b100,
  AM: 0b101,
  AD: 0b110,
  AMD: 0b111,
});

// Exact 7 standard jump encodings
export const JUMP_TABLE: Readonly<Record<string, number>> = Object.freeze({
  JGT: 0b001,
  JEQ: 0b010,
  JGE: 0b011,
  JLT: 0b100,
  JNE: 0b101,
  JLE: 0b110,
  JMP: 0b111,
});

const COMMUTATIVE_HINTS: Readonly<Record<string, string>> = Object.freeze({
  'A+D': 'D+A',
  'M+D': 'D+M',
  '1+D': 'D+1',
  '1+A': 'A+1',
  '1+M': 'M+1',
  'A&D': 'D&A',
  'M&D': 'D&M',
  'A|D': 'D|A',
  'M|D': 'D|M',
});

const SYMBOL_REGEX = /^[A-Za-z_.$:][A-Za-z0-9_.$:]*$/;

export interface AssemblyError {
  line: number; // 1-based source line number
  message: string;
  source: string;
}

export interface AssembledInstruction {
  romAddress: number;
  sourceLine: number; // 1-based
  rawText: string;
  word: number; // 16-bit unsigned
  kind: 'A' | 'C';
  aValue?: number;
  aSymbol?: string;
  aIsLabel?: boolean;
  dest?: string | null;
  comp?: string;
  jump?: string | null;
}

export interface AllocatedVariable {
  name: string;
  address: number;
  firstLine: number;
}

export interface AssembleResult {
  ok: boolean;
  rom: Uint16Array;
  instructions: AssembledInstruction[];
  romToLine: number[];
  lineToRom: Record<number, number>;
  labels: Record<string, number>;
  labelLines: Record<string, number>;
  variables: AllocatedVariable[];
  symbols: Record<string, number>;
  errors: AssemblyError[];
}

interface PendingInstruction {
  lineNum: number;
  cleaned: string;
  rawLine: string;
  romAddress: number;
}

function stripComment(line: string): string {
  const commentIdx = line.indexOf('//');
  const withoutComment = commentIdx === -1 ? line : line.slice(0, commentIdx);
  return withoutComment.trim();
}

export function assemble(source: string): AssembleResult {
  const lines = source.split(/\r?\n/);
  const errors: AssemblyError[] = [];
  const labels: Record<string, number> = {};
  const labelLines: Record<string, number> = {};
  const pending: PendingInstruction[] = [];

  // Pass 1: Collect ROM labels and map instructions to ROM addresses
  let romAddress = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const cleaned = stripComment(rawLine);
    if (cleaned.length === 0) continue;

    if (cleaned.startsWith('(')) {
      if (!cleaned.endsWith(')')) {
        errors.push({
          line: lineNum,
          message: "Malformed label declaration: missing closing ')'.",
          source: rawLine.trim(),
        });
        continue;
      }

      const inner = cleaned.slice(1, -1).trim();
      if (inner.length === 0) {
        errors.push({
          line: lineNum,
          message: "Empty label declaration '()'.",
          source: rawLine.trim(),
        });
        continue;
      }

      if (!SYMBOL_REGEX.test(inner)) {
        errors.push({
          line: lineNum,
          message: `Invalid label name '${inner}'. Symbols must start with a letter or _.$: and contain no spaces.`,
          source: rawLine.trim(),
        });
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(PREDEFINED_SYMBOLS, inner)) {
        errors.push({
          line: lineNum,
          message: `Cannot redefine predefined symbol '${inner}' as a ROM label.`,
          source: rawLine.trim(),
        });
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(labels, inner)) {
        errors.push({
          line: lineNum,
          message: `Duplicate label '${inner}' (already defined on line ${labelLines[inner]}).`,
          source: rawLine.trim(),
        });
        continue;
      }

      labels[inner] = romAddress;
      labelLines[inner] = lineNum;
      continue;
    }

    if (romAddress >= MAX_ROM_SIZE) {
      errors.push({
        line: lineNum,
        message: `Program exceeds maximum ROM capacity of ${MAX_ROM_SIZE} instructions.`,
        source: rawLine.trim(),
      });
      continue;
    }

    pending.push({
      lineNum,
      cleaned,
      rawLine: rawLine.trim(),
      romAddress,
    });
    romAddress++;
  }

  // Pass 2: Resolve symbols, allocate RAM variables starting at 16, encode instructions
  const symbolTable: Record<string, number> = {
    ...PREDEFINED_SYMBOLS,
    ...labels,
  };
  let nextVarAddress = FIRST_VARIABLE_ADDRESS;
  const variables: AllocatedVariable[] = [];
  const instructions: AssembledInstruction[] = [];
  const romWords: number[] = [];
  const romToLine: number[] = [];
  const lineToRom: Record<number, number> = {};

  for (const item of pending) {
    const { lineNum, cleaned, rawLine, romAddress: addr } = item;

    if (cleaned.startsWith('@')) {
      const operand = cleaned.slice(1);
      if (operand.length === 0) {
        errors.push({
          line: lineNum,
          message: "Missing address or symbol after '@'.",
          source: rawLine,
        });
        continue;
      }

      if (/\s/.test(operand)) {
        errors.push({
          line: lineNum,
          message: `Invalid whitespace inside A-instruction '${cleaned}'.`,
          source: rawLine,
        });
        continue;
      }

      if (/^[+-]?\d+$/.test(operand)) {
        const value = Number(operand);
        if (!Number.isSafeInteger(value) || value < 0 || value > MAX_A_VALUE) {
          errors.push({
            line: lineNum,
            message: `Constant '${operand}' out of range for A-instruction (must be 0..${MAX_A_VALUE}).`,
            source: rawLine,
          });
          continue;
        }
        const word = value & 0x7fff;
        romWords.push(word);
        romToLine.push(lineNum);
        lineToRom[lineNum] = addr;
        instructions.push({
          romAddress: addr,
          sourceLine: lineNum,
          rawText: cleaned,
          word,
          kind: 'A',
          aValue: value,
        });
        continue;
      }

      if (/^\d/.test(operand)) {
        errors.push({
          line: lineNum,
          message: `Invalid symbol or constant '${operand}': symbols cannot start with a digit.`,
          source: rawLine,
        });
        continue;
      }

      if (!SYMBOL_REGEX.test(operand)) {
        errors.push({
          line: lineNum,
          message: `Invalid symbol '${operand}' in A-instruction.`,
          source: rawLine,
        });
        continue;
      }

      let value: number;
      const isLabel = Object.prototype.hasOwnProperty.call(labels, operand);
      if (Object.prototype.hasOwnProperty.call(symbolTable, operand)) {
        value = symbolTable[operand];
      } else {
        if (nextVarAddress > MAX_VARIABLE_ADDRESS) {
          errors.push({
            line: lineNum,
            message: `Variable RAM exhausted (exceeded address ${MAX_VARIABLE_ADDRESS}) while allocating '${operand}'.`,
            source: rawLine,
          });
          continue;
        }
        value = nextVarAddress++;
        symbolTable[operand] = value;
        variables.push({
          name: operand,
          address: value,
          firstLine: lineNum,
        });
      }

      const word = value & 0x7fff;
      romWords.push(word);
      romToLine.push(lineNum);
      lineToRom[lineNum] = addr;
      instructions.push({
        romAddress: addr,
        sourceLine: lineNum,
        rawText: cleaned,
        word,
        kind: 'A',
        aValue: value,
        aSymbol: operand,
        aIsLabel: isLabel,
      });
      continue;
    }

    // C-instruction: [dest=]comp[;jump]
    const eqIdx = cleaned.indexOf('=');
    const lastEqIdx = cleaned.lastIndexOf('=');
    if (eqIdx !== lastEqIdx) {
      errors.push({
        line: lineNum,
        message: "Invalid C-instruction: multiple '=' delimiters.",
        source: rawLine,
      });
      continue;
    }

    const semiIdx = cleaned.indexOf(';');
    const lastSemiIdx = cleaned.lastIndexOf(';');
    if (semiIdx !== lastSemiIdx) {
      errors.push({
        line: lineNum,
        message: "Invalid C-instruction: multiple ';' delimiters.",
        source: rawLine,
      });
      continue;
    }

    if (eqIdx !== -1 && semiIdx !== -1 && eqIdx > semiIdx) {
      errors.push({
        line: lineNum,
        message: "Invalid C-instruction: '=' cannot appear after ';'.",
        source: rawLine,
      });
      continue;
    }

    let destStr: string | null = null;
    let jumpStr: string | null = null;
    let hasError = false;

    if (eqIdx !== -1) {
      const candidateDest = cleaned.slice(0, eqIdx).trim();
      if (candidateDest.length === 0) {
        errors.push({
          line: lineNum,
          message: "Missing destination mnemonic before '='.",
          source: rawLine,
        });
        hasError = true;
      } else if (!Object.prototype.hasOwnProperty.call(DEST_TABLE, candidateDest)) {
        errors.push({
          line: lineNum,
          message: `Illegal dest mnemonic '${candidateDest}'. Allowed: M, D, MD, A, AM, AD, AMD.`,
          source: rawLine,
        });
        hasError = true;
      } else {
        destStr = candidateDest;
      }
    }

    if (semiIdx !== -1) {
      const candidateJump = cleaned.slice(semiIdx + 1).trim();
      if (candidateJump.length === 0) {
        errors.push({
          line: lineNum,
          message: "Missing jump mnemonic after ';'.",
          source: rawLine,
        });
        hasError = true;
      } else if (!Object.prototype.hasOwnProperty.call(JUMP_TABLE, candidateJump)) {
        errors.push({
          line: lineNum,
          message: `Illegal jump mnemonic '${candidateJump}'. Allowed: JGT, JEQ, JGE, JLT, JNE, JLE, JMP.`,
          source: rawLine,
        });
        hasError = true;
      } else {
        jumpStr = candidateJump;
      }
    }

    const compStart = eqIdx === -1 ? 0 : eqIdx + 1;
    const compEnd = semiIdx === -1 ? cleaned.length : semiIdx;
    const rawComp = cleaned.slice(compStart, compEnd).trim();
    const compStr = rawComp.replace(/\s*([+\-&|!])\s*/g, '$1');

    if (compStr.length === 0) {
      errors.push({
        line: lineNum,
        message: 'Missing comp expression in C-instruction.',
        source: rawLine,
      });
      hasError = true;
    } else if (!Object.prototype.hasOwnProperty.call(COMP_TABLE, compStr)) {
      const hint = COMMUTATIVE_HINTS[compStr];
      errors.push({
        line: lineNum,
        message: hint
          ? `Illegal comp mnemonic '${compStr}'. ALU requires '${hint}'.`
          : `Illegal comp mnemonic '${compStr}'.`,
        source: rawLine,
      });
      hasError = true;
    }

    if (hasError) continue;

    const compBits = COMP_TABLE[compStr];
    const destBits = destStr ? DEST_TABLE[destStr] : 0;
    const jumpBits = jumpStr ? JUMP_TABLE[jumpStr] : 0;
    const word = 0xe000 | (compBits << 6) | (destBits << 3) | jumpBits;

    romWords.push(word);
    romToLine.push(lineNum);
    lineToRom[lineNum] = addr;
    instructions.push({
      romAddress: addr,
      sourceLine: lineNum,
      rawText: cleaned,
      word,
      kind: 'C',
      dest: destStr,
      comp: compStr,
      jump: jumpStr,
    });
  }

  errors.sort((a, b) => a.line - b.line);
  const ok = errors.length === 0;
  return {
    ok,
    rom: ok ? Uint16Array.from(romWords) : new Uint16Array(0),
    instructions: ok ? instructions : [],
    romToLine: ok ? romToLine : [],
    lineToRom: ok ? lineToRom : {},
    labels,
    labelLines,
    variables,
    symbols: symbolTable,
    errors,
  };
}
