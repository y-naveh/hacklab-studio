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

const JUMP_ITEMS: ReadonlyArray<{ label: string; detail: string; boost: number }> = [
  { label: 'JGT', detail: 'out > 0', boost: 1 },
  { label: 'JEQ', detail: 'out == 0', boost: 1 },
  { label: 'JGE', detail: 'out >= 0', boost: 1 },
  { label: 'JLT', detail: 'out < 0', boost: 1 },
  { label: 'JNE', detail: 'out != 0', boost: 1 },
  { label: 'JLE', detail: 'out <= 0', boost: 1 },
  { label: 'JMP', detail: 'unconditional', boost: 2 },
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

/**
 * Streamlined context-aware ASM completion engine.
 * Only triggers where autocomplete saves real lookup/retyping effort:
 *  1. After '@' -> user-declared (LABEL)s and file variables (RAM 16+)
 *  2. After ';' -> the 7 jump mnemonics (JGT..JMP)
 * Stays completely silent inside comments, label declarations, numeric constants,
 * C-instruction starts, and after '='.
 */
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

  // 1b. Never autocomplete on blank lines or inside (LABEL) declarations
  if (trimmed.length === 0 || trimmed.startsWith('(')) {
    return { from: cursorOffset, items: [] };
  }

  // 2. After '@' -> user-declared labels & user-defined variables only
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
          boost: 2,
        });
      }
    }

    if (!explicit && items.length === 1 && items[0].label === afterAt) {
      return { from: cursorOffset, items: [] };
    }

    return { from, items };
  }

  // 3. After ';' -> the 7 jump mnemonics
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

  return { from: cursorOffset, items: [] };
}
