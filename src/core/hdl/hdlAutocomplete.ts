import { parseHDL } from './hdlParser';
import {
  ChipSpec,
  formatChipSignature,
  formatChipSnippet,
  isStandardChipName,
  STANDARD_CHIPS,
} from './standardChips';
import { PinDef, STANDARD_CHIP_NAMES, StandardChipName } from './types';

export interface HdlCompletionItem {
  label: string;
  apply: string;
  detail: string;
  type: 'class' | 'property' | 'variable' | 'keyword';
  boost?: number;
}

export interface HdlCompletionContext {
  docText: string;
  cursorOffset: number;
  inputs?: PinDef[];
  outputs?: PinDef[];
  allowedParts?: StandardChipName[];
  customChips?: Record<string, string>;
}

function stripCommentsForAnalysis(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (text[i] === '/' && text[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < text.length) {
        out += '  ';
        i += 2;
      }
    } else {
      out += text[i];
      i++;
    }
  }
  return out;
}

export function extractDeclaredWires(
  docText: string,
  chipInputNames: Set<string>,
  chipOutputNames: Set<string>
): string[] {
  const clean = stripCommentsForAnalysis(docText);
  const partsMatch = /\bPARTS\s*:/.exec(clean);
  if (!partsMatch) return [];
  const body = clean.slice(partsMatch.index + partsMatch[0].length);
  const wires = new Set<string>();
  const connRegex = /=\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  let m: RegExpExecArray | null;
  while ((m = connRegex.exec(body)) !== null) {
    const name = m[1];
    if (
      name !== 'true' &&
      name !== 'false' &&
      !chipInputNames.has(name) &&
      !chipOutputNames.has(name)
    ) {
      wires.add(name);
    }
  }
  return Array.from(wires).sort();
}

function buildCustomSpecs(
  customChips?: Record<string, string>
): Record<string, Pick<ChipSpec, 'name' | 'inputs' | 'outputs'>> {
  const out: Record<string, Pick<ChipSpec, 'name' | 'inputs' | 'outputs'>> = {};
  if (!customChips) return out;
  for (const [name, src] of Object.entries(customChips)) {
    const parsed = parseHDL(src);
    if (parsed.chip) {
      out[name] = {
        name: parsed.chip.name,
        inputs: parsed.chip.inputs.map((p) => ({ name: p.name, width: p.width })),
        outputs: parsed.chip.outputs.map((p) => ({ name: p.name, width: p.width })),
      };
    }
  }
  return out;
}

export function getHdlCompletions(ctx: HdlCompletionContext): {
  from: number;
  items: HdlCompletionItem[];
} {
  const { docText, cursorOffset } = ctx;
  const cleanFull = stripCommentsForAnalysis(docText);
  const before = cleanFull.slice(0, cursorOffset);

  const partsMatch = /\bPARTS\s*:/.exec(before);
  if (!partsMatch) {
    return { from: cursorOffset, items: [] };
  }

  // Derive chip IN/OUT pins from current document if not explicitly supplied
  let chipInputs = ctx.inputs;
  let chipOutputs = ctx.outputs;
  if (!chipInputs || !chipOutputs) {
    const parsed = parseHDL(docText);
    if (parsed.chip) {
      chipInputs = chipInputs ?? parsed.chip.inputs.map((p) => ({ name: p.name, width: p.width }));
      chipOutputs = chipOutputs ?? parsed.chip.outputs.map((p) => ({ name: p.name, width: p.width }));
    } else {
      chipInputs = chipInputs ?? [];
      chipOutputs = chipOutputs ?? [];
    }
  }

  const customSpecs = buildCustomSpecs(ctx.customChips);

  const wordMatch = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before);
  const from = wordMatch ? cursorOffset - wordMatch[0].length : cursorOffset;
  const prefix = wordMatch ? wordMatch[0].toLowerCase() : '';

  const afterParts = before.slice(partsMatch.index + partsMatch[0].length);

  let lastOpen = -1;
  let depth = 0;
  for (let i = 0; i < afterParts.length; i++) {
    const ch = afterParts[i];
    if (ch === '(') {
      if (depth === 0) lastOpen = i;
      depth++;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) lastOpen = -1;
    }
  }

  // Case 1: Outside parens inside PARTS: -> suggest allowed chips
  if (depth === 0 || lastOpen === -1) {
    const stdNames: StandardChipName[] = ctx.allowedParts
      ? Array.from(new Set(ctx.allowedParts)).filter((n): n is StandardChipName =>
          isStandardChipName(n)
        )
      : [...STANDARD_CHIP_NAMES];

    const items: HdlCompletionItem[] = stdNames
      .filter((name) => name.toLowerCase().startsWith(prefix))
      .map((name) => ({
        label: name,
        apply: formatChipSnippet(STANDARD_CHIPS[name]),
        detail: formatChipSignature(STANDARD_CHIPS[name]),
        type: 'class',
      }));

    if (!ctx.allowedParts) {
      for (const spec of Object.values(customSpecs)) {
        if (spec.name.toLowerCase().startsWith(prefix)) {
          items.push({
            label: spec.name,
            apply: formatChipSnippet(spec),
            detail: `${formatChipSignature(spec)} (custom)`,
            type: 'class',
          });
        }
      }
    }

    return { from, items };
  }

  // Case 2: Inside PartName( ... )
  const beforeParen = afterParts.slice(0, lastOpen).trimEnd();
  const partNameMatch = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(beforeParen);
  const partName = partNameMatch ? partNameMatch[1] : '';
  const insideParen = afterParts.slice(lastOpen + 1);

  const partSpec: Pick<ChipSpec, 'name' | 'inputs' | 'outputs'> | undefined =
    isStandardChipName(partName) ? STANDARD_CHIPS[partName] : customSpecs[partName];

  const lastComma = insideParen.lastIndexOf(',');
  const currentBinding = lastComma >= 0 ? insideParen.slice(lastComma + 1) : insideParen;
  const eqIdx = currentBinding.indexOf('=');

  if (eqIdx === -1) {
    if (!partSpec) {
      return { from, items: [] };
    }
    const items: HdlCompletionItem[] = [];
    for (const p of partSpec.inputs) {
      if (p.name.toLowerCase().startsWith(prefix)) {
        items.push({
          label: p.name,
          apply: `${p.name}=`,
          detail: `IN ${p.name}${p.width > 1 ? `[${p.width}]` : ''}`,
          type: 'property',
          boost: 2,
        });
      }
    }
    for (const p of partSpec.outputs) {
      if (p.name.toLowerCase().startsWith(prefix)) {
        items.push({
          label: p.name,
          apply: `${p.name}=`,
          detail: `OUT ${p.name}${p.width > 1 ? `[${p.width}]` : ''} (fan-out allowed)`,
          type: 'property',
          boost: 1,
        });
      }
    }
    return { from, items };
  }

  const lhsPart = currentBinding.slice(0, eqIdx).trim();
  const lhsPinMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(lhsPart);
  const lhsPinName = lhsPinMatch ? lhsPinMatch[1] : '';
  let isLhsOutput = false;
  if (partSpec && lhsPinName) {
    isLhsOutput = partSpec.outputs.some((o) => o.name === lhsPinName);
  }

  const chipInNames = new Set(chipInputs.map((p) => p.name));
  const chipOutNames = new Set(chipOutputs.map((p) => p.name));
  const wires = extractDeclaredWires(docText, chipInNames, chipOutNames);

  const items: HdlCompletionItem[] = [];

  if (!isLhsOutput) {
    for (const kw of ['true', 'false']) {
      if (kw.startsWith(prefix)) {
        items.push({
          label: kw,
          apply: kw,
          detail: kw === 'true' ? 'Constant all 1s' : 'Constant all 0s',
          type: 'keyword',
          boost: 3,
        });
      }
    }
    for (const p of chipInputs) {
      if (p.name.toLowerCase().startsWith(prefix)) {
        items.push({
          label: p.name,
          apply: p.name,
          detail: `Chip IN ${p.name}${p.width > 1 ? `[${p.width}]` : ''}`,
          type: 'variable',
          boost: 2,
        });
      }
    }
  } else {
    for (const p of chipOutputs) {
      if (p.name.toLowerCase().startsWith(prefix)) {
        items.push({
          label: p.name,
          apply: p.name,
          detail: `Chip OUT ${p.name}${p.width > 1 ? `[${p.width}]` : ''}`,
          type: 'variable',
          boost: 3,
        });
      }
    }
  }

  for (const w of wires) {
    if (w.toLowerCase().startsWith(prefix)) {
      items.push({
        label: w,
        apply: w,
        detail: 'Internal wire',
        type: 'variable',
        boost: 1,
      });
    }
  }

  return { from, items };
}
