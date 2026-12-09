import { FIRST_VARIABLE_ADDRESS, PREDEFINED_SYMBOLS } from './assembler';

export interface AsmCompletionItem {
  label: string;
  apply: string;
  detail: string;
  type: 'keyword' | 'variable' | 'constant' | 'function' | 'property';
  boost?: number;
}

export interface AsmCompletionContext {
  docText: string;
  cursorOffset: number;
  explicit?: boolean;
}

export interface AsmCompletionResult {
  from: number;
  items: AsmCompletionItem[];
}

const PREDEFINED_SYMBOL_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: 'R0', detail: 'RAM 0', boost: 1.5 },
  { label: 'R1', detail: 'RAM 1', boost: 1.5 },
  { label: 'R2', detail: 'RAM 2', boost: 1.5 },
  { label: 'R3', detail: 'RAM 3', boost: 1.5 },
  { label: 'R4', detail: 'RAM 4', boost: 1.4 },
  { label: 'R5', detail: 'RAM 5', boost: 1.4 },
  { label: 'R6', detail: 'RAM 6', boost: 1.4 },
  { label: 'R7', detail: 'RAM 7', boost: 1.4 },
  { label: 'R8', detail: 'RAM 8', boost: 1.3 },
  { label: 'R9', detail: 'RAM 9', boost: 1.3 },
  { label: 'R10', detail: 'RAM 10', boost: 1.3 },
  { label: 'R11', detail: 'RAM 11', boost: 1.3 },
  { label: 'R12', detail: 'RAM 12', boost: 1.3 },
  { label: 'R13', detail: 'RAM 13', boost: 1.3 },
  { label: 'R14', detail: 'RAM 14', boost: 1.3 },
  { label: 'R15', detail: 'RAM 15', boost: 1.3 },
  { label: 'SP', detail: 'RAM 0', boost: 1.2 },
  { label: 'LCL', detail: 'RAM 1', boost: 1.2 },
  { label: 'ARG', detail: 'RAM 2', boost: 1.2 },
  { label: 'THIS', detail: 'RAM 3', boost: 1.2 },
  { label: 'THAT', detail: 'RAM 4', boost: 1.2 },
  { label: 'SCREEN', detail: '16384', boost: 1.5 },
  { label: 'KBD', detail: '24576', boost: 1.5 },
];

const JUMP_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: 'JGT', detail: 'out > 0', boost: 1 },
  { label: 'JEQ', detail: 'out == 0', boost: 1 },
  { label: 'JGE', detail: 'out >= 0', boost: 1 },
  { label: 'JLT', detail: 'out < 0', boost: 1 },
  { label: 'JNE', detail: 'out != 0', boost: 1 },
  { label: 'JLE', detail: 'out <= 0', boost: 1 },
  { label: 'JMP', detail: 'unconditional', boost: 2 },
];

const COMP_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: '0', detail: 'constant 0', boost: 2 },
  { label: '1', detail: 'constant 1', boost: 2 },
  { label: '-1', detail: 'constant -1', boost: 2 },
  { label: 'D', detail: 'register D', boost: 2 },
  { label: 'A', detail: 'register A', boost: 2 },
  { label: 'M', detail: 'RAM[A]', boost: 2 },
  { label: '!D', detail: 'bitwise NOT D', boost: 1 },
  { label: '!A', detail: 'bitwise NOT A', boost: 1 },
  { label: '!M', detail: 'bitwise NOT RAM[A]', boost: 1 },
  { label: '-D', detail: 'negate D', boost: 1 },
  { label: '-A', detail: 'negate A', boost: 1 },
  { label: '-M', detail: 'negate RAM[A]', boost: 1 },
  { label: 'D+1', detail: 'increment D', boost: 1.5 },
  { label: 'A+1', detail: 'increment A', boost: 1.5 },
  { label: 'M+1', detail: 'increment RAM[A]', boost: 1.5 },
  { label: 'D-1', detail: 'decrement D', boost: 1.5 },
  { label: 'A-1', detail: 'decrement A', boost: 1.5 },
  { label: 'M-1', detail: 'decrement RAM[A]', boost: 1.5 },
  { label: 'D+A', detail: 'D + A', boost: 1.5 },
  { label: 'D+M', detail: 'D + RAM[A]', boost: 1.5 },
  { label: 'D-A', detail: 'D - A', boost: 1.5 },
  { label: 'D-M', detail: 'D - RAM[A]', boost: 1.5 },
  { label: 'A-D', detail: 'A - D', boost: 1.2 },
  { label: 'M-D', detail: 'RAM[A] - D', boost: 1.2 },
  { label: 'D&A', detail: 'D AND A', boost: 1.2 },
  { label: 'D&M', detail: 'D AND RAM[A]', boost: 1.2 },
  { label: 'D|A', detail: 'D OR A', boost: 1.2 },
  { label: 'D|M', detail: 'D OR RAM[A]', boost: 1.2 },
];

const DEST_PREFIX_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: 'D=', detail: 'store in D', boost: 3 },
  { label: 'M=', detail: 'store in RAM[A]', boost: 3 },
  { label: 'A=', detail: 'store in A', boost: 3 },
  { label: 'MD=', detail: 'store in RAM[A] and D', boost: 2 },
  { label: 'AM=', detail: 'store in A and RAM[A]', boost: 2 },
  { label: 'AD=', detail: 'store in A and D', boost: 2 },
  { label: 'AMD=', detail: 'store in A, RAM[A], and D', boost: 2 },
];

const JUMP_IDIOM_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: '0;JMP', detail: 'unconditional jump to A', boost: 2 },
  { label: 'D;JEQ', detail: 'jump if D == 0', boost: 1.5 },
  { label: 'D;JNE', detail: 'jump if D != 0', boost: 1.5 },
  { label: 'D;JGT', detail: 'jump if D > 0', boost: 1.5 },
  { label: 'D;JGE', detail: 'jump if D >= 0', boost: 1.5 },
  { label: 'D;JLT', detail: 'jump if D < 0', boost: 1.5 },
  { label: 'D;JLE', detail: 'jump if D <= 0', boost: 1.5 },
];

const LABEL_DECL_REGEX = /^\(([A-Za-z_.$:][A-Za-z0-9_.$:]*)\)$/;
const AT_SYMBOL_REGEX = /^@([A-Za-z_.$:][A-Za-z0-9_.$:]*)$/;

function stripLineComment(line: string): string {
  const idx = line.indexOf('//');
  return (idx === -1 ? line : line.slice(0, idx)).trim();
}

export function extractAsmFileSymbols(
  docText: string,
  skipLineIndex = -1
): {
  labels: string[];
  variables: Array<{ name: string; address: number }>;
} {
  const lines = docText.split(/\r?\n/);
  const labels: string[] = [];
  const labelSet = new Set<string>();

  // Pass 1: collect all declared (LABEL) symbols across the entire file
  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripLineComment(lines[i]);
    const m = LABEL_DECL_REGEX.exec(cleaned);
    if (m && !labelSet.has(m[1])) {
      labelSet.add(m[1]);
      labels.push(m[1]);
    }
  }

  // Pass 2: collect @var references in order of first appearance (RAM 16+)
  const variables: Array<{ name: string; address: number }> = [];
  const varSet = new Set<string>();
  let nextAddr = FIRST_VARIABLE_ADDRESS;

  for (let i = 0; i < lines.length; i++) {
    if (i === skipLineIndex) continue;
    const cleaned = stripLineComment(lines[i]);
    const m = AT_SYMBOL_REGEX.exec(cleaned);
    if (!m) continue;
    const sym = m[1];
    if (
      Object.prototype.hasOwnProperty.call(PREDEFINED_SYMBOLS, sym) ||
      labelSet.has(sym) ||
      varSet.has(sym)
    ) {
      continue;
    }
    varSet.add(sym);
    variables.push({ name: sym, address: nextAddr++ });
  }

  return { labels, variables };
}

export function getAsmCompletions(ctx: AsmCompletionContext): AsmCompletionResult {
  const { docText, explicit = false } = ctx;
  const cursorOffset = Math.max(0, Math.min(docText.length, ctx.cursorOffset));

  const lineStart = docText.lastIndexOf('\n', cursorOffset - 1) + 1;
  const beforeOnLine = docText.slice(lineStart, cursorOffset);

  // 1. Never autocomplete inside // comments
  if (beforeOnLine.includes('//')) {
    return { from: cursorOffset, items: [] };
  }

  const trimmed = beforeOnLine.trimStart();

  // 1b. Never autocomplete inside (LABEL) declarations
  if (trimmed.startsWith('(')) {
    return { from: cursorOffset, items: [] };
  }

  // Blank line: stay silent unless explicitly invoked (Ctrl+Space)
  if (trimmed.length === 0) {
    if (!explicit) return { from: cursorOffset, items: [] };
    return {
      from: cursorOffset,
      items: [
        ...DEST_PREFIX_ITEMS.map((d) => ({
          label: d.label,
          apply: d.label,
          detail: d.detail,
          type: 'property' as const,
          boost: d.boost,
        })),
        ...JUMP_IDIOM_ITEMS.map((j) => ({
          label: j.label,
          apply: j.label,
          detail: j.detail,
          type: 'keyword' as const,
          boost: j.boost,
        })),
      ],
    };
  }

  // 2. After '@' (A-instructions)
  if (trimmed.startsWith('@')) {
    const atIdx = beforeOnLine.indexOf('@');
    const afterAt = beforeOnLine.slice(atIdx + 1);

    // Do not suggest after whitespace or when typing pure numeric constants (@10, @16384)
    if (/\s/.test(afterAt) || /^\d+$/.test(afterAt)) {
      return { from: cursorOffset, items: [] };
    }

    const from = lineStart + atIdx + 1;
    const prefixLower = afterAt.toLowerCase();

    // Compute 0-based line index of cursor so half-typed @var on the current line isn't treated as allocated
    let cursorLineIndex = 0;
    for (let i = 0; i < lineStart; i++) {
      if (docText.charCodeAt(i) === 10) cursorLineIndex++;
    }

    const { labels, variables } = extractAsmFileSymbols(docText, cursorLineIndex);
    const items: AsmCompletionItem[] = [];

    for (const lbl of labels) {
      if (lbl.toLowerCase().startsWith(prefixLower)) {
        items.push({
          label: lbl,
          apply: lbl,
          detail: 'label',
          type: 'function',
          boost: 3,
        });
      }
    }

    for (const v of variables) {
      if (v.name.toLowerCase().startsWith(prefixLower)) {
        items.push({
          label: v.name,
          apply: v.name,
          detail: `var · RAM ${v.address}`,
          type: 'variable',
          boost: 2.5,
        });
      }
    }

    for (const sym of PREDEFINED_SYMBOL_ITEMS) {
      if (sym.label.toLowerCase().startsWith(prefixLower)) {
        items.push({
          label: sym.label,
          apply: sym.label,
          detail: sym.detail,
          type: 'constant',
          boost: sym.boost,
        });
      }
    }

    if (!explicit && items.length === 1 && items[0].label === afterAt) {
      return { from: cursorOffset, items: [] };
    }

    return { from, items };
  }

  // 3. After ';' (Jump mnemonics)
  const semiIdx = beforeOnLine.lastIndexOf(';');
  if (semiIdx !== -1) {
    const afterSemi = beforeOnLine.slice(semiIdx + 1);
    const rawPrefix = afterSemi.trimStart();
    if (/\s/.test(rawPrefix)) {
      return { from: cursorOffset, items: [] };
    }
    const from = cursorOffset - rawPrefix.length;
    const prefixUpper = rawPrefix.toUpperCase();
    const matches = JUMP_ITEMS.filter((j) => j.label.startsWith(prefixUpper));
    if (!explicit && matches.length === 1 && matches[0].label === prefixUpper) {
      return { from: cursorOffset, items: [] };
    }
    return {
      from,
      items: matches.map((j) => ({
        label: j.label,
        apply: j.label,
        detail: j.detail,
        type: 'keyword',
        boost: j.boost,
      })),
    };
  }

  // 4. After '=' (C-instruction comp expressions)
  const eqIdx = beforeOnLine.lastIndexOf('=');
  if (eqIdx !== -1) {
    const afterEq = beforeOnLine.slice(eqIdx + 1);
    const rawPrefix = afterEq.trimStart();
    if (/\s/.test(rawPrefix)) {
      return { from: cursorOffset, items: [] };
    }
    const from = cursorOffset - rawPrefix.length;
    const prefixUpper = rawPrefix.toUpperCase();
    const matches = COMP_ITEMS.filter((c) => c.label.startsWith(prefixUpper));
    if (!explicit && matches.length === 1 && matches[0].label === prefixUpper) {
      return { from: cursorOffset, items: [] };
    }
    return {
      from,
      items: matches.map((c) => ({
        label: c.label,
        apply: c.label,
        detail: c.detail,
        type: 'property',
        boost: c.boost,
      })),
    };
  }

  // 5. Start of C-instruction (alphabetic prefix before '=' or ';')
  if (/^[A-Za-z]+$/.test(trimmed)) {
    const from = cursorOffset - trimmed.length;
    const prefixUpper = trimmed.toUpperCase();
    const items: AsmCompletionItem[] = [];

    for (const d of DEST_PREFIX_ITEMS) {
      if (d.label.startsWith(prefixUpper)) {
        items.push({
          label: d.label,
          apply: d.label,
          detail: d.detail,
          type: 'property',
          boost: d.boost,
        });
      }
    }

    for (const j of JUMP_IDIOM_ITEMS) {
      if (j.label.startsWith(prefixUpper)) {
        items.push({
          label: j.label,
          apply: j.label,
          detail: j.detail,
          type: 'keyword',
          boost: j.boost,
        });
      }
    }

    return { from, items };
  }

  // Allow explicit Ctrl+Space on numeric '0' for '0;JMP'
  if (explicit && trimmed === '0') {
    return {
      from: cursorOffset - 1,
      items: [
        {
          label: '0;JMP',
          apply: '0;JMP',
          detail: 'unconditional jump to A',
          type: 'keyword',
          boost: 2,
        },
      ],
    };
  }

  return { from: cursorOffset, items: [] };
}
