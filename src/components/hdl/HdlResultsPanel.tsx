import { Award, CheckCircle2, Cpu, Download, XCircle } from 'lucide-react';
import { useState } from 'react';
import { triggerTextDownload } from '../../core/devPack/exportZip';
import { getPackMedal, PackMedalDef } from '../../core/devPack/schema';
import { formatBusValue } from '../../core/hdl/runner';
import { formatHdlCellDisplay, HdlTstRunResult } from '../../core/hdl/tstRunner';
import { HdlTestRunResult, NumberFormat } from '../../core/hdl/types';
import { MedalBadge } from '../shared/MedalBadge';

interface HdlResultsPanelProps {
  suiteResult: HdlTestRunResult | null;
  tstResult: HdlTstRunResult | null;
  numberFormat: NumberFormat;
  onChangeNumberFormat: (fmt: NumberFormat) => void;
  packMedals?: PackMedalDef[];
}

export function HdlResultsPanel({
  suiteResult,
  tstResult,
  numberFormat,
  onChangeNumberFormat,
  packMedals,
}: HdlResultsPanelProps) {
  const [filter, setFilter] = useState<'all' | 'failed'>('all');
  const [tstView, setTstView] = useState<'table' | 'raw'>('table');

  // Render Standard .tst + .cmp result
  if (tstResult) {
    if (!tstResult.compiled) {
      return (
        <div className="space-y-2 p-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-rose-300">
            <XCircle className="h-4 w-4" />
            <span>HDL Compilation Failed ({tstResult.diagnostics.length} issue(s))</span>
          </div>
          {tstResult.diagnostics.map((d, idx) => (
            <div
              key={idx}
              className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono-code text-rose-200"
            >
              <span className="font-bold text-rose-400">
                Line {d.line}:{d.col}
              </span>{' '}
              {d.message}
            </div>
          ))}
        </div>
      );
    }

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
                : `Generated ${tstResult.totalRows} row(s)`}
            </span>
            <span className="font-mono-code text-[11px] text-slate-400">
              Gates: {tstResult.gateCost} · Depth: {tstResult.criticalDepth}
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
            <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 font-mono-code text-[11px]">
              {(['dec', 'bin', 'hex'] as NumberFormat[]).map((fmt) => (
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
            {tstResult.outText && (
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(tstResult.outText, tstResult.outputFile || 'chip.out')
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
                        {tstResult.columns[cell.columnIndex]?.kind === 'time'
                          ? cell.actualRaw
                          : formatHdlCellDisplay(cell, numberFormat)}
                        {!cell.passed && cell.expectedRaw !== undefined && (
                          <span className="ml-1 text-[10px] text-emerald-400">
                            (exp {cell.expectedRaw})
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
              <pre className="max-h-72 overflow-auto rounded border border-slate-800 bg-slate-950 p-2 font-mono-code text-[11px] text-slate-200">
                {tstResult.outText || '(empty)'}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold text-slate-400">Expected (.cmp)</div>
              <pre className="max-h-72 overflow-auto rounded border border-slate-800 bg-slate-950 p-2 font-mono-code text-[11px] text-slate-300">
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
        Press <span className="mx-1 font-semibold text-slate-300">Run Tests</span> (or Ctrl/Cmd+Enter) to simulate and verify your HDL chip.
      </div>
    );
  }

  if (!suiteResult.compiled) {
    return (
      <div className="space-y-2 p-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-rose-300">
          <XCircle className="h-4 w-4" />
          <span>HDL Compilation Failed ({suiteResult.diagnostics.length} issue(s))</span>
        </div>
        {suiteResult.diagnostics.map((d, idx) => (
          <div
            key={idx}
            className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono-code text-rose-200"
          >
            <span className="font-bold text-rose-400">
              Line {d.line}:{d.col}
            </span>{' '}
            {d.message}
          </div>
        ))}
      </div>
    );
  }

  const visibleRows =
    filter === 'failed' ? suiteResult.rows.filter((r) => !r.passed) : suiteResult.rows;

  const medal =
    suiteResult.score && packMedals
      ? getPackMedal(suiteResult.score.total, packMedals)
      : null;

  return (
    <div className="space-y-3 p-3 text-xs">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2">
        <div className="flex items-center gap-2">
          {suiteResult.passed ? (
            <Award className="h-4 w-4 text-emerald-400" />
          ) : (
            <XCircle className="h-4 w-4 text-rose-400" />
          )}
          <span className="font-semibold text-slate-100">
            {suiteResult.passedSteps}/{suiteResult.totalSteps} Steps Passed
          </span>
          {suiteResult.cancelled && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
              CANCELLED
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded px-2 py-0.5 ${
                filter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400'
              }`}
            >
              All ({suiteResult.rows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('failed')}
              className={`rounded px-2 py-0.5 ${
                filter === 'failed' ? 'bg-rose-700 text-white' : 'text-slate-400'
              }`}
            >
              Failed ({suiteResult.rows.filter((r) => !r.passed).length})
            </button>
          </div>

          <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 font-mono-code text-[11px]">
            {(['dec', 'bin', 'hex'] as NumberFormat[]).map((fmt) => (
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

      {/* Hardware Efficiency / Gate Hygiene Card */}
      {suiteResult.score && (
        <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-emerald-300">
              <Cpu className="h-4 w-4" />
              <span>
                {suiteResult.score.mode === 'calibrated'
                  ? 'Hardware Efficiency Score'
                  : 'Gate & Depth Summary'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {medal && (
                <MedalBadge
                  medal={medal}
                  medals={packMedals}
                  score={suiteResult.score.total}
                />
              )}
              {suiteResult.score.mode === 'calibrated' && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono-code font-bold text-emerald-200">
                  {suiteResult.score.total}/100
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono-code text-[11px] sm:grid-cols-4">
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-500">Gate Cost</div>
              <div className="font-semibold text-slate-100">{suiteResult.gateCost}</div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="text-[10px] text-slate-500">Critical Depth</div>
              <div className="font-semibold text-slate-100">{suiteResult.criticalDepth}</div>
            </div>
            {suiteResult.score.mode === 'calibrated' ? (
              <>
                <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
                  <div className="text-[10px] text-slate-500">Area Score</div>
                  <div className="font-semibold text-emerald-300">
                    {suiteResult.score.areaScore}/30
                  </div>
                </div>
                <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
                  <div className="text-[10px] text-slate-500">Speed Score</div>
                  <div className="font-semibold text-sky-300">
                    {suiteResult.score.speedScore}/20
                  </div>
                </div>
              </>
            ) : (
              <div className="col-span-2 rounded border border-slate-800 bg-slate-950/70 p-2 text-slate-300">
                {suiteResult.score.summary}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Diff Table */}
      <div className="overflow-x-auto rounded border border-slate-800">
        <table className="w-full border-collapse font-mono-code text-[11px]">
          <thead className="bg-slate-900 text-slate-400">
            <tr>
              <th className="border-b border-slate-800 px-2 py-1.5 text-left">Time</th>
              <th className="border-b border-slate-800 px-2 py-1.5 text-left">Step</th>
              {suiteResult.columns.map((col) => (
                <th key={col.key} className="border-b border-slate-800 px-2 py-1.5 text-left">
                  {col.label}
                  {col.width > 1 && col.kind !== 'ram' && col.kind !== 'screen' && (
                    <span className="ml-0.5 text-[9px] text-slate-500">[{col.width}]</span>
                  )}
                </th>
              ))}
              <th className="border-b border-slate-800 px-2 py-1.5 text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr
                key={row.stepIndex}
                className={row.passed ? 'bg-slate-950/30' : 'bg-rose-950/25'}
              >
                <td className="border-b border-slate-800/60 px-2 py-1 text-slate-500">
                  {row.timeLabel}
                </td>
                <td className="max-w-[140px] truncate border-b border-slate-800/60 px-2 py-1 text-slate-300">
                  {row.label || `#${row.stepIndex + 1}`}
                </td>
                {suiteResult.columns.map((col) => {
                  const cell = row.cells[col.key];
                  if (!cell) {
                    return (
                      <td key={col.key} className="border-b border-slate-800/60 px-2 py-1 text-slate-600">
                        —
                      </td>
                    );
                  }
                  const actualStr = formatBusValue(cell.actual, col.width, numberFormat);
                  return (
                    <td
                      key={col.key}
                      className={`border-b border-slate-800/60 px-2 py-1 ${
                        col.kind === 'input'
                          ? 'text-sky-300'
                          : cell.pass
                            ? 'text-slate-100'
                            : 'font-semibold text-rose-300'
                      }`}
                    >
                      {actualStr}
                      {!cell.pass && cell.expected !== undefined && cell.expected !== '*' && (
                        <div className="text-[10px] text-emerald-400">
                          exp {formatBusValue(cell.expected, col.width, numberFormat)}
                        </div>
                      )}
                      {cell.expected === '*' && (
                        <span className="ml-1 text-[10px] text-slate-500">(*)</span>
                      )}
                    </td>
                  );
                })}
                <td className="border-b border-slate-800/60 px-2 py-1">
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
    </div>
  );
}
