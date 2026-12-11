import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Lightbulb,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { assemble, AssemblyError } from '../../core/asm/assembler';
import { runTestSuiteAsync, SuiteRunResult } from '../../core/asm/runner';
import { TestCase, TestSuite } from '../../core/asm/testParser';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import {
  getMedalRank,
  getPackMedal,
  HackLabDevPack,
  SerializedAsmLevel,
} from '../../core/devPack/schema';
import { StoredLevelProgress } from '../../core/devPack/storage';
import { NumberFormat } from '../../core/hdl/types';
import { CodeEditor } from '../../editor/CodeEditor';
import { AsmDebuggerPanel } from '../asm/AsmDebuggerPanel';
import { AsmResultsPanel } from '../asm/AsmResultsPanel';
import { MedalBadge } from '../shared/MedalBadge';
import { ResizableSplitPane, useStoredCollapsed } from '../shared/ResizableSplitPane';

interface StoryAsmWorkspaceProps {
  pack: HackLabDevPack;
  level: SerializedAsmLevel;
  progress: StoredLevelProgress | undefined;
  fontSize: number;
  numberFormat: NumberFormat;
  autocompleteEnabled?: boolean;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  onSaveProgress: (levelId: string, next: StoredLevelProgress) => Promise<void>;
  onBack: () => void;
  onNavigateLevel?: (delta: -1 | 1) => void;
}

export function StoryAsmWorkspace({
  pack,
  level,
  progress,
  fontSize,
  numberFormat,
  autocompleteEnabled = true,
  onChangeNumberFormat,
  onSaveProgress,
  onBack,
  onNavigateLevel,
}: StoryAsmWorkspaceProps) {
  const [code, setCode] = useState<string>(() => progress?.code ?? level.starterCode);
  const [rightTab, setRightTab] = useState<'brief' | 'results' | 'debugger'>('brief');
  const [rightCollapsed, setRightCollapsed] = useStoredCollapsed(
    'hacklab.studio.storyAsm.rightCollapsed',
    false
  );
  const [revealedHints, setRevealedHints] = useState(0);
  const [assemblyErrors, setAssemblyErrors] = useState<AssemblyError[]>([]);
  const [suiteResult, setSuiteResult] = useState<SuiteRunResult | null>(null);
  const [running, setRunning] = useState(false);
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

  const debugTestCases = useMemo<TestCase[]>(
    () =>
      level.tests.map((t, idx) => ({
        id: `${level.id}-dbg-${idx}`,
        name: t.name,
        description: t.description,
        in: t.in,
        expect: t.expect,
        expectScreen: t.expectScreen,
        ramLabels: t.ramLabels,
        maxCycles: t.maxCycles,
        runCycles: t.runCycles,
        steps: t.steps,
      })),
    [level]
  );

  const abortRef = useRef<AbortController | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCode(progress?.code ?? level.starterCode);
    setSuiteResult(null);
    setAssemblyErrors([]);
    setRevealedHints(0);
    setRightTab('brief');
    setBreakpointLines(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level.id]);

  const handleCodeChange = (nextCode: string) => {
    setCode(nextCode);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      onSaveProgress(level.id, {
        solved: progress?.solved ?? false,
        bestScore: progress?.bestScore ?? 0,
        medal: progress?.medal ?? 'none',
        bestPrimaryMetric: progress?.bestPrimaryMetric,
        bestSecondaryMetric: progress?.bestSecondaryMetric,
        attempts: progress?.attempts ?? 0,
        code: nextCode,
        updatedAt: Date.now(),
      });
    }, 350);
  };

  const handleRun = async () => {
    setRightCollapsed(false);
    const asm = assemble(code);
    if (!asm.ok) {
      setAssemblyErrors(asm.errors);
      setSuiteResult(null);
      setRightTab('results');
      return;
    }
    setAssemblyErrors([]);

    const suite: TestSuite = {
      name: level.title,
      defaultMaxCycles: level.targets.maxCycles,
      targets: {
        parSize: level.targets.parSize,
        optimalSize: level.targets.optimalSize,
        parCycles: level.targets.parCycles,
        optimalCycles: level.targets.optimalCycles,
        correctnessBase: level.targets.correctnessBase ?? pack.ui.correctnessBase ?? 50,
      },
      tests: level.tests.map((t, idx) => ({
        id: `${level.id}-tc-${idx}`,
        name: t.name,
        description: t.description,
        in: t.in,
        expect: t.expect,
        expectScreen: t.expectScreen,
        ramLabels: t.ramLabels,
        maxCycles: t.maxCycles,
        runCycles: t.runCycles,
        steps: t.steps,
      })),
    };

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setRightTab('results');

    try {
      const res = await runTestSuiteAsync(asm, suite, { signal: ctrl.signal });
      setSuiteResult(res);

      const newScore = res.allPassed && res.efficiency ? res.efficiency.score : 0;
      const newMedal =
        res.allPassed && res.efficiency ? getPackMedal(newScore, pack.ui.medals) : 'none';
      const prevScore = progress?.bestScore ?? 0;
      const prevMedal = progress?.medal ?? 'none';

      await onSaveProgress(level.id, {
        code,
        solved: Boolean(progress?.solved || res.allPassed),
        bestScore: Math.max(prevScore, newScore),
        medal: getMedalRank(newMedal) > getMedalRank(prevMedal) ? newMedal : prevMedal,
        bestPrimaryMetric: res.allPassed
          ? Math.min(progress?.bestPrimaryMetric ?? Infinity, res.romSize)
          : progress?.bestPrimaryMetric,
        bestSecondaryMetric: res.allPassed
          ? Math.min(
              progress?.bestSecondaryMetric ?? Infinity,
              res.efficiency?.totalCycles ?? res.telemetry.totalCycles
            )
          : progress?.bestSecondaryMetric,
        attempts: (progress?.attempts ?? 0) + 1,
        updatedAt: Date.now(),
      });
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/80 px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Levels
          </button>
          <span className="font-mono-code text-xs font-bold text-slate-500">
            #{String(level.number).padStart(2, '0')}
          </span>
          <h2 className="text-sm font-bold text-slate-100">{level.title}</h2>
          <span className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
            {level.badge}
          </span>
          {progress?.solved && (
            <MedalBadge
              medal={progress.medal}
              medals={pack.ui.medals}
              score={progress.bestScore}
              compact
            />
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {onNavigateLevel && (
            <>
              <button
                type="button"
                onClick={() => onNavigateLevel(-1)}
                className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateLevel(1)}
                className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white"
            >
              <Square className="h-3 w-3" /> Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-sky-500"
            >
              <Play className="h-3.5 w-3.5" /> Run &amp; Grade
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              triggerTextDownload(code, level.exportFilename || `${level.id}.asm`)
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" /> .asm
          </button>
          <button
            type="button"
            onClick={() => handleCodeChange(level.starterCode)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
          <button
            type="button"
            onClick={() => setRightCollapsed((c) => !c)}
            title={rightCollapsed ? 'Show Spec & Results' : 'Hide panel'}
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

      {/* Split IDE */}
      <div className="min-h-0 flex-1">
        <ResizableSplitPane
          rightCollapsed={rightCollapsed}
          onToggleRightCollapsed={() => setRightCollapsed((c) => !c)}
          collapsedLabel="Spec & Results"
          left={
            <div className="flex h-full min-h-0 min-w-0 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/50 px-3 py-1.5 font-mono-code text-[11px] text-slate-400">
            <span>
              Size target: ≤{level.targets.optimalSize} (par {level.targets.parSize})
            </span>
            <span>
              Cycles target: ≤{level.targets.optimalCycles.toLocaleString()} (par{' '}
              {level.targets.parCycles.toLocaleString()})
            </span>
          </div>
          <div className="min-h-0 flex-1">
            <CodeEditor
              language="asm"
              value={code}
              onChange={handleCodeChange}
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
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs">
                <div className="flex gap-1">
                  {(
                    [
                      ['brief', 'Specification'],
                      ['results', `Test Results (${level.tests.length})`],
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
                <button
                  type="button"
                  onClick={() => setRightCollapsed(true)}
                  title="Hide panel"
                  className="rounded-md border border-slate-700/80 bg-slate-800/80 p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
              </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {rightTab === 'brief' && (
              <div className="space-y-4 p-4 text-xs leading-relaxed text-slate-300">
                {level.pseudocode && level.pseudocode.trim().length > 0 && (
                  <div className="overflow-hidden rounded-lg border border-sky-500/40 bg-slate-950 shadow-xs">
                    <div className="flex items-center justify-between border-b border-sky-500/25 bg-sky-500/10 px-3 py-1.5 text-[11px]">
                      <span className="font-semibold text-sky-200">Pseudocode to Translate</span>
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-sky-300 uppercase">
                        PSEUDO
                      </span>
                    </div>
                    <div className="overflow-x-auto p-3 font-mono-code text-xs leading-relaxed">
                      <table className="w-full border-collapse">
                        <tbody>
                          {level.pseudocode.split(/\r?\n/).map((line, i) => (
                            <tr key={i} className="hover:bg-slate-900/50">
                              <td className="w-7 pr-3 text-right align-top text-[11px] text-slate-600 select-none">
                                {i + 1}
                              </td>
                              <td className="whitespace-pre text-slate-100">{line || ' '}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <p className="whitespace-pre-line text-sm text-slate-200">{level.description}</p>

                {level.contract && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                      <div className="mb-1 font-semibold text-sky-300">Inputs</div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {level.contract.inputs.map((inp, i) => (
                          <li key={i}>{inp}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                      <div className="mb-1 font-semibold text-emerald-300">Outputs</div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {level.contract.outputs.map((out, i) => (
                          <li key={i}>{out}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {level.contract?.notes && level.contract.notes.length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                    <div className="mb-1 font-semibold text-slate-200">Notes</div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {level.contract.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {level.examples && level.examples.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-200">Examples</div>
                    {level.examples.map((ex, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-slate-800 bg-slate-950/70 p-2 font-mono-code text-[11px]"
                      >
                        <div className="text-sky-300">IN: {ex.input}</div>
                        <div className="text-emerald-300">OUT: {ex.output}</div>
                      </div>
                    ))}
                  </div>
                )}

                {level.hints.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-amber-300">
                        Hints ({revealedHints}/{level.hints.length})
                      </span>
                      {revealedHints < level.hints.length && (
                        <button
                          type="button"
                          onClick={() => setRevealedHints((h) => h + 1)}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                        >
                          <Lightbulb className="h-3 w-3" /> Reveal Hint
                        </button>
                      )}
                    </div>
                    {level.hints.slice(0, revealedHints).map((hint, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-100"
                      >
                        <span className="font-bold">Hint {idx + 1}:</span> {hint}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {rightTab === 'results' && (
              <AsmResultsPanel
                assemblyErrors={assemblyErrors}
                suiteResult={suiteResult}
                tstResult={null}
                numberFormat={numberFormat}
                onChangeNumberFormat={onChangeNumberFormat}
                packMedals={pack.ui.medals}
              />
            )}

            {rightTab === 'debugger' && (
              <AsmDebuggerPanel
                source={code}
                defaultRamJump={level.defaultRamJump ?? 0}
                onActivePcLineChange={setActivePcLine}
                breakpointLines={breakpointLines}
                onToggleBreakpointLine={handleToggleBreakpointLine}
                onClearBreakpoints={() => setBreakpointLines(new Set())}
                debugTestCases={debugTestCases}
              />
            )}
          </div>
            </div>
          }
        />
      </div>
    </div>
  );
}
