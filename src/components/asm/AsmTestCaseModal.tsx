import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ExecutionMode } from '../../core/asm/runner';
import {
  createTestId,
  parseMemoryValueInput,
  RamMap,
  resolveAddressTarget,
  TestCase,
  TestStep,
} from '../../core/asm/testParser';

interface KeyValRow {
  key: string;
  val: string;
}

interface PhaseDraft {
  cycles: string;
  inRows: KeyValRow[];
  expectRows: KeyValRow[];
}

function mapToRows(map?: RamMap): KeyValRow[] {
  if (!map) return [];
  return Object.entries(map).map(([k, v]) => ({
    key: k,
    val: Array.isArray(v) ? `[${v.join(', ')}]` : String(v),
  }));
}

function rowsToMap(
  rows: KeyValRow[],
  label: string,
  errors: string[]
): RamMap {
  const out: RamMap = {};
  for (const row of rows) {
    const k = row.key.trim();
    const v = row.val.trim();
    if (!k && !v) continue;
    const target = resolveAddressTarget(k);
    if (!target.ok) {
      errors.push(`${label}: ${target.error}`);
      continue;
    }
    const parsed = parseMemoryValueInput(v);
    if (!parsed.ok) {
      errors.push(`${label} (${target.canonicalKey}): ${parsed.error}`);
      continue;
    }
    if (target.endAddress !== undefined && Array.isArray(parsed.value)) {
      errors.push(`${label} (${target.canonicalKey}): Range target expects a single integer.`);
      continue;
    }
    out[target.canonicalKey] = parsed.value;
  }
  return out;
}

interface AsmTestCaseModalProps {
  initialTest: TestCase | null;
  onSave: (tc: TestCase) => void;
  onClose: () => void;
}

export function AsmTestCaseModal({ initialTest, onSave, onClose }: AsmTestCaseModalProps) {
  const initialMode: ExecutionMode =
    initialTest?.steps && initialTest.steps.length > 0
      ? 'steps'
      : initialTest?.runCycles !== undefined
        ? 'timed'
        : 'halt';

  const [name, setName] = useState(initialTest?.name ?? '');
  const [mode, setMode] = useState<ExecutionMode>(initialMode);
  const [maxCycles, setMaxCycles] = useState(
    initialTest?.maxCycles !== undefined ? String(initialTest.maxCycles) : ''
  );
  const [runCycles, setRunCycles] = useState(
    initialTest?.runCycles !== undefined ? String(initialTest.runCycles) : '10000'
  );
  const [inRows, setInRows] = useState<KeyValRow[]>(() => {
    const r = mapToRows(initialTest?.in);
    return r.length > 0 ? r : [{ key: 'R0', val: '0' }];
  });
  const [expectRows, setExpectRows] = useState<KeyValRow[]>(() => {
    const r = mapToRows(initialTest?.expect);
    return r.length > 0 ? r : [{ key: 'R1', val: '0' }];
  });
  const [phases, setPhases] = useState<PhaseDraft[]>(() => {
    if (initialTest?.steps && initialTest.steps.length > 0) {
      return initialTest.steps.map((s) => ({
        cycles: String(s.cycles),
        inRows: mapToRows(s.in),
        expectRows: mapToRows(s.expect),
      }));
    }
    return [
      {
        cycles: '20000',
        inRows: [{ key: 'KBD', val: '65' }],
        expectRows: [{ key: 'RAM[16384..16399]', val: '-1' }],
      },
      {
        cycles: '20000',
        inRows: [{ key: 'KBD', val: '0' }],
        expectRows: [{ key: 'RAM[16384..16399]', val: '0' }],
      },
    ];
  });
  const [errors, setErrors] = useState<string[]>([]);

  const handleSave = () => {
    const errs: string[] = [];
    const inMap = rowsToMap(inRows, 'IN', errs);

    let expectMap: RamMap = {};
    let parsedMax: number | undefined;
    let parsedRun: number | undefined;
    let parsedSteps: TestStep[] | undefined;

    if (mode === 'halt') {
      expectMap = rowsToMap(expectRows, 'EXPECT', errs);
      if (maxCycles.trim()) {
        const n = Number(maxCycles.trim());
        if (!Number.isInteger(n) || n < 1) errs.push('MAX_CYCLES must be a positive integer.');
        else parsedMax = n;
      }
    } else if (mode === 'timed') {
      expectMap = rowsToMap(expectRows, 'EXPECT', errs);
      const n = Number(runCycles.trim());
      if (!Number.isInteger(n) || n < 1) errs.push('RUN_CYCLES must be a positive integer.');
      else parsedRun = n;
    } else {
      if (phases.length === 0) {
        errs.push('Add at least one STEP phase.');
      } else {
        parsedSteps = [];
        for (let i = 0; i < phases.length; i++) {
          const ph = phases[i];
          const cyc = Number(ph.cycles.trim());
          if (!Number.isInteger(cyc) || cyc < 1) {
            errs.push(`Step ${i + 1}: cycles must be a positive integer.`);
            continue;
          }
          const sIn = rowsToMap(ph.inRows, `Step ${i + 1} IN`, errs);
          const sExp = rowsToMap(ph.expectRows, `Step ${i + 1} EXPECT`, errs);
          parsedSteps.push({
            cycles: cyc,
            ...(Object.keys(sIn).length > 0 ? { in: sIn } : {}),
            ...(Object.keys(sExp).length > 0 ? { expect: sExp } : {}),
          });
        }
      }
    }

    if (errs.length > 0) {
      setErrors(errs);
      return;
    }

    onSave({
      id: initialTest?.id ?? createTestId(),
      name: name.trim() || 'Untitled Test',
      in: inMap,
      expect: expectMap,
      ...(parsedMax !== undefined ? { maxCycles: parsedMax } : {}),
      ...(parsedRun !== undefined ? { runCycles: parsedRun } : {}),
      ...(parsedSteps !== undefined ? { steps: parsedSteps } : {}),
    });
  };

  const renderRows = (
    rows: KeyValRow[],
    setRows: (next: KeyValRow[]) => void,
    placeholderVal: string
  ) => (
    <div className="space-y-1.5">
      {rows.map((row, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="text"
            value={row.key}
            onChange={(e) => {
              const next = [...rows];
              next[idx] = { ...row, key: e.target.value };
              setRows(next);
            }}
            placeholder="R0, KBD, RAM[100], RAM[16384..24575]"
            className="w-48 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
          />
          <span className="text-slate-500">=</span>
          <input
            type="text"
            value={row.val}
            onChange={(e) => {
              const next = [...rows];
              next[idx] = { ...row, val: e.target.value };
              setRows(next);
            }}
            placeholder={placeholderVal}
            className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setRows(rows.filter((_, i) => i !== idx))}
            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => setRows([...rows, { key: '', val: '' }])}
        className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
      >
        <Plus className="h-3 w-3" /> Add entry
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            {initialTest ? 'Edit ASM Test Case' : 'Add ASM Test Case'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-slate-300">Test Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Positive array count"
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-300">Execution Mode</label>
              <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                {(
                  [
                    ['halt', 'Halt Loop'],
                    ['timed', 'Timed Run'],
                    ['steps', 'Multi-Step I/O'],
                  ] as Array<[ExecutionMode, string]>
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      mode === m
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {mode === 'halt' && (
            <div>
              <label className="mb-1 block font-medium text-slate-300">
                Max Cycles Override (optional)
              </label>
              <input
                type="text"
                value={maxCycles}
                onChange={(e) => setMaxCycles(e.target.value)}
                placeholder="Default suite MAX_CYCLES (100000)"
                className="w-60 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-code text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          {mode === 'timed' && (
            <div>
              <label className="mb-1 block font-medium text-slate-300">
                RUN_CYCLES (cycles to execute before checking EXPECT)
              </label>
              <input
                type="text"
                value={runCycles}
                onChange={(e) => setRunCycles(e.target.value)}
                className="w-60 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono-code text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block font-medium text-slate-300">
              {mode === 'steps' ? 'Initial RAM Setup (before Step 1)' : 'IN (Initial RAM & Registers)'}
            </label>
            {renderRows(inRows, setInRows, 'e.g. 5 or [1, 2, -3]')}
          </div>

          {mode !== 'steps' ? (
            <div>
              <label className="mb-1.5 block font-medium text-slate-300">
                EXPECT (Final RAM &amp; Register Assertions)
              </label>
              {renderRows(expectRows, setExpectRows, 'e.g. 42 or -1')}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-300">
                  Continuous I/O Phases (RAM/A/D/PC preserved between steps)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setPhases([...phases, { cycles: '10000', inRows: [], expectRows: [] }])
                  }
                  className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25"
                >
                  <Plus className="h-3 w-3" /> Add Phase
                </button>
              </div>
              {phases.map((ph, pIdx) => (
                <div
                  key={pIdx}
                  className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sky-300">Step {pIdx + 1}</span>
                      <span className="text-slate-500">Cycles:</span>
                      <input
                        type="text"
                        value={ph.cycles}
                        onChange={(e) => {
                          const next = [...phases];
                          next[pIdx] = { ...ph, cycles: e.target.value };
                          setPhases(next);
                        }}
                        className="w-28 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono-code text-slate-100"
                      />
                    </div>
                    {phases.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPhases(phases.filter((_, i) => i !== pIdx))}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] text-slate-400">Patch IN:</div>
                    {renderRows(
                      ph.inRows,
                      (r) => {
                        const next = [...phases];
                        next[pIdx] = { ...ph, inRows: r };
                        setPhases(next);
                      },
                      'e.g. 130'
                    )}
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] text-slate-400">Check EXPECT:</div>
                    {renderRows(
                      ph.expectRows,
                      (r) => {
                        const next = [...phases];
                        next[pIdx] = { ...ph, expectRows: r };
                        setPhases(next);
                      },
                      'e.g. -1'
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {errors.length > 0 && (
            <div className="space-y-1 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-200">
              {errors.map((e, i) => (
                <div key={i}>• {e}</div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            Save Test
          </button>
        </div>
      </div>
    </div>
  );
}
