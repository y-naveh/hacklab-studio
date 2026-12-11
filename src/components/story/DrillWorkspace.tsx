import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Code2,
  Eye,
  Lightbulb,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Shuffle,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DrillCategory,
  DrillDifficulty,
  DrillDomain,
  DrillFieldSpec,
  DrillMode,
  DrillTablePart,
  HackLabDevPack,
  QuizDrill,
} from '../../core/devPack/schema';
import { StoredDrillProgress } from '../../core/devPack/storage';
import {
  ChoicePartGradeResult,
  DrillAnswersMap,
  DrillGradeResult,
  FieldsPartGradeResult,
  gradeDrill,
  TablePartGradeResult,
} from '../../core/drills/grader';

interface DrillWorkspaceProps {
  domain: DrillDomain;
  mode?: DrillMode;
  pack: HackLabDevPack;
  drills: QuizDrill[];
  drillProgress: Record<string, StoredDrillProgress>;
  onSaveDrillProgress: (drillId: string, next: StoredDrillProgress) => Promise<void>;
  onOpenWritingLevel?: (levelId: string) => void;
}

interface SessionDrillDraftState {
  selectedDrillId: string | null;
  answersByDrill: Record<string, DrillAnswersMap>;
}

const sessionDraftCache = new Map<string, SessionDrillDraftState>();

const HDL_CATEGORIES: Array<{ id: DrillCategory; label: string }> = [
  { id: 'truth-table', label: 'Truth Table' },
  { id: 'clock-trace', label: 'Clock Trace' },
  { id: 'boolean-hdl', label: 'Boolean ↔ HDL' },
  { id: 'analysis', label: 'Analysis' },
];

const ASM_CATEGORIES: Array<{ id: DrillCategory; label: string }> = [
  { id: 'exec-trace', label: 'Exec Trace' },
  { id: 'pseudocode-asm', label: 'Pseudo → ASM' },
  { id: 'what-if', label: 'What-If' },
  { id: 'symbols-binary', label: 'Symbols & Binary' },
];

const CATEGORY_LABEL_MAP: Record<DrillCategory, string> = {
  'truth-table': 'Truth Table',
  'clock-trace': 'Clock Trace',
  'boolean-hdl': 'Boolean ↔ HDL',
  analysis: 'Analysis',
  'exec-trace': 'Exec Trace',
  'pseudocode-asm': 'Pseudo → ASM',
  'what-if': 'What-If',
  'symbols-binary': 'Symbols & Binary',
};

const DIFFICULTY_STYLES: Record<DrillDifficulty, { label: string; cls: string }> = {
  basic: {
    label: 'Basic',
    cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  exam: {
    label: 'Exam',
    cls: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
  tricky: {
    label: 'Tricky',
    cls: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
  },
};

function isBinaryEditableColumn(part: DrillTablePart, colKey: string): boolean {
  let sawValue = false;
  for (const row of part.expected) {
    if (!(colKey in row)) continue;
    const s = String(row[colKey]).trim();
    if (s !== '0' && s !== '1') return false;
    sawValue = true;
  }
  return sawValue;
}

function getFieldSyntaxHint(spec: DrillFieldSpec): string {
  switch (spec.validator) {
    case 'boolean': {
      const varsSuffix =
        spec.vars && spec.vars.length > 0 ? ` · Vars: ${spec.vars.join(', ')}` : '';
      return `Supports !, ~, ', &, *, |, +, ^${varsSuffix}`;
    }
    case 'int':
      return 'Integer (decimal, 0x hex, or 0b binary)';
    case 'bit':
      return 'Single bit: 0 or 1';
    case 'asm-instruction':
      return 'Single Hack ASM instruction (whitespace normalized)';
    case 'text-exact':
      return 'Exact value';
  }
}

function createEmptyAnswers(drill: QuizDrill): DrillAnswersMap {
  const map: DrillAnswersMap = {};
  for (const part of drill.parts) {
    if (part.kind === 'table') {
      map[part.id] = {
        kind: 'table',
        rows: part.rows.map(() => ({})),
      };
    } else if (part.kind === 'fields') {
      const values: Record<string, string> = {};
      for (const f of part.fields) values[f.key] = '';
      map[part.id] = { kind: 'fields', values };
    } else {
      map[part.id] = { kind: 'choice', selectedOptionId: null };
    }
  }
  return map;
}

function createSolutionAnswers(drill: QuizDrill): DrillAnswersMap {
  const map: DrillAnswersMap = {};
  for (const part of drill.parts) {
    if (part.kind === 'table') {
      const editableKeys = new Set(part.columns.filter((c) => c.editable).map((c) => c.key));
      map[part.id] = {
        kind: 'table',
        rows: part.expected.map((expRow) => {
          const r: Record<string, string> = {};
          for (const k of editableKeys) {
            if (k in expRow) r[k] = String(expRow[k]);
          }
          return r;
        }),
      };
    } else if (part.kind === 'fields') {
      const values: Record<string, string> = {};
      for (const f of part.fields) values[f.key] = String(f.expected);
      map[part.id] = { kind: 'fields', values };
    } else {
      map[part.id] = { kind: 'choice', selectedOptionId: part.correctOptionId };
    }
  }
  return map;
}

export function DrillWorkspace({
  domain,
  mode,
  pack,
  drills,
  drillProgress,
  onSaveDrillProgress,
  onOpenWritingLevel,
}: DrillWorkspaceProps) {
  const sessionKey = `${pack.packId}:${domain}:${mode ?? 'all'}`;
  const cachedSession = sessionDraftCache.get(sessionKey);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<'all' | DrillCategory>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | DrillDifficulty>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unsolved' | 'solved'>('all');
  const [selectedDrillId, setSelectedDrillId] = useState<string | null>(() => {
    const cachedId = cachedSession?.selectedDrillId;
    if (cachedId && drills.some((d) => d.id === cachedId)) return cachedId;
    return drills[0]?.id ?? null;
  });

  const [answersByDrill, setAnswersByDrill] = useState<Record<string, DrillAnswersMap>>(
    () => cachedSession?.answersByDrill ?? {}
  );
  const [gradeResult, setGradeResult] = useState<DrillGradeResult | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [solutionRevealed, setSolutionRevealed] = useState(false);

  const tableCellRefs = useRef<Map<string, HTMLElement>>(new Map());
  const categories = domain === 'hdl' ? HDL_CATEGORIES : ASM_CATEGORIES;
  const presentCategories = useMemo(
    () => categories.filter((cat) => drills.some((d) => d.category === cat.id)),
    [categories, drills]
  );

  const drillSignature = useMemo(() => drills.map((d) => d.id).join('|'), [drills]);

  // Hydrate or reset cleanly when switching domain, mode, or loaded drill set
  useEffect(() => {
    const saved = sessionDraftCache.get(sessionKey);
    const nextSelected =
      saved?.selectedDrillId && drills.some((d) => d.id === saved.selectedDrillId)
        ? saved.selectedDrillId
        : drills[0]?.id ?? null;
    setCategoryFilter('all');
    setDifficultyFilter('all');
    setStatusFilter('all');
    setSelectedDrillId(nextSelected);
    setAnswersByDrill(saved?.answersByDrill ?? {});
    setGradeResult(null);
    setShowHint(false);
    setSolutionRevealed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, drillSignature]);

  // Keep session draft cache synchronized so switching Story Mode tabs preserves in-progress work
  useEffect(() => {
    sessionDraftCache.set(sessionKey, {
      selectedDrillId,
      answersByDrill,
    });
  }, [sessionKey, selectedDrillId, answersByDrill]);

  const filteredDrills = useMemo(() => {
    return drills.filter((d) => {
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (difficultyFilter !== 'all' && d.difficulty !== difficultyFilter) return false;
      const isSolved = Boolean(drillProgress[d.id]?.solved);
      if (statusFilter === 'solved' && !isSolved) return false;
      if (statusFilter === 'unsolved' && isSolved) return false;
      return true;
    });
  }, [drills, categoryFilter, difficultyFilter, statusFilter, drillProgress]);

  const activeDrill = useMemo(() => {
    if (selectedDrillId) {
      const exact = drills.find((d) => d.id === selectedDrillId);
      if (exact) return exact;
    }
    return filteredDrills[0] ?? drills[0] ?? null;
  }, [selectedDrillId, drills, filteredDrills]);

  // Keep local UI feedback clean when switching drills
  const selectDrill = useCallback((drillId: string) => {
    setSelectedDrillId(drillId);
    setGradeResult(null);
    setShowHint(false);
    setSolutionRevealed(false);
  }, []);

  const currentAnswers = useMemo<DrillAnswersMap>(() => {
    if (!activeDrill) return {};
    return answersByDrill[activeDrill.id] ?? createEmptyAnswers(activeDrill);
  }, [activeDrill, answersByDrill]);

  const updateDrillAnswers = useCallback(
    (updater: (prev: DrillAnswersMap) => DrillAnswersMap) => {
      if (!activeDrill) return;
      setAnswersByDrill((prevAll) => {
        const cur = prevAll[activeDrill.id] ?? createEmptyAnswers(activeDrill);
        return { ...prevAll, [activeDrill.id]: updater(cur) };
      });
      setGradeResult(null);
    },
    [activeDrill]
  );

  const handleCheck = useCallback(() => {
    if (!activeDrill) return;
    const res = gradeDrill(activeDrill, currentAnswers);
    setGradeResult(res);

    const prevProg = drillProgress[activeDrill.id];
    const nextAttempts = (prevProg?.attempts ?? 0) + 1;
    const solvedNow = Boolean(prevProg?.solved || res.allPassed);
    const solvedAt = res.allPassed
      ? prevProg?.solvedAt ?? new Date().toISOString()
      : prevProg?.solvedAt;

    void onSaveDrillProgress(activeDrill.id, {
      solved: solvedNow,
      attempts: nextAttempts,
      ...(solvedAt ? { solvedAt } : {}),
    });

    if (res.allPassed) {
      setSolutionRevealed(true);
    }
  }, [activeDrill, currentAnswers, drillProgress, onSaveDrillProgress]);

  // Support Ctrl/Cmd + Enter to check answer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.code === 'Enter')) {
        e.preventDefault();
        handleCheck();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCheck]);

  const handleRevealSolution = () => {
    if (!activeDrill) return;
    setSolutionRevealed(true);
    // Grade current answers first if not yet graded so user sees what they got right vs wrong
    if (!gradeResult) {
      setGradeResult(gradeDrill(activeDrill, currentAnswers));
    }
  };

  const handleFillSolution = () => {
    if (!activeDrill) return;
    const sol = createSolutionAnswers(activeDrill);
    setAnswersByDrill((prev) => ({ ...prev, [activeDrill.id]: sol }));
    setGradeResult(gradeDrill(activeDrill, sol));
    setSolutionRevealed(true);
  };

  const handleResetDrill = () => {
    if (!activeDrill) return;
    setAnswersByDrill((prev) => ({
      ...prev,
      [activeDrill.id]: createEmptyAnswers(activeDrill),
    }));
    setGradeResult(null);
    setShowHint(false);
    setSolutionRevealed(false);
  };

  const handleRandomUnsolved = () => {
    const pool = filteredDrills.filter((d) => !drillProgress[d.id]?.solved);
    const candidates =
      pool.length > 0
        ? pool
        : drills.filter((d) => !drillProgress[d.id]?.solved);
    const list = candidates.length > 0 ? candidates : filteredDrills.length > 0 ? filteredDrills : drills;
    if (list.length === 0) return;
    const others = list.length > 1 && activeDrill ? list.filter((d) => d.id !== activeDrill.id) : list;
    const pick = others[Math.floor(Math.random() * others.length)];
    selectDrill(pick.id);
  };

  const activeIndexInFiltered = activeDrill
    ? filteredDrills.findIndex((d) => d.id === activeDrill.id)
    : -1;

  const handleNextQuestion = () => {
    const list = filteredDrills.length > 0 ? filteredDrills : drills;
    if (list.length === 0) return;
    const idx = activeDrill ? list.findIndex((d) => d.id === activeDrill.id) : -1;
    const next = list[(idx + 1) % list.length];
    selectDrill(next.id);
  };

  const totalSolved = useMemo(
    () => drills.filter((d) => drillProgress[d.id]?.solved).length,
    [drills, drillProgress]
  );

  const matchingWritingLevelExists = useMemo(() => {
    if (!activeDrill?.relatedWritingLevelId) return false;
    const levels = domain === 'hdl' ? pack.hdl?.levels : pack.asm?.levels;
    return Boolean(levels?.some((l) => l.id === activeDrill.relatedWritingLevelId));
  }, [activeDrill, domain, pack]);

  const focusNextTableCell = (part: DrillTablePart, rowIdx: number, colKey: string) => {
    const editableCols = part.columns.filter((c) => c.editable).map((c) => c.key);
    const orderedKeys: string[] = [];
    for (let r = 0; r < part.rows.length; r++) {
      for (const ck of editableCols) {
        if (ck in (part.expected[r] ?? {})) {
          orderedKeys.push(`${part.id}:${r}:${ck}`);
        }
      }
    }
    const curKey = `${part.id}:${rowIdx}:${colKey}`;
    const curIdx = orderedKeys.indexOf(curKey);
    if (curIdx !== -1 && curIdx + 1 < orderedKeys.length) {
      const nextEl = tableCellRefs.current.get(orderedKeys[curIdx + 1]);
      nextEl?.focus();
    }
  };

  const modeHeading =
    mode === 'trace'
      ? `${domain.toUpperCase()} Trace Drills`
      : mode === 'translate'
        ? `${domain.toUpperCase()} Reverse & Quick Drills`
        : `${domain.toUpperCase()} Trace & Translate`;

  if (drills.length === 0) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-950 p-6">
        <div className="max-w-md space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <BookOpen className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-slate-100">No {modeHeading} Loaded</h2>
          <p className="text-xs leading-relaxed text-slate-400">
            The currently loaded <code className="font-mono-code text-slate-200">.dev</code> pack
            does not include {modeHeading.toLowerCase()} yet. Import an updated{' '}
            <code className="font-mono-code text-slate-200">.dev</code> pack in{' '}
            <strong className="text-slate-200">Settings</strong> to unlock interactive trace tables,
            Boolean equivalence checks, and exam drills.
          </p>
        </div>
      </div>
    );
  }

  const solvedPct = Math.round((totalSolved / Math.max(1, drills.length)) * 100);
  const accentText = domain === 'hdl' ? 'text-emerald-300' : 'text-sky-300';
  const accentBar = domain === 'hdl' ? 'bg-emerald-500' : 'bg-sky-500';
  const accentActiveBtn =
    domain === 'hdl'
      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
      : 'border-sky-500/50 bg-sky-500/15 text-sky-200';

  return (
    <div className="flex h-full min-h-0 bg-slate-950 text-slate-100">
      {/* Collapsible Left Drill List Sidebar */}
      {sidebarOpen ? (
        <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/55 lg:w-80">
          {/* Progress Header */}
          <div className="space-y-2.5 border-b border-slate-800 p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-100">{modeHeading}</div>
                <div className="text-[11px] text-slate-400">
                  Solved <span className={`font-mono-code font-semibold ${accentText}`}>{totalSolved}</span> /{' '}
                  {drills.length} ({solvedPct}%)
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleRandomUnsolved}
                  title="Jump to a random unsolved drill"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-500/50 hover:bg-slate-700"
                >
                  <Shuffle className="h-3 w-3 text-emerald-400" />
                  Random
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  title="Collapse drill list"
                  className="rounded-md border border-slate-700 bg-slate-800 p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${accentBar}`}
                style={{ width: `${solvedPct}%` }}
              />
            </div>

            {/* Category Filter Pills (shown only when 2+ categories exist in the current drill set) */}
            {presentCategories.length > 1 && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                    categoryFilter === 'all'
                      ? accentActiveBtn
                      : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All ({drills.length})
                </button>
                {presentCategories.map((cat) => {
                  const count = drills.filter((d) => d.category === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                        categoryFilter === cat.id
                          ? accentActiveBtn
                          : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {cat.label} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Difficulty + Status Filters */}
            <div className="flex items-center justify-between gap-1.5 text-[10px]">
              <div className="flex rounded-md border border-slate-800 bg-slate-950 p-0.5">
                {(['all', 'basic', 'exam', 'tricky'] as const).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => setDifficultyFilter(diff)}
                    className={`rounded px-1.5 py-0.5 font-medium capitalize transition ${
                      difficultyFilter === diff
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>
              <div className="flex rounded-md border border-slate-800 bg-slate-950 p-0.5">
                {(['all', 'unsolved', 'solved'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded px-1.5 py-0.5 font-medium capitalize transition ${
                      statusFilter === st
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st === 'unsolved' ? 'Todo' : st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Scrollable Drill Items */}
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {filteredDrills.length === 0 ? (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-center text-xs text-slate-500">
                No drills match the selected filters.
              </div>
            ) : (
              filteredDrills.map((d) => {
                const origIdx = drills.findIndex((x) => x.id === d.id);
                const isSelected = activeDrill?.id === d.id;
                const isSolved = Boolean(drillProgress[d.id]?.solved);
                const diffStyle = DIFFICULTY_STYLES[d.difficulty];

                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => selectDrill(d.id)}
                    className={`flex w-full flex-col gap-1.5 rounded-lg border p-2.5 text-left transition ${
                      isSelected
                        ? domain === 'hdl'
                          ? 'border-emerald-500/70 bg-emerald-500/10'
                          : 'border-sky-500/70 bg-sky-500/10'
                        : 'border-slate-800/90 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-900/90'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-1.5">
                        <span className="font-mono-code text-[11px] font-bold text-slate-500">
                          #{String(origIdx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {d.title}
                        </span>
                      </div>
                      {isSolved && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1.5 text-[10px]">
                      <span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-400">
                        {CATEGORY_LABEL_MAP[d.category]}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 font-medium ${diffStyle.cls}`}>
                        {diffStyle.label}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      ) : (
        <div className="flex w-10 shrink-0 flex-col items-center border-r border-slate-800 bg-slate-900/60 py-3">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            title="Show drill list"
            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
          <div className="mt-4 font-mono-code text-[10px] font-bold text-slate-400 [writing-mode:vertical-rl]">
            {totalSolved}/{drills.length} Drills
          </div>
        </div>
      )}

      {/* Main Drill Card Workspace */}
      <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        {activeDrill ? (
          <div className="mx-auto max-w-4xl space-y-5">
            {/* Drill Header Card */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-code text-xs font-bold text-slate-500">
                      #{String(drills.findIndex((d) => d.id === activeDrill.id) + 1).padStart(2, '0')}
                    </span>
                    <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200">
                      {CATEGORY_LABEL_MAP[activeDrill.category]}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                        DIFFICULTY_STYLES[activeDrill.difficulty].cls
                      }`}
                    >
                      {DIFFICULTY_STYLES[activeDrill.difficulty].label}
                    </span>
                    {drillProgress[activeDrill.id]?.solved && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> Solved
                      </span>
                    )}
                  </div>
                  <h2 className="text-base font-bold text-slate-100 sm:text-lg">
                    {activeDrill.title}
                  </h2>
                </div>

                {matchingWritingLevelExists &&
                  activeDrill.relatedWritingLevelId &&
                  onOpenWritingLevel && (
                    <button
                      type="button"
                      onClick={() => onOpenWritingLevel(activeDrill.relatedWritingLevelId!)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/45 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      Open Matching Coding Level
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
              </div>

              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
                {activeDrill.prompt}
              </p>

              {/* Formatted Line-Numbered Code / Pseudocode Block */}
              {activeDrill.codeBlock && (
                <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
                  <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-3 py-1.5 text-[11px]">
                    <span className="font-semibold text-slate-300">
                      {activeDrill.codeBlock.title ||
                        (activeDrill.codeBlock.language === 'hdl'
                          ? 'HDL Snippet'
                          : activeDrill.codeBlock.language === 'asm'
                            ? 'Hack ASM Snippet'
                            : 'Pseudocode')}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-slate-400 uppercase">
                      {activeDrill.codeBlock.language}
                    </span>
                  </div>
                  <div className="overflow-x-auto p-3 font-mono-code text-xs leading-relaxed">
                    <table className="w-full border-collapse">
                      <tbody>
                        {activeDrill.codeBlock.content.split(/\r?\n/).map((line, i) => (
                          <tr key={i} className="hover:bg-slate-900/50">
                            <td className="w-8 pr-3 text-right align-top text-[11px] text-slate-600 select-none">
                              {i + 1}
                            </td>
                            <td className="whitespace-pre text-slate-200">{line || ' '}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Structured Interactive Sub-Parts */}
            <div className="space-y-4">
              {activeDrill.parts.map((part, partIdx) => {
                const partAns = currentAnswers[part.id];
                const partGrade = gradeResult?.partResults[part.id];

                return (
                  <section
                    key={part.id}
                    className={`space-y-3 rounded-xl border p-4 transition-colors ${
                      partGrade
                        ? partGrade.passed
                          ? 'border-emerald-500/45 bg-emerald-500/5'
                          : 'border-rose-500/45 bg-rose-500/5'
                        : 'border-slate-800 bg-slate-900/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 font-mono-code text-[11px] font-bold text-slate-300">
                          {partIdx + 1}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-100">{part.label}</h3>
                      </div>
                      {partGrade && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            partGrade.passed
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                              : 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                          }`}
                        >
                          {partGrade.passed ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" /> Correct
                            </>
                          ) : partGrade.kind === 'table' ? (
                            <>
                              <XCircle className="h-3 w-3" /> {partGrade.passedCells}/
                              {partGrade.totalCells} cells
                            </>
                          ) : (
                            <>
                              <XCircle className="h-3 w-3" /> Needs review
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    {/* PART KIND 1: Interactive Truth Table / Clock-Cycle Trace Table */}
                    {part.kind === 'table' && (
                      <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950">
                        <table className="w-full border-collapse font-mono-code text-xs">
                          <thead>
                            <tr className="bg-slate-900 text-slate-300">
                              {part.columns.map((col) => (
                                <th
                                  key={col.key}
                                  style={col.width ? { width: col.width } : undefined}
                                  className={`border-b border-slate-800 px-3 py-2 text-center font-semibold ${
                                    col.editable ? 'bg-slate-900 text-emerald-300' : 'text-slate-400'
                                  }`}
                                >
                                  {col.header}
                                  {col.editable && (
                                    <span className="ml-1 text-[10px] font-normal text-emerald-500/80">
                                      ✎
                                    </span>
                                  )}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {part.rows.map((row, rowIdx) => {
                              const tableAns =
                                partAns?.kind === 'table' ? partAns.rows[rowIdx] ?? {} : {};
                              const tableGrade =
                                partGrade?.kind === 'table'
                                  ? (partGrade as TablePartGradeResult).rows[rowIdx]
                                  : undefined;

                              return (
                                <tr
                                  key={rowIdx}
                                  className="border-b border-slate-800/70 last:border-b-0 hover:bg-slate-900/40"
                                >
                                  {part.columns.map((col) => {
                                    const expRow = part.expected[rowIdx] ?? {};
                                    const isEditableCell = Boolean(col.editable && col.key in expRow);
                                    if (!isEditableCell) {
                                      const val = row[col.key];
                                      return (
                                        <td
                                          key={col.key}
                                          className="px-3 py-2 text-center text-slate-300"
                                        >
                                          {val !== undefined ? String(val) : '—'}
                                        </td>
                                      );
                                    }

                                    const isBitCol = isBinaryEditableColumn(part, col.key);
                                    const userVal = tableAns[col.key] ?? '';
                                    const cellGrade = tableGrade?.[col.key];
                                    const expStr = String(expRow[col.key]);
                                    const cellRefKey = `${part.id}:${rowIdx}:${col.key}`;

                                    const setCellVal = (nextVal: string) => {
                                      updateDrillAnswers((prev) => {
                                        const curPart = prev[part.id];
                                        const curRows =
                                          curPart?.kind === 'table'
                                            ? curPart.rows.map((r) => ({ ...r }))
                                            : part.rows.map(() => ({}));
                                        curRows[rowIdx] = { ...curRows[rowIdx], [col.key]: nextVal };
                                        return {
                                          ...prev,
                                          [part.id]: { kind: 'table', rows: curRows },
                                        };
                                      });
                                    };

                                    const stateClasses = cellGrade
                                      ? cellGrade.passed
                                        ? 'border-emerald-500/80 bg-emerald-500/15 text-emerald-200'
                                        : 'border-rose-500/80 bg-rose-500/15 text-rose-200'
                                      : 'border-slate-700 bg-slate-900 text-slate-100 hover:border-slate-500 focus:border-emerald-400';

                                    return (
                                      <td key={col.key} className="px-2 py-1.5 text-center">
                                        <div className="inline-flex flex-col items-center gap-0.5">
                                          {isBitCol ? (
                                            <button
                                              ref={(el) => {
                                                if (el) tableCellRefs.current.set(cellRefKey, el);
                                                else tableCellRefs.current.delete(cellRefKey);
                                              }}
                                              type="button"
                                              aria-label={`Row ${rowIdx + 1} ${col.header}`}
                                              title="Click to cycle — → 0 → 1, or type 0 / 1"
                                              onClick={() => {
                                                const next =
                                                  userVal === ''
                                                    ? '0'
                                                    : userVal === '0'
                                                      ? '1'
                                                      : '';
                                                setCellVal(next);
                                              }}
                                              onKeyDown={(e) => {
                                                if (e.key === '0' || e.key === '1') {
                                                  e.preventDefault();
                                                  setCellVal(e.key);
                                                  focusNextTableCell(part, rowIdx, col.key);
                                                } else if (
                                                  e.key === 'Backspace' ||
                                                  e.key === 'Delete'
                                                ) {
                                                  e.preventDefault();
                                                  setCellVal('');
                                                } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                                                  e.preventDefault();
                                                  focusNextTableCell(part, rowIdx, col.key);
                                                }
                                              }}
                                              className={`h-8 w-12 rounded-md border text-sm font-bold transition focus:ring-2 focus:ring-emerald-500/40 focus:outline-none ${stateClasses}`}
                                            >
                                              {userVal === '' ? (
                                                <span className="text-slate-600">—</span>
                                              ) : (
                                                userVal
                                              )}
                                            </button>
                                          ) : (
                                            <input
                                              ref={(el) => {
                                                if (el) tableCellRefs.current.set(cellRefKey, el);
                                                else tableCellRefs.current.delete(cellRefKey);
                                              }}
                                              type="text"
                                              aria-label={`Row ${rowIdx + 1} ${col.header}`}
                                              value={userVal}
                                              placeholder="?"
                                              onChange={(e) => setCellVal(e.target.value)}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                                                  e.preventDefault();
                                                  focusNextTableCell(part, rowIdx, col.key);
                                                }
                                              }}
                                              className={`h-8 w-20 rounded-md border px-2 text-center font-mono-code text-xs font-semibold transition focus:ring-2 focus:ring-emerald-500/40 focus:outline-none ${stateClasses}`}
                                            />
                                          )}

                                          {solutionRevealed && (!cellGrade || !cellGrade.passed) && (
                                            <span className="text-[10px] font-semibold text-emerald-400">
                                              → {expStr}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* PART KIND 2: Typed Fields (int, bit, boolean equivalence, ASM instruction, text) */}
                    {part.kind === 'fields' && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {part.fields.map((spec) => {
                          const vals = partAns?.kind === 'fields' ? partAns.values : {};
                          const val = vals[spec.key] ?? '';
                          const fieldGrade =
                            partGrade?.kind === 'fields'
                              ? (partGrade as FieldsPartGradeResult).fields[spec.key]
                              : undefined;
                          const isWide =
                            spec.validator === 'boolean' ||
                            spec.validator === 'asm-instruction' ||
                            part.fields.length === 1;

                          return (
                            <div
                              key={spec.key}
                              className={`space-y-1 ${isWide ? 'sm:col-span-2' : ''}`}
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                <label className="text-xs font-semibold text-slate-200">
                                  {spec.label}
                                </label>
                                <span className="text-[10px] text-slate-500">
                                  {getFieldSyntaxHint(spec)}
                                </span>
                              </div>
                              <div className="relative">
                                <input
                                  type="text"
                                  value={val}
                                  placeholder={spec.placeholder ?? 'Enter answer...'}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    updateDrillAnswers((prev) => {
                                      const curPart = prev[part.id];
                                      const curVals =
                                        curPart?.kind === 'fields' ? { ...curPart.values } : {};
                                      curVals[spec.key] = nextVal;
                                      return {
                                        ...prev,
                                        [part.id]: { kind: 'fields', values: curVals },
                                      };
                                    });
                                  }}
                                  className={`w-full rounded-lg border bg-slate-950 px-3 py-2 pr-8 font-mono-code text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none ${
                                    fieldGrade
                                      ? fieldGrade.passed
                                        ? 'border-emerald-500/80 ring-1 ring-emerald-500/30'
                                        : 'border-rose-500/80 ring-1 ring-rose-500/30'
                                      : 'border-slate-700 focus:border-emerald-500'
                                  }`}
                                />
                                {fieldGrade && (
                                  <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">
                                    {fieldGrade.passed ? (
                                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                    ) : (
                                      <XCircle className="h-4 w-4 text-rose-400" />
                                    )}
                                  </span>
                                )}
                              </div>
                              {fieldGrade && !fieldGrade.passed && fieldGrade.error && (
                                <div className="text-[11px] text-rose-300">{fieldGrade.error}</div>
                              )}
                              {solutionRevealed && (!fieldGrade || !fieldGrade.passed) && (
                                <div className="inline-flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono-code text-[11px] text-emerald-300">
                                  Expected: <strong>{String(spec.expected)}</strong>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* PART KIND 3: Conceptual / Translation Multiple Choice */}
                    {part.kind === 'choice' && (
                      <div className="space-y-2">
                        {part.options.map((opt, optIdx) => {
                          const selectedId =
                            partAns?.kind === 'choice' ? partAns.selectedOptionId : null;
                          const isSelected = selectedId === opt.id;
                          const choiceGrade =
                            partGrade?.kind === 'choice'
                              ? (partGrade as ChoicePartGradeResult)
                              : undefined;
                          const isCorrectOption = opt.id === part.correctOptionId;

                          let cardStyle =
                            'border-slate-800 bg-slate-950/75 hover:border-slate-600 text-slate-200';
                          if (choiceGrade) {
                            if (isSelected && choiceGrade.passed) {
                              cardStyle =
                                'border-emerald-500/80 bg-emerald-500/15 text-emerald-100';
                            } else if (isSelected && !choiceGrade.passed) {
                              cardStyle = 'border-rose-500/80 bg-rose-500/15 text-rose-100';
                            } else if (solutionRevealed && isCorrectOption) {
                              cardStyle =
                                'border-emerald-500/70 bg-emerald-500/10 text-emerald-100';
                            }
                          } else if (solutionRevealed && isCorrectOption) {
                            cardStyle =
                              'border-emerald-500/70 bg-emerald-500/10 text-emerald-100';
                          } else if (isSelected) {
                            cardStyle =
                              domain === 'hdl'
                                ? 'border-emerald-500/80 bg-emerald-500/15 text-white'
                                : 'border-sky-500/80 bg-sky-500/15 text-white';
                          }

                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                updateDrillAnswers((prev) => ({
                                  ...prev,
                                  [part.id]: { kind: 'choice', selectedOptionId: opt.id },
                                }));
                              }}
                              className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition ${cardStyle}`}
                            >
                              <span
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border font-mono-code text-[11px] font-bold ${
                                  isSelected
                                    ? 'border-current bg-white/10'
                                    : 'border-slate-700 bg-slate-900 text-slate-400'
                                }`}
                              >
                                {String.fromCharCode(65 + optIdx)}
                              </span>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs leading-relaxed">
                                  <span>{opt.text}</span>
                                  {solutionRevealed && isCorrectOption && (
                                    <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                      Correct
                                    </span>
                                  )}
                                </div>
                                {opt.code && (
                                  <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-950/90 px-2.5 py-1.5 font-mono-code text-[11px] text-slate-200">
                                    {opt.code}
                                  </pre>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCheck}
                  title="Check all parts (Ctrl+Enter)"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Check Answer
                </button>

                {activeDrill.hint && (
                  <button
                    type="button"
                    onClick={() => setShowHint((h) => !h)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      showHint
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                    {showHint ? 'Hide Hint' : 'Hint'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={solutionRevealed ? handleFillSolution : handleRevealSolution}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:border-sky-500/50 hover:bg-slate-700"
                >
                  <Eye className="h-3.5 w-3.5 text-sky-400" />
                  {solutionRevealed ? 'Fill Expected Answers' : 'Reveal Solution'}
                </button>

                <button
                  type="button"
                  onClick={handleResetDrill}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>

              <button
                type="button"
                onClick={handleNextQuestion}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-emerald-500/60 hover:bg-slate-700"
              >
                Next Question
                {filteredDrills.length > 0 && activeIndexInFiltered !== -1 && (
                  <span className="font-mono-code text-[10px] text-slate-400">
                    ({activeIndexInFiltered + 1}/{filteredDrills.length})
                  </span>
                )}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Grade Summary Banner */}
            {gradeResult && (
              <div
                className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs ${
                  gradeResult.allPassed
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                    : 'border-rose-500/45 bg-rose-500/10 text-rose-100'
                }`}
              >
                {gradeResult.allPassed ? (
                  <>
                    <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="font-semibold">
                      All {gradeResult.totalParts} part{gradeResult.totalParts === 1 ? '' : 's'}{' '}
                      correct! Progress saved locally.
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>
                      Passed <strong>{gradeResult.passedParts}</strong> / {gradeResult.totalParts}{' '}
                      part{gradeResult.totalParts === 1 ? '' : 's'}. Review highlighted items and
                      try again, or click <strong>Reveal Solution</strong>.
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Optional Hint Box */}
            {showHint && activeDrill.hint && (
              <div className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
                <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                  <Lightbulb className="h-4 w-4" />
                  Hint
                </div>
                <p className="whitespace-pre-line leading-relaxed">{activeDrill.hint}</p>
              </div>
            )}

            {/* Worked Step-by-Step Explanation (shown after passing or Reveal Solution) */}
            {solutionRevealed && activeDrill.explanation && (
              <div className="space-y-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 p-4 text-xs text-slate-100">
                <div className="flex items-center gap-1.5 font-semibold text-sky-300">
                  <BookOpen className="h-4 w-4" />
                  Worked Explanation
                </div>
                <p className="whitespace-pre-line leading-relaxed text-slate-200">
                  {activeDrill.explanation}
                </p>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
