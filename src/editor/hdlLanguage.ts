import { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { Diagnostic as CmDiagnostic, linter } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import { getHdlCompletions } from '../core/hdl/hdlAutocomplete';
import { compileHDL, CompileOptions } from '../core/hdl/simulator';
import { isStandardChipName } from '../core/hdl/standardChips';
import { PinDef, StandardChipName } from '../core/hdl/types';

interface HdlStreamState {
  inBlockComment: boolean;
}

const KEYWORDS = new Set(['CHIP', 'IN', 'OUT', 'PARTS', 'BUILTIN', 'CLOCKED']);
const CONSTANTS = new Set(['true', 'false']);

export const hdlStreamLanguage = StreamLanguage.define<HdlStreamState>({
  startState: () => ({ inBlockComment: false }),
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.match('*/')) {
        state.inBlockComment = false;
        return 'comment';
      }
      stream.next();
      return 'comment';
    }

    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.match('/*')) {
      state.inBlockComment = true;
      return 'comment';
    }

    if (stream.match('..')) return 'operator';
    if (stream.match(/^[0-9]+/)) return 'number';

    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const word = stream.current();
      if (KEYWORDS.has(word)) return 'keyword';
      if (CONSTANTS.has(word)) return 'atom';
      if (isStandardChipName(word)) return 'typeName';
      return 'variableName';
    }

    if (stream.match(/^[=:,;(){}[\]]/)) return 'punctuation';
    stream.next();
    return null;
  },
});

export const hdlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#34d399', fontWeight: '700' },
  { tag: tags.typeName, color: '#38bdf8', fontWeight: '600' },
  { tag: tags.atom, color: '#fbbf24', fontWeight: '600' },
  { tag: tags.number, color: '#fb7185' },
  { tag: tags.variableName, color: '#e2e8f0' },
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.operator, color: '#a78bfa' },
  { tag: tags.punctuation, color: '#94a3b8' },
]);

export const hdlSyntaxExtension = [hdlStreamLanguage, syntaxHighlighting(hdlHighlightStyle)];

export interface HdlEditorConfig {
  expectedName?: string;
  expectedInputs?: PinDef[];
  expectedOutputs?: PinDef[];
  allowedParts?: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  customChips?: Record<string, string>;
}

export function createHdlAutocompleteSource(cfg: HdlEditorConfig) {
  return (context: CompletionContext): CompletionResult | null => {
    const docText = context.state.doc.toString();
    const res = getHdlCompletions({
      docText,
      cursorOffset: context.pos,
      inputs: cfg.expectedInputs,
      outputs: cfg.expectedOutputs,
      allowedParts: cfg.allowedParts,
      customChips: cfg.customChips,
    });
    if (res.items.length === 0) return null;
    if (!context.explicit && res.from === context.pos) {
      const prevChar = context.pos > 0 ? docText[context.pos - 1] : '';
      if (prevChar !== '=' && prevChar !== '(') {
        return null;
      }
    }
    return {
      from: res.from,
      options: res.items.map((item) => ({
        label: item.label,
        apply: item.apply,
        detail: item.detail,
        type: item.type,
        boost: item.boost,
      })),
    };
  };
}

export function createHdlLinter(cfg: HdlEditorConfig) {
  const opts: CompileOptions = {
    expectedName: cfg.expectedName,
    expectedInputs: cfg.expectedInputs,
    expectedOutputs: cfg.expectedOutputs,
    allowedParts: cfg.allowedParts,
    maxPartInstances: cfg.maxPartInstances,
    customChips: cfg.customChips,
  };
  return linter(
    (view) => {
      const doc = view.state.doc;
      const compiled = compileHDL(doc.toString(), opts);
      const out: CmDiagnostic[] = [];
      for (const d of compiled.diagnostics) {
        const lineNum = Math.min(Math.max(1, d.line), doc.lines);
        const lineInfo = doc.line(lineNum);
        const from = Math.min(lineInfo.from + Math.max(0, d.col - 1), lineInfo.to);
        const endCol = d.endCol ? d.endCol - 1 : d.col;
        const to = Math.min(Math.max(from + 1, lineInfo.from + endCol), lineInfo.to);
        out.push({
          from,
          to: Math.max(from, to),
          severity: d.severity,
          message: d.message,
        });
      }
      return out;
    },
    { delay: 250 }
  );
}
