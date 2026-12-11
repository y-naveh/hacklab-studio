import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Lightbulb,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import {
  getMedalRank,
  getPackMedal,
  HackLabDevPack,
  SerializedHdlLevel,
} from '../../core/devPack/schema';
import { StoredLevelProgress } from '../../core/devPack/storage';
import { runHdlTestsAsync } from '../../core/hdl/runner';
import {
  clearStoredSchematicLayout,
  hdlToSchematic,
  loadStoredSchematicLayout,
  SchematicGraph,
  SchematicPinPositions,
} from '../../core/hdl/schematic';
import {
  formatChipSignature,
  formatChipSnippet,
  STANDARD_CHIPS,
} from '../../core/hdl/standardChips';
import { HdlTestRunResult, NumberFormat } from '../../core/hdl/types';
import { CodeEditor, CodeEditorHandle } from '../../editor/CodeEditor';
import { HdlEditorConfig } from '../../editor/hdlLanguage';
import { HdlResultsPanel } from '../hdl/HdlResultsPanel';
import { HdlSandboxPanel } from '../hdl/HdlSandboxPanel';
import { HdlSchematicEditor, HdlSchematicHandle } from '../hdl/HdlSchematicEditor';
import { useHdlLiveSim } from '../hdl/useHdlLiveSim';
import { MedalBadge } from '../shared/MedalBadge';
import { ResizableSplitPane, useStoredCollapsed } from '../shared/ResizableSplitPane';

interface StoryHdlWorkspaceProps {
  pack: HackLabDevPack;
  level: SerializedHdlLevel;
  progress: StoredLevelProgress | undefined;
  fontSize: number;
  numberFormat: NumberFormat;
  autocompleteEnabled?: boolean;
  showJumpToFail?: boolean;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  onSaveProgress: (levelId: string, next: StoredLevelProgress) => Promise<void>;
  onBack: () => void;
  onNavigateLevel?: (delta: -1 | 1) => void;
}

export function StoryHdlWorkspace({
  pack,
  level,
  progress,
  fontSize,
  numberFormat,
  autocompleteEnabled = true,
  showJumpToFail = true,
  onChangeNumberFormat,
  onSaveProgress,
  onBack,
  onNavigateLevel,
}: StoryHdlWorkspaceProps) {
  const [code, setCode] = useState<string>(() => progress?.code ?? level.starterCode);
  const [editorView, setEditorView] = useState<'code' | 'schematic'>('code');
  const [schematicGraph, setSchematicGraph] = useState<SchematicGraph | null>(null);
  const [schematicErrorBanner, setSchematicErrorBanner] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'brief' | 'results' | 'sandbox'>('brief');
  const [rightCollapsed, setRightCollapsed] = useStoredCollapsed(
    'hacklab.studio.storyHdl.rightCollapsed',
    false
  );
  const [revealedHints, setRevealedHints] = useState(0);
  const [result, setResult] = useState<HdlTestRunResult | null>(null);
  const [running, setRunning] = useState(false);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const schematicRef = useRef<HdlSchematicHandle | null>(null);
  const nodePositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const pinPositionsRef = useRef<SchematicPinPositions>({ in: {}, out: {} });
  const abortRef = useRef<AbortController | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const layoutStorageKey = `hacklab.studio.schematicLayout.story.${level.id}`;

  useEffect(() => {
    const initial = progress?.code ?? level.starterCode;
    const storedLayout = loadStoredSchematicLayout(layoutStorageKey);
    setCode(initial);
    setResult(null);
    setRevealedHints(0);
    setRightTab('brief');
    setSchematicErrorBanner(null);
    nodePositionsRef.current = storedLayout?.nodes ?? {};
    pinPositionsRef.current = storedLayout?.pins ?? { in: {}, out: {} };
    if (editorView === 'schematic') {
      const parsed = hdlToSchematic(initial, {
        prevPositions: nodePositionsRef.current,
        prevPinPositions: pinPositionsRef.current,
      });
      if (parsed.ok) setSchematicGraph(parsed.graph);
      else setEditorView('code');
    }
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

  const hdlConfig: HdlEditorConfig = useMemo(
    () => ({
      expectedName: level.chipName,
      expectedInputs: level.inputs,
      expectedOutputs: level.outputs,
      allowedParts: level.allowedParts,
      maxPartInstances: level.maxPartInstances,
    }),
    [level]
  );

  const liveSim = useHdlLiveSim({
    source: code,
    compileOptions: hdlConfig,
    testSteps: level.tests,
    enableJumpToFail: showJumpToFail,
  });

  const liveCompileStatus = useMemo(
    () => ({
      ok: liveSim.compiled,
      gateCost: liveSim.gateCost,
      criticalDepth: liveSim.criticalDepth,
      errorCount: liveSim.errorCount,
    }),
    [liveSim.compiled, liveSim.gateCost, liveSim.criticalDepth, liveSim.errorCount]
  );

  const handleSwitchEditorView = (targetView: 'code' | 'schematic') => {
    if (targetView === 'code') {
      setEditorView('code');
      setSchematicErrorBanner(null);
      return;
    }
    const parsed = hdlToSchematic(code, {
      prevPositions: nodePositionsRef.current,
      prevPinPositions: pinPositionsRef.current,
    });
    if (!parsed.ok) {
      const first = parsed.errors[0];
      setSchematicErrorBanner(
        `Cannot open Schematic view: fix Line ${first.line} first (${first.message}).`
      );
      setEditorView('code');
      return;
    }
    setSchematicErrorBanner(null);
    setSchematicGraph(parsed.graph);
    setEditorView('schematic');
  };

  const handleRun = async () => {
    setRightCollapsed(false);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setRightTab('results');
    try {
      const res = await runHdlTestsAsync(
        code,
        {
          expectedName: level.chipName,
          expectedInputs: level.inputs,
          expectedOutputs: level.outputs,
          allowedParts: level.allowedParts,
          maxPartInstances: level.maxPartInstances,
          targets: level.targets,
          steps: level.tests,
        },
        { signal: ctrl.signal }
      );
      setResult(res);

      const newScore = res.passed && res.score ? res.score.total : 0;
      const newMedal = res.passed && res.score ? getPackMedal(newScore, pack.ui.medals) : 'none';
      const prevScore = progress?.bestScore ?? 0;
      const prevMedal = progress?.medal ?? 'none';

      await onSaveProgress(level.id, {
        code,
        solved: Boolean(progress?.solved || res.passed),
        bestScore: Math.max(prevScore, newScore),
        medal: getMedalRank(newMedal) > getMedalRank(prevMedal) ? newMedal : prevMedal,
        bestPrimaryMetric: res.passed
          ? Math.min(progress?.bestPrimaryMetric ?? Infinity, res.gateCost)
          : progress?.bestPrimaryMetric,
        bestSecondaryMetric: res.passed
          ? Math.min(progress?.bestSecondaryMetric ?? Infinity, res.criticalDepth)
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
          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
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
                title="Previous Level"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateLevel(1)}
                className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                title="Next Level"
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Play className="h-3.5 w-3.5" /> Run &amp; Grade
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              triggerTextDownload(code, level.exportFilename || `${level.chipName}.hdl`)
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" /> .hdl
          </button>
          <button
            type="button"
            onClick={() => {
              handleCodeChange(level.starterCode);
              clearStoredSchematicLayout(layoutStorageKey);
              nodePositionsRef.current = {};
              pinPositionsRef.current = { in: {}, out: {} };
              if (editorView === 'schematic') {
                const parsed = hdlToSchematic(level.starterCode);
                if (parsed.ok) setSchematicGraph(parsed.graph);
              }
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
            title="Reset to starter skeleton"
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
              <PanelRightOpen className="h-3.5 w-3.5 text-emerald-400" />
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
          <div className="border-b border-slate-800 bg-slate-900/50 px-3 py-2">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-2">
                <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 font-medium">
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
                <span>
                  Allowed Parts (click to {editorView === 'schematic' ? 'place gate' : 'insert snippet'})
                </span>
              </div>
              <span className="font-mono-code">
                Target: ≤{level.targets.optimalGates} gates (par {level.targets.parGates}) · depth ≤
                {level.targets.optimalDepth}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {level.allowedParts.map((partName) => {
                const spec = STANDARD_CHIPS[partName];
                const limit = level.maxPartInstances?.[partName];
                return (
                  <button
                    key={partName}
                    type="button"
                    title={`${formatChipSignature(spec)} — ${spec.description}`}
                    onClick={() => {
                      if (editorView === 'schematic') {
                        schematicRef.current?.addNode(partName);
                      } else {
                        editorRef.current?.insertText(`    ${formatChipSnippet(spec)}\n`);
                      }
                    }}
                    className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-mono-code text-[11px] text-sky-300 hover:border-emerald-500/60 hover:bg-slate-700"
                  >
                    {partName}
                    {limit !== undefined && (
                      <span className="ml-1 text-amber-300">(max {limit})</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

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
                key={level.id}
                ref={schematicRef}
                graph={schematicGraph}
                onGraphEdit={(nextGraph, nextHdl) => {
                  setSchematicGraph(nextGraph);
                  handleCodeChange(nextHdl);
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
                editableHeader={false}
                allowedParts={level.allowedParts}
                maxPartInstances={level.maxPartInstances}
                compileStatus={liveCompileStatus}
                liveSim={liveSim}
                numberFormat={numberFormat}
                layoutStorageKey={layoutStorageKey}
              />
            ) : (
              <CodeEditor
                ref={editorRef}
                language="hdl"
                value={code}
                onChange={(val) => {
                  handleCodeChange(val);
                  if (schematicErrorBanner) setSchematicErrorBanner(null);
                }}
                onRunShortcut={handleRun}
                fontSize={fontSize}
                autocompleteEnabled={autocompleteEnabled}
                hdlConfig={hdlConfig}
              />
              )}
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
                  <div className="overflow-hidden rounded-lg border border-emerald-500/40 bg-slate-950 shadow-xs">
                    <div className="flex items-center justify-between border-b border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-[11px]">
                      <span className="font-semibold text-emerald-200">
                        Specification / Formula
                      </span>
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-emerald-300 uppercase">
                        SPEC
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

                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                    <div className="mb-1 font-semibold text-sky-300">Inputs</div>
                    {level.inputs.length === 0 ? (
                      <span className="text-slate-500">None</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 font-mono-code">
                        {level.inputs.map((p) => (
                          <span key={p.name} className="rounded bg-slate-950 px-2 py-0.5 text-slate-200">
                            {p.name}
                            {p.width > 1 ? `[${p.width}]` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                    <div className="mb-1 font-semibold text-emerald-300">Outputs</div>
                    {level.outputs.length === 0 ? (
                      <span className="text-slate-500">None (inspect RAM/Screen)</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 font-mono-code">
                        {level.outputs.map((p) => (
                          <span key={p.name} className="rounded bg-slate-950 px-2 py-0.5 text-slate-200">
                            {p.name}
                            {p.width > 1 ? `[${p.width}]` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {level.contractNotes && level.contractNotes.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                    <div className="font-semibold text-slate-200">Contract Notes</div>
                    <ul className="list-disc space-y-1 pl-4 text-slate-300">
                      {level.contractNotes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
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
              <HdlResultsPanel
                suiteResult={result}
                tstResult={null}
                numberFormat={numberFormat}
                onChangeNumberFormat={onChangeNumberFormat}
                packMedals={pack.ui.medals}
              />
            )}

            {rightTab === 'sandbox' && (
              <HdlSandboxPanel
                liveSim={liveSim}
                numberFormat={numberFormat}
                romPresets={level.romPresets}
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
