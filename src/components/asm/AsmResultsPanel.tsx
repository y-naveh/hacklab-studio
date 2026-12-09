import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Gauge,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { AssemblyError } from '../../core/asm/assembler';
import { EfficiencyReport } from '../../core/asm/efficiency';
import { DiffRow, ScreenDiffData, SuiteRunResult, TestCaseResult } from '../../core/asm/runner';
import { AsmTstRunResult } from '../../core/asm/tstRunner';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import { PackMedalDef, getPackMedal } from '../../core/devPack/schema';
import { NumberFormat } from '../../core/hdl/types';
import { MedalBadge } from '../shared/MedalBadge';
import { ScreenCanvas } from '../shared/ScreenCanvas';

function formatInt16(val: number, fmt: NumberFormat): string {
  const u16 = val & 0xffff;
  if (fmt === 'hex') return '0x' + u16.toString(16).toUpperCase().padStart(4, '0');
  if (fmt === 'bin') return u16.toString(2).padStart(16, '0');
  return String((u16 << 16) >> 16);
}

interface EfficiencyCardProps {
  report: EfficiencyReport;
  packMedals?: PackMedalDef[];
}

function EfficiencyCard({ report, packMedals }: EfficiencyCardProps) {
  const tierColor =
    report.score >= 90
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
      : report.score >= 75
        ? 'text-sky-300 border-sky-500/40 bg-sky-500/10'
        : report.score >= 60
          ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
          : 'text-rose-300 border-rose-500/40 bg-rose-500/10';

  const medal = packMedals ? getPackMedal(report.score, packMedals) : null;

  return (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/80 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-semibold text-slate-100">
            Efficiency Grader ({report.mode === 'calibrated' ? 'Calibrated' : 'Automatic'})
          </span>
        </div>
        <div className="flex items-center gap-2">
          {medal && <MedalBadge medal={medal} medals={packMedals} score={report.score} />}
          <span className={`rounded-full border px-2.5 py-0.5 font-mono-code text-xs font-bold ${tierColor}`}>
            {report.score}/100 · {report.tier}
          </span>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {report.metrics.map((m) => {
          const pct = m.maxScore > 0 ? Math.min(100, Math.round((m.score / m.maxScore) * 100)) : 100;
          return (
            <div key={m.id} className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-300">{m.label}</span>
                <span className="font-mono-code text-slate-200">
                  {m.score}/{m.maxScore}
                </span>
              </div>
              <div className="mb-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="text-[10px] text-slate-400">{m.detail}</div>
            </div>
          );
        })}
      </div>

      {report.tips.length > 0 && (
        <div className="space-y-1 border-t border-slate-800 pt-2">
          <div className="text-[11px] font-semibold text-slate-300">Optimization Tips</div>
          {report.tips.slice(0, 8).map((tip, idx) => (
            <div
              key={idx}
              className={`flex items-start gap-1.5 text-[11px] ${
                tip.severity === 'warning' ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{tip.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface AsmResultsPanelProps {
  assemblyErrors: AssemblyError[];
  suiteResult: SuiteRunResult | null;
  tstResult: AsmTstRunResult | null;
  numberFormat: NumberFormat;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  packMedals?: PackMedalDef[];
}

export function AsmResultsPanel({
  assemblyErrors,
  suiteResult,
  tstResult,
  numberFormat,
  onChangeNumberFormat,
  packMedals,
}: AsmResultsPanelProps) {
  const [filter, setFilter] = useState<'all' | 'failed' | 'passed'>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [tstView, setTstView] = useState<'table' | 'raw'>('table');
  const [activeScreenDiff, setActiveScreenDiff] = useState<ScreenDiffData | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (assemblyErrors.length > 0) {
    return (
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
          <XCircle className="h-4 w-4" />
          <span>Assembly Failed ({assemblyErrors.length} error{assemblyErrors.length === 1 ? '' : 's'})</span>
        </div>
        <div className="space-y-1.5">
          {assemblyErrors.map((err, idx) => (
            <div
              key={idx}
              className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono-code text-xs text-rose-200"
            >
              <span className="font-bold text-rose-400">Line {err.line}:</span> {err.message}
              {err.source && <div className="mt-0.5 text-[11px] text-slate-400">{err.source}</div>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Standard .tst + .cmp Result View
  if (tstResult) {
    return (
      <div className="space-y-3 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2">
          <div className="flex items-center gap-2">
            {tstResult.passed ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-400" />
            )}
            <span className="font-semibold text-slate-100">
              {tstResult.hasCmp
                ? `${tstResult.passedRows}/${tstResult.totalRows} rows matched`
                : `Generated ${tstResult.totalRows} output row(s)`}
            </span>
            <span className="font-mono-code text-slate-400">
              ({tstResult.totalCycles.toLocaleString()} cycles)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTstView('table')}
                className={`rounded px-2 py-0.5 ${
                  tstView === 'table' ? 'bg-slate-700 text-white' : 'text-slate-400'
                }`}
              >
                Diff Table
              </button>
              <button
                type="button"
                onClick={() => setTstView('raw')}
                className={`rounded px-2 py-0.5 ${
                  tstView === 'raw' ? 'bg-slate-700 text-white' : 'text-slate-400'
                }`}
              >
                Raw .out / .cmp
              </button>
            </div>
            {tstResult.outText && (
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(tstResult.outText, tstResult.outputFile || 'output.out')
                }
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-3 w-3" /> .out
              </button>
            )}
          </div>
        </div>

        {tstResult.parseErrors.length > 0 && (
          <div className="space-y-1 rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
            {tstResult.parseErrors.map((e, i) => (
              <div key={i}>• {e}</div>
            ))}
          </div>
        )}

        {tstResult.runtimeError && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
            {tstResult.runtimeError}
          </div>
        )}

        {tstResult.efficiency && (
          <EfficiencyCard report={tstResult.efficiency} packMedals={packMedals} />
        )}

        {tstView === 'table' ? (
          <div className="overflow-x-auto rounded border border-slate-800">
            <table className="w-full border-collapse font-mono-code text-[11px]">
              <thead className="bg-slate-900 text-slate-400">
                <tr>
                  <th className="border-b border-slate-800 px-2 py-1.5 text-left">#</th>
                  {tstResult.columns.map((c, idx) => (
                    <th key={idx} className="border-b border-slate-800 px-2 py-1.5 text-left">
                      {c.rawHeader}
                    </th>
                  ))}
                  <th className="border-b border-slate-800 px-2 py-1.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {tstResult.rows.map((row) => (
                  <tr
                    key={row.rowIndex}
                    className={row.passed ? 'bg-slate-950/40' : 'bg-rose-950/25'}
                  >
                    <td className="border-b border-slate-800/70 px-2 py-1 text-slate-500">
                      {row.rowIndex + 1}
                    </td>
                    {row.cells.map((cell) => (
                      <td
                        key={cell.columnIndex}
                        className={`border-b border-slate-800/70 px-2 py-1 ${
                          cell.passed ? 'text-slate-200' : 'font-semibold text-rose-300'
                        }`}
                      >
                        {cell.actual}
                        {!cell.passed && cell.expected !== undefined && (
                          <span className="ml-1 text-[10px] text-emerald-400">
                            (exp {cell.expected})
                          </span>
                        )}
                      </td>
                    ))}
                    <td className="border-b border-slate-800/70 px-2 py-1">
                      {row.passed ? (
                        <span className="text-emerald-400">PASS</span>
                      ) : (
                        <span className="text-rose-400">FAIL</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            <div>
              <div className="mb-1 text-[11px] font-semibold text-slate-400">Actual (.out)</div>
              <pre className="max-h-64 overflow-auto rounded border border-slate-800 bg-slate-950 p-2 font-mono-code text-[11px] text-slate-200">
                {tstResult.outText || '(empty)'}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold text-slate-400">Expected (.cmp)</div>
              <pre className="max-h-64 overflow-auto rounded border border-slate-800 bg-slate-950 p-2 font-mono-code text-[11px] text-slate-300">
                {tstResult.cmpText || '(no .cmp loaded)'}
              </pre>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (!suiteResult) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-500">
        Press <span className="mx-1 font-semibold text-slate-300">Run Tests</span> (or Ctrl/Cmd+Enter) to evaluate your assembly program.
      </div>
    );
  }

  const filteredResults = suiteResult.results.filter((r) => {
    if (filter === 'failed') return !r.passed;
    if (filter === 'passed') return r.passed;
    return true;
  });

  const renderDiffTable = (diffs: DiffRow[]) => (
    <div className="overflow-x-auto rounded border border-slate-800">
      <table className="w-full border-collapse font-mono-code text-[11px]">
        <thead className="bg-slate-900/90 text-slate-400">
          <tr>
            <th className="border-b border-slate-800 px-2 py-1 text-left">Target</th>
            <th className="border-b border-slate-800 px-2 py-1 text-left">Expected</th>
            <th className="border-b border-slate-800 px-2 py-1 text-left">Actual</th>
            <th className="border-b border-slate-800 px-2 py-1 text-left">Status</th>
          </tr>
        </thead>
        <tbody>
          {diffs.map((d, idx) => (
            <tr key={idx} className={d.passed ? 'bg-slate-950/30' : 'bg-rose-950/25'}>
              <td className="border-b border-slate-800/60 px-2 py-1 text-slate-300">{d.label}</td>
              <td className="border-b border-slate-800/60 px-2 py-1 text-emerald-300">
                {d.summaryOnly ? '—' : formatInt16(d.expected, numberFormat)}
              </td>
              <td
                className={`border-b border-slate-800/60 px-2 py-1 ${
                  d.passed ? 'text-slate-200' : 'font-semibold text-rose-300'
                }`}
              >
                {d.summaryOnly ? '—' : formatInt16(d.actual, numberFormat)}
              </td>
              <td className="border-b border-slate-800/60 px-2 py-1">
                {d.passed ? (
                  <span className="text-emerald-400">
                    {d.wordCount ? `MATCH (${d.wordCount} words)` : 'MATCH'}
                  </span>
                ) : (
                  <span className="text-rose-400">{d.summaryOnly ? 'OMITTED' : 'MISMATCH'}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderTestRow = (res: TestCaseResult) => {
    const isExpanded = expandedIds.has(res.testId) || !res.passed;
    return (
      <div
        key={res.testId}
        className={`rounded-lg border ${
          res.passed ? 'border-slate-800 bg-slate-900/50' : 'border-rose-500/40 bg-rose-950/15'
        }`}
      >
        <button
          type="button"
          onClick={() => toggleExpand(res.testId)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs"
        >
          <div className="flex min-w-0 items-center gap-2">
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            )}
            {res.passed ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <span className="truncate font-medium text-slate-100">{res.name}</span>
            {res.executionMode === 'timed' && (
              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                TIMED
              </span>
            )}
            {res.executionMode === 'steps' && (
              <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                {res.stepResults?.length ?? 0} STEPS
              </span>
            )}
            {!res.passed && (
              <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-rose-300">
                {res.status}
              </span>
            )}
          </div>
          <span className="shrink-0 font-mono-code text-[11px] text-slate-400">
            {res.cycles.toLocaleString()} cyc
          </span>
        </button>

        {isExpanded && (
          <div className="space-y-2 border-t border-slate-800/80 px-3 py-2.5">
            {res.error && (
              <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                {res.error}
              </div>
            )}

            {res.stepResults && res.stepResults.length > 0 ? (
              <div className="space-y-2">
                {res.stepResults.map((sr) => (
                  <div key={sr.stepIndex} className="rounded border border-slate-800 bg-slate-950/60 p-2">
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-200">
                        Step {sr.stepIndex + 1}
                        {sr.description ? ` — ${sr.description}` : ''}
                      </span>
                      <span className={sr.passed ? 'text-emerald-400' : 'text-rose-400'}>
                        {sr.status} ({sr.cycles.toLocaleString()} / {sr.targetCycles.toLocaleString()} cyc)
                      </span>
                    </div>
                    {sr.diffs.length > 0 && renderDiffTable(sr.diffs)}
                  </div>
                ))}
              </div>
            ) : (
              res.diffs.length > 0 && renderDiffTable(res.diffs)
            )}

            {res.screenDiff && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setActiveScreenDiff(res.screenDiff!)}
                  className="rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25"
                >
                  Inspect Visual Screen Diff ({res.screenDiff.mismatchedWords} mismatched words)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3 p-3">
      {/* Summary & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          {suiteResult.allPassed ? (
            <Award className="h-4 w-4 text-emerald-400" />
          ) : (
            <XCircle className="h-4 w-4 text-rose-400" />
          )}
          <span className="font-semibold text-slate-100">
            {suiteResult.passedCount}/{suiteResult.totalTests} Passed
          </span>
          {suiteResult.cancelled && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
              CANCELLED
            </span>
          )}
          <span className="font-mono-code text-[11px] text-slate-400">
            ROM: {suiteResult.romSize} · {suiteResult.telemetry.totalCycles.toLocaleString()} cyc
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            {(['all', 'failed', 'passed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`rounded px-2 py-0.5 capitalize ${
                  filter === f ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 font-mono-code text-[11px]">
            {(['dec', 'hex', 'bin'] as NumberFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onChangeNumberFormat(fmt)}
                className={`rounded px-1.5 py-0.5 uppercase ${
                  numberFormat === fmt ? 'bg-emerald-600 text-white' : 'text-slate-400'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Efficiency Grader (Unlocked only on 100% pass) */}
      {suiteResult.efficiency && (
        <EfficiencyCard report={suiteResult.efficiency} packMedals={packMedals} />
      )}

      {/* Visual Screen Diff */}
      {activeScreenDiff && (
        <div className="space-y-2 rounded-lg border border-sky-500/40 bg-slate-900 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-sky-300">
              Visual Screen Diff{' '}
              {activeScreenDiff.checkpointLabel ? `(${activeScreenDiff.checkpointLabel})` : ''} —{' '}
              {activeScreenDiff.mismatchedPixels} mismatched pixels
            </span>
            <button
              type="button"
              onClick={() => setActiveScreenDiff(null)}
              className="text-slate-400 hover:text-slate-100"
            >
              Close
            </button>
          </div>
          <div className="flex gap-3 text-[10px] text-slate-400">
            <span className="text-rose-400">■ Red = Extra pixel</span>
            <span className="text-cyan-400">■ Cyan = Missing pixel</span>
          </div>
          <ScreenCanvas
            buffer={activeScreenDiff.actualScreen}
            expectedBuffer={activeScreenDiff.expectedScreen}
          />
        </div>
      )}

      {/* Test Cases List */}
      <div className="space-y-1.5">
        {filteredResults.map(renderTestRow)}
        {filteredResults.length === 0 && (
          <div className="py-4 text-center text-xs text-slate-500">
            No tests match the current filter.
          </div>
        )}
      </div>
    </div>
  );
}
