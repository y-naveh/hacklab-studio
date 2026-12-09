import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Edit3,
  FileCode2,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { assemble, AssemblyError } from '../../core/asm/assembler';
import {
  RunnerProgress,
  runTestSuiteAsync,
  SuiteRunResult,
} from '../../core/asm/runner';
import {
  VANILLA_ASM_SAMPLE_CMP,
  VANILLA_ASM_SAMPLE_CODE,
  VANILLA_ASM_SAMPLE_HACKTEST,
  VANILLA_ASM_SAMPLE_TST,
} from '../../core/asm/samples';
import {
  createTestId,
  DEFAULT_MAX_CYCLES,
  parseTestFile,
  serializeHackTest,
  serializeJson,
  TestCase,
  TestSuite,
} from '../../core/asm/testParser';
import { AsmTstRunResult, runAsmTstScript } from '../../core/asm/tstRunner';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import { NumberFormat } from '../../core/hdl/types';
import { CodeEditor } from '../../editor/CodeEditor';
import { AsmDebuggerPanel } from './AsmDebuggerPanel';
import { AsmResultsPanel } from './AsmResultsPanel';
import { AsmTestCaseModal } from './AsmTestCaseModal';
import { ResizableSplitPane, useStoredCollapsed } from '../shared/ResizableSplitPane';

const STORAGE_ASM_CODE = 'hacklab.vanilla.asm.code';
const STORAGE_ASM_SUITE = 'hacklab.vanilla.asm.suite';
const STORAGE_ASM_TST = 'hacklab.vanilla.asm.tst';
const STORAGE_ASM_CMP = 'hacklab.vanilla.asm.cmp';

function getDefaultSuite(): TestSuite {
  const parsed = parseTestFile(VANILLA_ASM_SAMPLE_HACKTEST);
  return parsed.ok && parsed.suite
    ? parsed.suite
    : { defaultMaxCycles: DEFAULT_MAX_CYCLES, tests: [] };
}

interface AsmWorkbenchProps {
  fontSize: number;
  numberFormat: NumberFormat;
  autocompleteEnabled?: boolean;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  externalDrops?: Array<{
    kind: 'asm' | 'hacktest' | 'tst' | 'cmp';
    content: string;
    name: string;
  }>;
  onConsumeExternalDrops?: () => void;
  demoTrigger?: number;
}

export function AsmWorkbench({
  fontSize,
  numberFormat,
  autocompleteEnabled = true,
  onChangeNumberFormat,
  externalDrops = [],
  onConsumeExternalDrops,
  demoTrigger = 0,
}: AsmWorkbenchProps) {
  const [code, setCode] = useState<string>(
    () => localStorage.getItem(STORAGE_ASM_CODE) ?? VANILLA_ASM_SAMPLE_CODE
  );
  const [suite, setSuite] = useState<TestSuite>(() => {
    const saved = localStorage.getItem(STORAGE_ASM_SUITE);
    if (saved) {
      const p = parseTestFile(saved, 'saved.json');
      if (p.ok && p.suite) return p.suite;
    }
    return getDefaultSuite();
  });
  const [tstText, setTstText] = useState<string>(
    () => localStorage.getItem(STORAGE_ASM_TST) ?? VANILLA_ASM_SAMPLE_TST
  );
  const [cmpText, setCmpText] = useState<string>(
    () => localStorage.getItem(STORAGE_ASM_CMP) ?? VANILLA_ASM_SAMPLE_CMP
  );

  const [testFormat, setTestFormat] = useState<'custom' | 'tst'>('custom');
  const [rightTab, setRightTab] = useState<'tests' | 'results' | 'debugger'>('tests');
  const [rightCollapsed, setRightCollapsed] = useStoredCollapsed(
    'hacklab.studio.asm.rightCollapsed',
    false
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [editingTest, setEditingTest] = useState<TestCase | null | undefined>(undefined);
  const [importError, setImportError] = useState<string | null>(null);

  const [assemblyErrors, setAssemblyErrors] = useState<AssemblyError[]>([]);
  const [suiteResult, setSuiteResult] = useState<SuiteRunResult | null>(null);
  const [tstResult, setTstResult] = useState<AsmTstRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<RunnerProgress | null>(null);
  const [activePcLine, setActivePcLine] = useState<number | null>(null);
  const [breakpointLines, setBreakpointLines] = useState<Set<number>>(() => new Set());

  const handleToggleBreakpointLine = (line: number) => {
    setBreakpointLines((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  };

  const abortRef = useRef<AbortController | null>(null);
  const suiteImportRef = useRef<HTMLInputElement | null>(null);
  const tstImportRef = useRef<HTMLInputElement | null>(null);
  const cmpImportRef = useRef<HTMLInputElement | null>(null);

  // Persist vanilla workspace to localStorage
  useEffect(() => {
    localStorage.setItem(STORAGE_ASM_CODE, code);
  }, [code]);
  useEffect(() => {
    localStorage.setItem(STORAGE_ASM_SUITE, serializeJson(suite));
  }, [suite]);
  useEffect(() => {
    localStorage.setItem(STORAGE_ASM_TST, tstText);
  }, [tstText]);
  useEffect(() => {
    localStorage.setItem(STORAGE_ASM_CMP, cmpText);
  }, [cmpText]);

  // Handle one-click vanilla demo load from Help modal
  useEffect(() => {
    if (demoTrigger > 0) {
      setCode(VANILLA_ASM_SAMPLE_CODE);
      setSuite(getDefaultSuite());
      setTstText(VANILLA_ASM_SAMPLE_TST);
      setCmpText(VANILLA_ASM_SAMPLE_CMP);
      setSuiteResult(null);
      setTstResult(null);
      setAssemblyErrors([]);
    }
  }, [demoTrigger]);

  // Handle drag-and-drop files from App shell
  useEffect(() => {
    if (externalDrops.length === 0) return;
    for (const drop of externalDrops) {
      if (drop.kind === 'asm') {
        setCode(drop.content);
      } else if (drop.kind === 'hacktest') {
        const parsed = parseTestFile(drop.content, drop.name);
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
      }
    }
    onConsumeExternalDrops?.();
  }, [externalDrops, onConsumeExternalDrops]);

  const handleRun = async () => {
    setRightCollapsed(false);
    const asm = assemble(code);
    if (!asm.ok) {
      setAssemblyErrors(asm.errors);
      setSuiteResult(null);
      setTstResult(null);
      setRightTab('results');
      return;
    }
    setAssemblyErrors([]);

    if (testFormat === 'tst') {
      setSuiteResult(null);
      const res = runAsmTstScript(asm, tstText, cmpText);
      setTstResult(res);
      setRightTab('results');
      return;
    }

    if (suite.tests.length === 0) {
      setRightTab('tests');
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setTstResult(null);
    setProgress({ completed: 0, total: suite.tests.length, passedCount: 0, failedCount: 0 });
    setRightTab('results');

    try {
      const res = await runTestSuiteAsync(asm, suite, {
        signal: ctrl.signal,
        onProgress: (p) => setProgress(p),
      });
      setSuiteResult(res);
    } finally {
      setRunning(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleResetWorkspace = () => {
    setCode(VANILLA_ASM_SAMPLE_CODE);
    setSuite(getDefaultSuite());
    setTstText(VANILLA_ASM_SAMPLE_TST);
    setCmpText(VANILLA_ASM_SAMPLE_CMP);
    setSuiteResult(null);
    setTstResult(null);
    setAssemblyErrors([]);
    setImportError(null);
    setBreakpointLines(new Set());
  };

  const handleSaveTestCase = (tc: TestCase) => {
    setSuite((prev) => {
      const exists = prev.tests.some((t) => t.id === tc.id);
      return {
        ...prev,
        tests: exists
          ? prev.tests.map((t) => (t.id === tc.id ? tc : t))
          : [...prev.tests, tc],
      };
    });
    setEditingTest(undefined);
  };

  const handleMoveTest = (index: number, dir: -1 | 1) => {
    setSuite((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.tests.length) return prev;
      const next = [...prev.tests];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, tests: next };
    });
  };

  const handleDuplicateTest = (tc: TestCase) => {
    setSuite((prev) => ({
      ...prev,
      tests: [
        ...prev.tests,
        {
          ...structuredClone(tc),
          id: createTestId(),
          name: `${tc.name} (Copy)`,
        },
      ],
    }));
  };

  const filteredTests = suite.tests.filter((t) =>
    t.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="h-full min-h-0 w-full">
      <ResizableSplitPane
        rightCollapsed={rightCollapsed}
        onToggleRightCollapsed={() => setRightCollapsed((c) => !c)}
        collapsedLabel="Tests & Debugger"
        left={
          <div className="flex h-full min-h-0 min-w-0 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <FileCode2 className="h-4 w-4 text-sky-400" />
            <span>ASM Editor</span>
          </div>
          <div className="flex items-center gap-1.5">
            {running ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Square className="h-3 w-3" />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500"
              >
                <Play className="h-3.5 w-3.5" />
                Run {testFormat === 'tst' ? 'Script' : 'Tests'}
              </button>
            )}
            <button
              type="button"
              onClick={() => triggerTextDownload(code, 'program.asm')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
              title="Download .asm"
            >
              <Download className="h-3.5 w-3.5" />
              .asm
            </button>
            <button
              type="button"
              onClick={handleResetWorkspace}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
              title="Reset vanilla code and tests"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => setRightCollapsed((c) => !c)}
              title={rightCollapsed ? 'Show Tests & Debugger' : 'Hide panel'}
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-slate-100"
            >
              {rightCollapsed ? (
                <PanelRightOpen className="h-3.5 w-3.5 text-sky-400" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <CodeEditor
            language="asm"
            value={code}
            onChange={setCode}
            onRunShortcut={handleRun}
            activePcLine={rightTab === 'debugger' ? activePcLine : null}
            breakpointLines={breakpointLines}
            onToggleBreakpointLine={handleToggleBreakpointLine}
            fontSize={fontSize}
            autocompleteEnabled={autocompleteEnabled}
          />
            </div>
          </div>
        }
        right={
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5">
              <div className="flex gap-1 text-xs">
                {(
                  [
                    ['tests', `Tests (${testFormat === 'tst' ? '.tst' : suite.tests.length})`],
                    ['results', 'Results'],
                    ['debugger', 'Debugger & Screen'],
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
                      testFormat === 'custom' ? 'bg-sky-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    .hacktest / .json
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestFormat('tst')}
                    className={`rounded px-2 py-0.5 font-medium ${
                      testFormat === 'tst' ? 'bg-sky-600 text-white' : 'text-slate-400'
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

        {/* Live Progress Bar for Large Suites */}
        {running && progress && (
          <div className="border-b border-slate-800 bg-slate-900 px-3 py-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
              <span>
                Running {progress.completed}/{progress.total} tests ({progress.passedCount} passed,{' '}
                {progress.failedCount} failed)
              </span>
              <button
                type="button"
                onClick={handleCancel}
                className="text-rose-400 hover:text-rose-300"
              >
                Cancel
              </button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-sky-500 transition-all"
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
                  onClick={() => setEditingTest(null)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-medium text-white hover:bg-emerald-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Test
                </button>

                <input
                  ref={suiteImportRef}
                  type="file"
                  accept=".hacktest,.json,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const text = await f.text();
                    const parsed = parseTestFile(text, f.name);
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
                  onClick={() =>
                    triggerTextDownload(serializeHackTest(suite), 'suite.hacktest')
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-300 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" /> .hacktest
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerTextDownload(serializeJson(suite), 'suite.json', 'application/json')
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-300 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" /> .json
                </button>
                <button
                  type="button"
                  onClick={() => setSuite((prev) => ({ ...prev, tests: [] }))}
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

              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter tests by name..."
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pr-3 pl-8 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                {filteredTests.map((tc) => {
                  const realIdx = suite.tests.indexOf(tc);
                  const modeLabel =
                    tc.steps && tc.steps.length > 0
                      ? `${tc.steps.length} STEPS`
                      : tc.runCycles !== undefined
                        ? `TIMED ${tc.runCycles}`
                        : 'HALT';
                  return (
                    <div
                      key={tc.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-slate-100">{tc.name}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-code text-[10px] text-sky-300">
                            {modeLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono-code text-[11px] text-slate-400">
                          IN: {Object.keys(tc.in).length} · EXPECT:{' '}
                          {tc.steps ? `${tc.steps.length} phases` : Object.keys(tc.expect).length}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleMoveTest(realIdx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                          title="Move Up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveTest(realIdx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                          title="Move Down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTest(tc)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                          title="Edit"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateTest(tc)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                          title="Duplicate"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSuite((prev) => ({
                              ...prev,
                              tests: prev.tests.filter((t) => t.id !== tc.id),
                            }))
                          }
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredTests.length === 0 && (
                  <div className="py-8 text-center text-slate-500">
                    No test cases yet. Click &ldquo;Add Test&rdquo; or drop a .hacktest / .json file.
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
                <span className="text-[11px] text-slate-500">
                  Or drag &amp; drop paired .tst + .cmp files anywhere
                </span>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-300">CPU Test Script (.tst)</label>
                <textarea
                  value={tstText}
                  onChange={(e) => setTstText(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono-code text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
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
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono-code text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {rightTab === 'results' && (
            <AsmResultsPanel
              assemblyErrors={assemblyErrors}
              suiteResult={suiteResult}
              tstResult={tstResult}
              numberFormat={numberFormat}
              onChangeNumberFormat={onChangeNumberFormat}
            />
          )}

          {rightTab === 'debugger' && (
            <AsmDebuggerPanel
              source={code}
              onActivePcLineChange={setActivePcLine}
              breakpointLines={breakpointLines}
              onToggleBreakpointLine={handleToggleBreakpointLine}
              onClearBreakpoints={() => setBreakpointLines(new Set())}
              debugTestCases={suite.tests}
            />
          )}
        </div>
          </div>
        }
      />

      {editingTest !== undefined && (
        <AsmTestCaseModal
          initialTest={editingTest}
          onSave={handleSaveTestCase}
          onClose={() => setEditingTest(undefined)}
        />
      )}
    </div>
  );
}
