import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { Diagnostic as CmDiagnostic, linter } from '@codemirror/lint';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { assemble, JUMP_TABLE, PREDEFINED_SYMBOLS } from '../core/asm/assembler';

export const asmStreamLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/^\([A-Za-z_.$:][A-Za-z0-9_.$:]*\)/)) {
      return 'labelName';
    }
    if (stream.match(/^@[0-9]+/)) {
      return 'number';
    }
    if (stream.match(/^@[A-Za-z_.$:][A-Za-z0-9_.$:]*/)) {
      const sym = stream.current().slice(1);
      if (Object.prototype.hasOwnProperty.call(PREDEFINED_SYMBOLS, sym)) {
        return 'atom';
      }
      return 'variableName';
    }
    if (stream.match(/^(JGT|JEQ|JGE|JLT|JNE|JLE|JMP)\b/)) {
      return 'keyword';
    }
    if (stream.match(/^(AMD|AM|AD|MD|A|D|M)\b/)) {
      return 'typeName';
    }
    if (stream.match(/^[01]/)) {
      return 'number';
    }
    if (stream.match(/^[=;+\-&|!]/)) {
      return 'operator';
    }
    const ch = stream.next();
    if (ch && Object.prototype.hasOwnProperty.call(JUMP_TABLE, ch)) return 'keyword';
    return null;
  },
});

export const asmHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.labelName, color: '#fbbf24', fontWeight: '700' },
  { tag: tags.atom, color: '#38bdf8', fontWeight: '600' },
  { tag: tags.variableName, color: '#c084fc' },
  { tag: tags.keyword, color: '#fb7185', fontWeight: '700' },
  { tag: tags.typeName, color: '#34d399', fontWeight: '600' },
  { tag: tags.number, color: '#f472b6' },
  { tag: tags.operator, color: '#94a3b8' },
]);

export const asmSyntaxExtension = [asmStreamLanguage, syntaxHighlighting(asmHighlightStyle)];

export const setActivePcLineEffect = StateEffect.define<number | null>();

const activePcLineDeco = Decoration.line({ class: 'cm-active-pc-line' });

export const activePcLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setActivePcLineEffect)) {
        const lineNum = effect.value;
        if (lineNum !== null && lineNum >= 1 && lineNum <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNum);
          return Decoration.set([activePcLineDeco.range(line.from)]);
        }
        return Decoration.none;
      }
    }
    return decos.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createAsmLinter() {
  return linter(
    (view) => {
      const doc = view.state.doc;
      const res = assemble(doc.toString());
      const out: CmDiagnostic[] = [];
      for (const err of res.errors) {
        const lineNum = Math.min(Math.max(1, err.line), doc.lines);
        const lineInfo = doc.line(lineNum);
        out.push({
          from: lineInfo.from,
          to: Math.max(lineInfo.from, lineInfo.to),
          severity: 'error',
          message: err.message,
        });
      }
      return out;
    },
    { delay: 250 }
  );
}
