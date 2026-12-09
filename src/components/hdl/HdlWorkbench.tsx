import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Download,
  Edit3,
  Layers,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import { parseHDL } from '../../core/hdl/hdlParser';
import { runHdlTestsAsync } from '../../core/hdl/runner';
import {
  VANILLA_HDL_SAMPLE_CMP,
  VANILLA_HDL_SAMPLE_CODE,
  VANILLA_HDL_SAMPLE_HDLTEST,
  VANILLA_HDL_SAMPLE_TST,
} from '../../core/hdl/samples';
import {
  clearStoredSchematicLayout,
  hdlToSchematic,
  loadStoredSchematicLayout,
  SchematicGraph,
  SchematicPinPositions,
} from '../../core/hdl/schematic';
import { compileHDL } from '../../core/hdl/simulator';
import {
  createHdlStepId,
  parseHdlSuiteFile,
  serializeHdlJson,
  serializeHdlTest,
} from '../../core/hdl/testParser';
import { HdlTstRunResult, runHdlTstScript } from '../../core/hdl/tstRunner';
import { HdlTestRunResult, HdlTestStep, HdlTestSuite, NumberFormat } from '../../core/hdl/types';
import { CodeEditor } from '../../editor/CodeEditor';
import { HdlEditorConfig } from '../../editor/hdlLanguage';
import { HdlResultsPanel } from './HdlResultsPanel';
import { HdlSandboxPanel } from './HdlSandboxPanel';
import { HdlSchematicEditor } from './HdlSchematicEditor';
import { HdlTestStepModal } from './HdlTestStepModal';
import { useHdlLiveSim } from './useHdlLiveSim';
import { ResizableSplitPane, useStoredCollapsed } from '../shared/ResizableSplitPane';

const STORAGE_HDL_CODE = 'hacklab.vanilla.hdl.code';
const STORAGE_HDL_SUITE = 'hacklab.vanilla.hdl.suite';
const STORAGE_HDL_TST = 'hacklab.vanilla.hdl.tst';
const STORAGE_HDL_CMP = 'hacklab.vanilla.hdl.cmp';

function getDefaultHdlSuite(): HdlTestSuite {
  const parsed = parseHdlSuiteFile(VANILLA_HDL_SAMPLE_HDLTEST);
  return parsed.ok && parsed.suite ? parsed.suite : { steps: [] };
}

interface HdlWorkbenchProps {
  fontSize: number;
  numberFormat: NumberFormat;
  autocompleteEnabled?: boolean;
  showJumpToFail?: boolean;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  externalDrops?: Array<{
    kind: 'hdl' | 'hdltest' | 'tst' | 'cmp' | 'hack';
    content: string;
    name: string;
  }>;
  onConsumeExternalDrops?: () => void;
  demoTrigger?: number;
}

export function HdlWorkbench({
  fontSize,
  numberFormat,
  autocompleteEnabled = true,
  showJumpToFail = true,
  onChangeNumberFormat,
  externalDrops = [],
  onConsumeExternalDrops,
  demoTrigger = 0,
}: HdlWorkbenchProps) {
  const [code, setCode] = useState<string>(
    () => localStorage.getItem(STORAGE_HDL_CODE) ?? VANILLA_HDL_SAMPLE_CODE
  );
  const [suite, setSuite] = useState<HdlTestSuite>(() => {
    const saved = localStorage.getItem(STORAGE_HDL_SUITE);
    if (saved) {
      const p = parseHdlSuiteFile(saved, 'saved.json');
      if (p.ok && p.suite) return p.suite;
    }
    return getDefaultHdlSuite();
  });
  const [tstText, setTstText] = useState<string>(
    () => localStorage.getItem(STORAGE_HDL_TST) ?? VANILLA_HDL_SAMPLE_TST
  );
  const [cmpText, setCmpText] = useState<string>(
    () => localStorage.getItem(STORAGE_HDL_CMP) ?? VANILLA_HDL_SAMPLE_CMP
  );
  const [customChips, setCustomChips] = useState<Record<string, string>>({});
  const [romFiles, setRomFiles] = useState<Record<string, string>>({});

  const [editorView, setEditorView] = useState<'code' | 'schematic'>('code');
  const [schematicGraph, setSchematicGraph] = useState<SchematicGraph | null>(null);
  const [schematicErrorBanner, setSchematicErrorBanner] = useState<string | null>(null);
  const nodePositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const pinPositionsRef = useRef<SchematicPinPositions>({ in: {}, out: {} });

  const [testFormat, setTestFormat] = useState<'custom' | 'tst'>('custom');
  const [rightTab, setRightTab] = useState<'tests' | 'results' | 'sandbox'>('tests');
  const [rightCollapsed, setRightCollapsed] = useStoredCollapsed(
    'hacklab.studio.hdl.rightCollapsed',
    false
  );
  const [editingStep, setEditingStep] = useState<HdlTestStep | null | undefined>(undefined);
  const [importError, setImportError] = useState<string | null>(null);

  const [suiteResult, setSuiteResult] = useState<HdlTestRunResult | null>(null);
  const [tstResult, setTstResult] = useState<HdlTstRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number; passedSteps: number } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const suiteImportRef = useRef<HTMLInputElement | null>(null);
  const tstImportRef = useRef<HTMLInputElement | null>(null);
  const cmpImportRef = useRef<HTMLInputElement | null>(null);
  const customChipInputRef = useRef<HTMLInputElement | null>(null);
  const romInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_HDL_CODE, code);
  }, [code]);
  useEffect(() => {
    localStorage.setItem(STORAGE_HDL_SUITE, serializeHdlJson(suite));
  }, [suite]);
  useEffect(() => {
    localStorage.setItem(STORAGE_HDL_TST, tstText);
  }, [tstText]);
  useEffect(() => {
    localStorage.setItem(STORAGE_HDL_CMP, cmpText);
  }, [cmpText]);

  useEffect(() => {
    if (demoTrigger > 0) {
      setCode(VANILLA_HDL_SAMPLE_CODE);
      setSuite(getDefaultHdlSuite());
      setTstText(VANILLA_HDL_SAMPLE_TST);
      setCmpText(VANILLA_HDL_SAMPLE_CMP);
      setSuiteResult(null);
      setTstResult(null);
      nodePositionsRef.current = {};
      pinPositionsRef.current = { in: {}, out: {} };
      if (editorView === 'schematic') {
        const res = hdlToSchematic(VANILLA_HDL_SAMPLE_CODE);
        if (res.ok) setSchematicGraph(res.graph);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoTrigger]);

  useEffect(() => {
    if (externalDrops.length === 0) return;
    for (const drop of externalDrops) {
      if (drop.kind === 'hdl') {
        setCode(drop.content);
        nodePositionsRef.current = {};
        pinPositionsRef.current = { in: {}, out: {} };
        if (editorView === 'schematic') {
          const res = hdlToSchematic(drop.content, { customChips });
          if (res.ok) setSchematicGraph(res.graph);
          else setEditorView('code');
        }
      } else if (drop.kind === 'hdltest') {
        const parsed = parseHdlSuiteFile(drop.content, drop.name);
        if (parsed.ok && parsed.suite) {
          setSuite(parsed.suite);
          setTestFormat('custom');
          setRightTab('tests');
          setRightCollapsed(false);
          setImportError(null);
        } else {
          setImportError(parsed.errors.map((e) => e.message).join(' '));
        }
      } else if (drop.kind === 'tst') {
        setTstText(drop.content);
        setTestFormat('tst');
        setRightTab('tests');
        setRightCollapsed(false);
      } else if (drop.kind === 'cmp') {
        setCmpText(drop.content);
        setTestFormat('tst');
        setRightTab('tests');
        setRightCollapsed(false);
      } else if (drop.kind === 'hack') {
        setRomFiles((prev) => ({ ...prev, [drop.name]: drop.content }));
        setTestFormat('tst');
        setRightCollapsed(false);
      }
    }
    onConsumeExternalDrops?.();
  }, [externalDrops, onConsumeExternalDrops]);

  const parsedChip = useMemo(() => parseHDL(code).chip, [code]);
  const layoutStorageKey = `hacklab.studio.schematicLayout.workbench.${parsedChip?.name || 'default'}`;

  // Hydrate persisted schematic layout whenever the active workbench chip key changes
  useEffect(() => {
    const stored = loadStoredSchematicLayout(layoutStorageKey);
    if (stored) {
      nodePositionsRef.current = stored.nodes;
      pinPositionsRef.current = stored.pins;
    } else {
      nodePositionsRef.current = {};
      pinPositionsRef.current = { in: {}, out: {} };
    }
  }, [layoutStorageKey]);

  const hdlEditorConfig: HdlEditorConfig = useMemo(
    () => ({
      expectedName: testFormat === 'custom' ? suite.chipName : undefined,
      allowedParts: testFormat === 'custom' ? suite.allowedParts : undefined,
      maxPartInstances: testFormat === 'custom' ? suite.maxPartInstances : undefined,
      customChips,
    }),
    [testFormat, suite.chipName, suite.allowedParts, suite.maxPartInstances, customChips]
  );

  const sandboxCompileOptions = useMemo(() => ({ customChips }), [customChips]);
  const liveSim = useHdlLiveSim({
    source: code,
    compileOptions: sandboxCompileOptions,
    testSteps: suite.steps,
    enableJumpToFail: showJumpToFail,
  });

  const liveCompileStatus = useMemo(() => {
    const res = compileHDL(code, hdlEditorConfig);
    return {
      ok: res.ok,
      gateCost: res.gateCost,
      criticalDepth: res.criticalDepth,
      errorCount: res.diagnostics.filter((d) => d.severity === 'error').length,
    };
  }, [code, hdlEditorConfig]);

  const handleSwitchEditorView = (targetView: 'code' | 'schematic') => {
    if (targetView === 'code') {
      setEditorView('code');
      setSchematicErrorBanner(null);
      return;
    }
    const stored = loadStoredSchematicLayout(layoutStorageKey);
    if (
      stored &&
      Object.keys(nodePositionsRef.current).length === 0 &&
      Object.keys(pinPositionsRef.current.in).length === 0 &&
      Object.keys(pinPositionsRef.current.out).length === 0
    ) {
      nodePositionsRef.current = stored.nodes;
      pinPositionsRef.current = stored.pins;
    }
    const res = hdlToSchematic(code, {
      customChips,
      prevPositions: nodePositionsRef.current,
      prevPinPositions: pinPositionsRef.current,
    });
    if (!res.ok) {
      const first = res.errors[0];
      setSchematicErrorBanner(
        `Cannot open Schematic view: fix Line ${first.line} first (${first.message}).`
      );
      setEditorView('code');
      return;
    }
    setSchematicErrorBanner(null);
    setSchematicGraph(res.graph);
    setEditorView('schematic');
  };

  const handleRun = async () => {
    setRightCollapsed(false);
    if (testFormat === 'tst') {
      setSuiteResult(null);
      const res = runHdlTstScript(code, tstText, cmpText, {
        compileOptions: { customChips },
        romFiles,
      });
      setTstResult(res);
      setRightTab('results');
      return;
    }

    if (suite.steps.length === 0) {
      setRightTab('tests');
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setTstResult(null);
    setProgress({ completed: 0, total: suite.steps.length, passedSteps: 0 });
    setRightTab('results');

    try {
      const res = await runHdlTestsAsync(
        code,
        {
          expectedName: suite.chipName,
          allowedParts: suite.allowedParts,
          maxPartInstances: suite.maxPartInstances,
          customChips,
          targets: suite.targets,
          steps: suite.steps,
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => setProgress(p),
        }
      );
      setSuiteResult(res);
    } finally {
      setRunning(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleResetWorkspace = () => {
    setCode(VANILLA_HDL_SAMPLE_CODE);
    setSuite(getDefaultHdlSuite());
    setTstText(VANILLA_HDL_SAMPLE_TST);
    setCmpText(VANILLA_HDL_SAMPLE_CMP);
    setCustomChips({});
    setRomFiles({});
    setSuiteResult(null);
    setTstResult(null);
    setImportError(null);
    setSchematicErrorBanner(null);
    clearStoredSchematicLayout(layoutStorageKey);
    nodePositionsRef.current = {};
    pinPositionsRef.current = { in: {}, out: {} };
    if (editorView === 'schematic') {
      const res = hdlToSchematic(VANILLA_HDL_SAMPLE_CODE);
      if (res.ok) setSchematicGraph(res.graph);
    }
  };

  const handleSaveStep = (step: HdlTestStep) => {
    setSuite((prev) => {
      const exists = prev.steps.some((s) => s.id && s.id === step.id);
      return {
        ...prev,
        steps: exists
          ? prev.steps.map((s) => (s.id === step.id ? step : s))
          : [...prev.steps, step],
      };
    });
    setEditingStep(undefined);
  };

  const handleMoveStep = (idx: number, dir: -1 | 1) => {
    setSuite((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.steps.length) return prev;
      const next = [...prev.steps];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, steps: next };
    });
  };

  return (
    <div className="h-full min-h-0 w-full">
      <ResizableSplitPane
        rightCollapsed={rightCollapsed}
        onToggleRightCollapsed={() => setRightCollapsed((c) => !c)}
        collapsedLabel="Tests & Sandbox"
        left={
          <div className="flex h-full min-h-0 min-w-0 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Layers className="h-4 w-4 text-emerald-400" />
            <span>HDL {parsedChip ? `(${parsedChip.name})` : ''}</span>
            <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => handleSwitchEditorView('code')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  editorView === 'code'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Code2 className="h-3 w-3" />
                Code
              </button>
              <button
                type="button"
                onClick={() => handleSwitchEditorView('schematic')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  editorView === 'schematic'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Network className="h-3 w-3" />
                Schematic
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {running ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Square className="h-3 w-3" />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Play className="h-3.5 w-3.5" />
                Run {testFormat === 'tst' ? 'Script' : 'Tests'}
              </button>
            )}

            <input
              ref={customChipInputRef}
              type="file"
              accept=".hdl"
              multiple
              className="hidden"
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                for (const f of files) {
                  const txt = await f.text();
                  const p = parseHDL(txt);
                  const cName = p.chip?.name ?? f.name.replace(/\.hdl$/i, '');
                  setCustomChips((prev) => ({ ...prev, [cName]: txt }));
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => customChipInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
              title="Attach custom .hdl dependency chip files"
            >
              <Paperclip className="h-3.5 w-3.5" />
              Deps ({Object.keys(customChips).length})
            </button>

            <button
              type="button"
              onClick={() =>
                triggerTextDownload(code, `${parsedChip?.name || 'Chip'}.hdl`)
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              .hdl
            </button>
            <button
              type="button"
              onClick={handleResetWorkspace}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => setRightCollapsed((c) => !c)}
              title={rightCollapsed ? 'Show Tests & Sandbox' : 'Hide panel'}
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-slate-100"
            >
              {rightCollapsed ? (
                <PanelRightOpen className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {Object.keys(customChips).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/40 px-3 py-1.5 text-[11px]">
            <span className="text-slate-400">Attached Dependencies:</span>
            {Object.keys(customChips).map((cName) => (
              <span
                key={cName}
                className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 font-mono-code text-emerald-300"
              >
                {cName}.hdl
                <button
                  type="button"
                  onClick={() =>
                    setCustomChips((prev) => {
                      const next = { ...prev };
                      delete next[cName];
                      return next;
                    })
                  }
                  className="text-slate-500 hover:text-rose-400"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {schematicErrorBanner && (
          <div className="flex items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
            <span>{schematicErrorBanner}</span>
            <button
              type="button"
              onClick={() => setSchematicErrorBanner(null)}
              className="text-amber-300 hover:text-amber-100"
            >
              ×
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1">
          {editorView === 'schematic' && schematicGraph ? (
            <HdlSchematicEditor
              graph={schematicGraph}
              onGraphEdit={(nextGraph, nextHdl) => {
                setSchematicGraph(nextGraph);
                setCode(nextHdl);
              }}
              onVisualMove={(nextGraph, positions, pinPositions) => {
                nodePositionsRef.current = positions;
                pinPositionsRef.current = pinPositions;
                setSchematicGraph(nextGraph);
              }}
              onPositionsChange={(positions, pinPositions) => {
                nodePositionsRef.current = positions;
                pinPositionsRef.current = pinPositions;
              }}
              onRunShortcut={handleRun}
              editableHeader={true}
              allowedParts={testFormat === 'custom' ? suite.allowedParts : undefined}
              maxPartInstances={testFormat === 'custom' ? suite.maxPartInstances : undefined}
              customChips={customChips}
              compileStatus={liveCompileStatus}
              liveSim={liveSim}
              numberFormat={numberFormat}
              layoutStorageKey={layoutStorageKey}
            />
          ) : (
            <CodeEditor
              language="hdl"
              value={code}
              onChange={(val) => {
                setCode(val);
                if (schematicErrorBanner) setSchematicErrorBanner(null);
              }}
              onRunShortcut={handleRun}
              fontSize={fontSize}
              autocompleteEnabled={autocompleteEnabled}
              hdlConfig={hdlEditorConfig}
            />
          )}
            </div>
          </div>
        }
        right={
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5">
              <div className="flex gap-1 text-xs">
                {(
                  [
                    ['tests', `Tests (${testFormat === 'tst' ? '.tst' : suite.steps.length})`],
                    ['results', 'Results'],
                    ['sandbox', 'Hardware Sandbox'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRightTab(id)}
                    className={`rounded-md px-3 py-1.5 font-medium transition ${
                      rightTab === id
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTestFormat('custom')}
                    className={`rounded px-2 py-0.5 font-medium ${
                      testFormat === 'custom' ? 'bg-emerald-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    .hdltest / .json
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestFormat('tst')}
                    className={`rounded px-2 py-0.5 font-medium ${
                      testFormat === 'tst' ? 'bg-emerald-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    .tst + .cmp
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setRightCollapsed(true)}
                  title="Hide panel"
                  className="rounded-md border border-slate-700/80 bg-slate-800/80 p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

        {running && progress && (
          <div className="border-b border-slate-800 bg-slate-900 px-3 py-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
              <span>
                Running step {progress.completed}/{progress.total} ({progress.passedSteps} passed)
              </span>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="text-rose-400 hover:text-rose-300"
              >
                Cancel
              </button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{
                  width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {rightTab === 'tests' && testFormat === 'custom' && (
            <div className="space-y-3 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingStep(null)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-medium text-white hover:bg-emerald-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Step
                </button>
                <input
                  ref={suiteImportRef}
                  type="file"
                  accept=".hdltest,.json,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const parsed = parseHdlSuiteFile(await f.text(), f.name);
                    if (parsed.ok && parsed.suite) {
                      setSuite(parsed.suite);
                      setImportError(null);
                    } else {
                      setImportError(parsed.errors.map((err) => err.message).join(' '));
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => suiteImportRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5" /> Import
                </button>
                <button
                  type="button"
                  onClick={() => triggerTextDownload(serializeHdlTest(suite), 'suite.hdltest')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" /> .hdltest
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(serializeHdlJson(suite), 'suite.json', 'application/json')
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" /> .json
                </button>
                <button
                  type="button"
                  onClick={() => setSuite((prev) => ({ ...prev, steps: [] }))}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear
                </button>
              </div>

              {importError && (
                <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 text-rose-200">
                  {importError}
                </div>
              )}

              <div className="space-y-1.5">
                {suite.steps.map((step, idx) => (
                  <div
                    key={step.id ?? idx}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium text-slate-100">
                          {step.label || `Step ${idx + 1}`}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-code text-[10px] text-emerald-300 uppercase">
                          {step.action}
                          {step.action === 'cycles' ? ` ${step.cycles ?? 1}` : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono-code text-[11px] text-slate-400">
                        IN:{' '}
                        {step.set
                          ? Object.entries(step.set)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')
                          : '—'}{' '}
                        | EXPECT:{' '}
                        {step.expect
                          ? Object.entries(step.expect)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')
                          : '—'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMoveStep(idx, -1)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveStep(idx, 1)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingStep(step)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSuite((prev) => ({
                            ...prev,
                            steps: [
                              ...prev.steps,
                              {
                                ...structuredClone(step),
                                id: createHdlStepId(),
                                label: `${step.label || `Step ${idx + 1}`} (Copy)`,
                              },
                            ],
                          }))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSuite((prev) => ({
                            ...prev,
                            steps: prev.steps.filter((_, i) => i !== idx),
                          }))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {suite.steps.length === 0 && (
                  <div className="py-8 text-center text-slate-500">
                    No test steps yet. Click &ldquo;Add Step&rdquo; or drop a .hdltest / .json file.
                  </div>
                )}
              </div>
            </div>
          )}

          {rightTab === 'tests' && testFormat === 'tst' && (
            <div className="space-y-3 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={tstImportRef}
                  type="file"
                  accept=".tst,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) setTstText(await f.text());
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cmpImportRef}
                  type="file"
                  accept=".cmp,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) setCmpText(await f.text());
                    e.target.value = '';
                  }}
                />
                <input
                  ref={romInputRef}
                  type="file"
                  accept=".hack,.asm,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const txt = await f.text();
                      setRomFiles((prev) => ({ ...prev, [f.name]: txt }));
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => tstImportRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5" /> Upload .tst
                </button>
                <button
                  type="button"
                  onClick={() => cmpImportRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5" /> Upload .cmp
                </button>
                <button
                  type="button"
                  onClick={() => romInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  <Paperclip className="h-3.5 w-3.5" /> Attach .hack ROM ({Object.keys(romFiles).length})
                </button>
              </div>

              {Object.keys(romFiles).length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {Object.keys(romFiles).map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 font-mono-code text-sky-300"
                    >
                      {name}
                      <button
                        type="button"
                        onClick={() =>
                          setRomFiles((prev) => {
                            const next = { ...prev };
                            delete next[name];
                            return next;
                          })
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div>
                <label className="mb-1 block font-semibold text-slate-300">
                  Hardware Test Script (.tst)
                </label>
                <textarea
                  value={tstText}
                  onChange={(e) => setTstText(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono-code text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-300">
                  Compare File (.cmp, optional)
                </label>
                <textarea
                  value={cmpText}
                  onChange={(e) => setCmpText(e.target.value)}
                  rows={7}
                  spellCheck={false}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono-code text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {rightTab === 'results' && (
            <HdlResultsPanel
              suiteResult={suiteResult}
              tstResult={tstResult}
              numberFormat={numberFormat}
              onChangeNumberFormat={onChangeNumberFormat}
            />
          )}

          {rightTab === 'sandbox' && (
            <HdlSandboxPanel liveSim={liveSim} numberFormat={numberFormat} />
          )}
        </div>
          </div>
        }
      />

      {editingStep !== undefined && (
        <HdlTestStepModal
          initialStep={editingStep}
          suggestedInputs={parsedChip?.inputs.map((p) => p.name) ?? []}
          suggestedOutputs={parsedChip?.outputs.map((p) => p.name) ?? []}
          onSave={handleSaveStep}
          onClose={() => setEditingStep(undefined)}
        />
      )}
    </div>
  );
}
