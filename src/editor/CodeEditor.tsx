import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { lintGutter } from '@codemirror/lint';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  activePcLineField,
  asmSyntaxExtension,
  createAsmAutocompleteSource,
  createAsmBreakpointGutter,
  createAsmLinter,
  setActivePcLineEffect,
  setBreakpointLinesEffect,
} from './asmLanguage';
import {
  createHdlAutocompleteSource,
  createHdlLinter,
  HdlEditorConfig,
  hdlSyntaxExtension,
} from './hdlLanguage';

export interface CodeEditorHandle {
  insertText(text: string): void;
  focus(): void;
}

interface CodeEditorProps {
  language: 'hdl' | 'asm';
  value: string;
  onChange: (val: string) => void;
  onRunShortcut?: () => void;
  activePcLine?: number | null;
  breakpointLines?: ReadonlySet<number>;
  onToggleBreakpointLine?: (line: number) => void;
  fontSize?: number;
  autocompleteEnabled?: boolean;
  hdlConfig?: HdlEditorConfig;
}

function buildEditorTheme(fontSize: number) {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: '#020617',
        color: '#e2e8f0',
        height: '100%',
        fontSize: `${fontSize}px`,
      },
      '.cm-scroller': {
        fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        lineHeight: '1.55',
      },
      '.cm-content': {
        caretColor: '#34d399',
        padding: '10px 0',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: '#34d399',
        borderLeftWidth: '2px',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'rgba(16, 185, 129, 0.25)',
      },
      '.cm-activeLine': {
        backgroundColor: 'rgba(30, 41, 59, 0.5)',
      },
      '.cm-active-pc-line': {
        backgroundColor: 'rgba(245, 158, 11, 0.22) !important',
        borderLeft: '2px solid #f59e0b',
      },
      '.cm-gutters': {
        backgroundColor: '#0f172a',
        color: '#475569',
        borderRight: '1px solid #1e293b',
        minWidth: '44px',
      },
      '.cm-activeLineGutter': {
        backgroundColor: '#1e293b',
        color: '#94a3b8',
      },
      '.cm-breakpoint-gutter': {
        width: '16px',
        cursor: 'pointer',
      },
      '.cm-breakpoint-gutter .cm-gutterElement': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 2px',
      },
      '.cm-breakpoint-gutter .cm-gutterElement:hover': {
        backgroundColor: 'rgba(244, 63, 94, 0.14)',
      },
      '.cm-bp-dot': {
        display: 'inline-block',
        width: '9px',
        height: '9px',
        borderRadius: '9999px',
        backgroundColor: '#f43f5e',
        boxShadow: '0 0 6px rgba(244, 63, 94, 0.75)',
      },
      '.cm-bp-spacer': {
        display: 'inline-block',
        width: '9px',
        height: '9px',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        cursor: 'pointer',
      },
      '.cm-tooltip': {
        backgroundColor: '#0f172a',
        border: '1px solid #334155',
        borderRadius: '8px',
        boxShadow: '0 10px 25px rgba(0,0,0,0.55)',
      },
      '.cm-tooltip-autocomplete': {
        '& > ul': {
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          fontSize: '12px',
          maxHeight: '240px',
        },
        '& > ul > li[aria-selected]': {
          backgroundColor: '#065f46',
          color: '#ecfdf5',
        },
      },
      '.cm-completionDetail': {
        color: '#94a3b8',
        fontSize: '11px',
        marginLeft: '10px',
      },
      '.cm-lintRange-error': {
        backgroundImage: 'none',
        textDecoration: 'underline wavy #f43f5e',
        textUnderlineOffset: '3px',
      },
      '.cm-diagnostic-error': {
        borderLeft: '3px solid #f43f5e',
        padding: '4px 8px',
        color: '#fecdd3',
        fontSize: '12px',
      },
    },
    { dark: true }
  );
}

const EMPTY_BREAKPOINTS: ReadonlySet<number> = new Set();

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  {
    language,
    value,
    onChange,
    onRunShortcut,
    activePcLine = null,
    breakpointLines,
    onToggleBreakpointLine,
    fontSize = 13,
    autocompleteEnabled = true,
    hdlConfig,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRunShortcut);
  const onToggleBreakpointRef = useRef(onToggleBreakpointLine);
  const langComp = useRef(new Compartment());
  const autocompleteComp = useRef(new Compartment());
  const themeComp = useRef(new Compartment());

  onChangeRef.current = onChange;
  onRunRef.current = onRunShortcut;
  onToggleBreakpointRef.current = onToggleBreakpointLine;

  useImperativeHandle(ref, () => ({
    insertText(text: string) {
      const view = viewRef.current;
      if (!view) return;
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: text },
        selection: { anchor: sel.from + text.length },
      });
      view.focus();
    },
    focus() {
      viewRef.current?.focus();
    },
  }));

  const buildLanguageExtensions = () => {
    if (language === 'hdl') {
      const cfg = hdlConfig ?? {};
      return [hdlSyntaxExtension, createHdlLinter(cfg)];
    }
    return [
      asmSyntaxExtension,
      activePcLineField,
      createAsmBreakpointGutter(onToggleBreakpointRef),
      createAsmLinter(),
    ];
  };

  const buildAutocompleteExtension = () => {
    if (!autocompleteEnabled) return [];
    if (language === 'hdl') {
      const cfg = hdlConfig ?? {};
      return [
        autocompletion({ override: [createHdlAutocompleteSource(cfg)] }),
        keymap.of(completionKeymap),
      ];
    }
    return [
      autocompletion({ override: [createAsmAutocompleteSource()] }),
      keymap.of(completionKeymap),
    ];
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const runKeymap = keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          onRunRef.current?.();
          return true;
        },
      },
    ]);

    const undoRedoKeymap = Prec.high(
      keymap.of([
        { key: 'Mod-z', run: undo },
        { key: 'Mod-Shift-z', run: redo },
        { key: 'Mod-y', run: redo },
      ])
    );

    // Non-Latin (e.g. Hebrew) keyboard layout fallback + Linux/Windows Ctrl+Shift+Z guard
    const layoutSafeHistoryHandler = EditorView.domEventHandlers({
      keydown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
        if (e.code === 'KeyZ' && (e.key.toLowerCase() !== 'z' || e.shiftKey)) {
          e.preventDefault();
          if (e.shiftKey) redo(view);
          else undo(view);
          return true;
        }
        if (e.code === 'KeyY' && !e.shiftKey && e.key.toLowerCase() !== 'y') {
          e.preventDefault();
          redo(view);
          return true;
        }
        return false;
      },
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers({
          domEventHandlers: {
            mousedown(view, line) {
              if (!onToggleBreakpointRef.current) return false;
              const lineNo = view.state.doc.lineAt(line.from).number;
              onToggleBreakpointRef.current(lineNo);
              return true;
            },
          },
        }),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        indentOnInput(),
        lintGutter(),
        runKeymap,
        undoRedoKeymap,
        layoutSafeHistoryHandler,
        autocompleteComp.current.of(buildAutocompleteExtension()),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        themeComp.current.of(buildEditorTheme(fontSize)),
        langComp.current.of(buildLanguageExtensions()),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure language & HDL constraints when language or hdlConfig changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langComp.current.reconfigure(buildLanguageExtensions()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, hdlConfig]);

  // Dynamically enable/disable autocomplete without disrupting text, cursor, or history
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: autocompleteComp.current.reconfigure(buildAutocompleteExtension()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autocompleteEnabled, language, hdlConfig]);

  // Reconfigure font size theme
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeComp.current.reconfigure(buildEditorTheme(fontSize)),
    });
  }, [fontSize]);

  // Sync external document changes without resetting cursor when equal
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Sync active PC line highlight in ASM mode
  useEffect(() => {
    const view = viewRef.current;
    if (!view || language !== 'asm') return;
    view.dispatch({
      effects: setActivePcLineEffect.of(activePcLine ?? null),
    });
  }, [activePcLine, language]);

  // Sync breakpoint gutter dots in ASM mode
  useEffect(() => {
    const view = viewRef.current;
    if (!view || language !== 'asm') return;
    view.dispatch({
      effects: setBreakpointLinesEffect.of(breakpointLines ?? EMPTY_BREAKPOINTS),
    });
  }, [breakpointLines, language]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden" />;
});
