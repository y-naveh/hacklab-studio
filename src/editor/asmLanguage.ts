import { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { Diagnostic as CmDiagnostic, linter } from '@codemirror/lint';
import { RangeSet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, gutter, GutterMarker } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { assemble, JUMP_TABLE, PREDEFINED_SYMBOLS } from '../core/asm/assembler';
import { getAsmCompletions } from '../core/asm/asmAutocomplete';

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
export const setBreakpointLinesEffect = StateEffect.define<ReadonlySet<number>>();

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

class BreakpointDotMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-bp-dot';
    el.title = 'Breakpoint (click to remove)';
    return el;
  }
}

class BreakpointSpacerMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-bp-spacer';
    return el;
  }
}

const bpDotMarker = new BreakpointDotMarker();
const bpSpacerMarker = new BreakpointSpacerMarker();

export const breakpointLinesField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(markers, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setBreakpointLinesEffect)) {
        const sorted = Array.from(effect.value)
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= tr.state.doc.lines)
          .sort((a, b) => a - b);
        const builder = new RangeSetBuilder<GutterMarker>();
        for (const lineNum of sorted) {
          const line = tr.state.doc.line(lineNum);
          builder.add(line.from, line.from, bpDotMarker);
        }
        return builder.finish();
      }
    }
    return markers.map(tr.changes);
  },
});

export function createAsmBreakpointGutter(onToggleRef: {
  current?: (line: number) => void;
}) {
  return [
    breakpointLinesField,
    gutter({
      class: 'cm-breakpoint-gutter',
      markers: (v) => v.state.field(breakpointLinesField),
      initialSpacer: () => bpSpacerMarker,
      domEventHandlers: {
        mousedown(view, line) {
          if (!onToggleRef.current) return false;
          const lineNo = view.state.doc.lineAt(line.from).number;
          onToggleRef.current(lineNo);
          return true;
        },
      },
    }),
  ];
}

export function createAsmAutocompleteSource() {
  return (context: CompletionContext): CompletionResult | null => {
    const docText = context.state.doc.toString();
    const res = getAsmCompletions({
      docText,
      cursorOffset: context.pos,
      explicit: context.explicit,
    });
    if (res.items.length === 0) return null;
    if (!context.explicit && res.from === context.pos) {
      const prevChar = context.pos > 0 ? docText[context.pos - 1] : '';
      if (prevChar !== '@' && prevChar !== '=' && prevChar !== ';') {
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
