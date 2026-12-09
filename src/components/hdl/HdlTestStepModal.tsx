import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { createHdlStepId, parseHdlIntLiteral } from '../../core/hdl/testParser';
import { HdlTestAction, HdlTestStep } from '../../core/hdl/types';

interface PinRow {
  pin: string;
  val: string;
}

interface HdlTestStepModalProps {
  initialStep: HdlTestStep | null;
  suggestedInputs: string[];
  suggestedOutputs: string[];
  onSave: (step: HdlTestStep) => void;
  onClose: () => void;
}

export function HdlTestStepModal({
  initialStep,
  suggestedInputs,
  suggestedOutputs,
  onSave,
  onClose,
}: HdlTestStepModalProps) {
  const [label, setLabel] = useState(initialStep?.label ?? '');
  const [action, setAction] = useState<HdlTestAction>(initialStep?.action ?? 'eval');
  const [cycles, setCycles] = useState(String(initialStep?.cycles ?? 1));
  const [resetBefore, setResetBefore] = useState(Boolean(initialStep?.resetBefore));
  const [inRows, setInRows] = useState<PinRow[]>(() => {
    if (initialStep?.set && Object.keys(initialStep.set).length > 0) {
      return Object.entries(initialStep.set).map(([pin, v]) => ({ pin, val: String(v) }));
    }
    return suggestedInputs.length > 0
      ? suggestedInputs.map((pin) => ({ pin, val: '0' }))
      : [{ pin: 'a', val: '0' }];
  });
  const [expRows, setExpRows] = useState<PinRow[]>(() => {
    if (initialStep?.expect && Object.keys(initialStep.expect).length > 0) {
      return Object.entries(initialStep.expect).map(([pin, v]) => ({ pin, val: String(v) }));
    }
    return suggestedOutputs.length > 0
      ? suggestedOutputs.map((pin) => ({ pin, val: '0' }))
      : [{ pin: 'out', val: '0' }];
  });
  const [errors, setErrors] = useState<string[]>([]);

  const handleSave = () => {
    const errs: string[] = [];
    const setMap: Record<string, number> = {};
    for (const r of inRows) {
      const p = r.pin.trim();
      const v = r.val.trim();
      if (!p && !v) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(p)) {
        errs.push(`Invalid IN pin name '${p}'.`);
        continue;
      }
      const parsed = parseHdlIntLiteral(v);
      if (!parsed.ok) errs.push(`IN ${p}: ${parsed.error}`);
      else setMap[p] = parsed.value;
    }

    const expectMap: Record<string, number | '*'> = {};
    for (const r of expRows) {
      const p = r.pin.trim();
      const v = r.val.trim();
      if (!p && !v) continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(p)) {
        errs.push(`Invalid EXPECT pin name '${p}'.`);
        continue;
      }
      if (v === '*') {
        expectMap[p] = '*';
      } else {
        const parsed = parseHdlIntLiteral(v);
        if (!parsed.ok) errs.push(`EXPECT ${p}: ${parsed.error}`);
        else expectMap[p] = parsed.value;
      }
    }

    let parsedCycles: number | undefined;
    if (action === 'cycles') {
      const n = Number(cycles.trim());
      if (!Number.isInteger(n) || n < 1) errs.push('Cycles must be a positive integer.');
      else parsedCycles = n;
    }

    if (errs.length > 0) {
      setErrors(errs);
      return;
    }

    onSave({
      id: initialStep?.id ?? createHdlStepId(),
      label: label.trim() || 'Step',
      action,
      ...(resetBefore ? { resetBefore: true } : {}),
      ...(parsedCycles !== undefined ? { cycles: parsedCycles } : {}),
      ...(Object.keys(setMap).length > 0 ? { set: setMap } : {}),
      ...(Object.keys(expectMap).length > 0 ? { expect: expectMap } : {}),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-100">
            {initialStep ? 'Edit HDL Test Step' : 'Add HDL Test Step'}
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
              <label className="mb-1 block font-medium text-slate-300">Step Label</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Row (1, 0)"
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-300">Simulation Action</label>
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as HdlTestAction)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="eval">EVAL (Combinational)</option>
                <option value="tick">TICK (Rising half-cycle t+)</option>
                <option value="tock">TOCK (Falling half-cycle t+1)</option>
                <option value="ticktock">TICKTOCK (Full clock cycle)</option>
                <option value="cycles">CYCLES (Run N cycles)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex cursor-pointer items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={resetBefore}
                onChange={(e) => setResetBefore(e.target.checked)}
                className="accent-emerald-500"
              />
              Reset simulator before step
            </label>

            {action === 'cycles' && (
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Count:</span>
                <input
                  type="number"
                  min={1}
                  value={cycles}
                  onChange={(e) => setCycles(e.target.value)}
                  className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block font-medium text-slate-300">
              IN Pins (decimal, 0x..., 0b..., %B...)
            </label>
            <div className="space-y-1.5">
              {inRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={row.pin}
                    onChange={(e) => {
                      const next = [...inRows];
                      next[idx] = { ...row, pin: e.target.value };
                      setInRows(next);
                    }}
                    placeholder="pin"
                    className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <span className="text-slate-500">=</span>
                  <input
                    type="text"
                    value={row.val}
                    onChange={(e) => {
                      const next = [...inRows];
                      next[idx] = { ...row, val: e.target.value };
                      setInRows(next);
                    }}
                    placeholder="0, 1, 0x00FF"
                    className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setInRows(inRows.filter((_, i) => i !== idx))}
                    className="rounded p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setInRows([...inRows, { pin: '', val: '0' }])}
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
              >
                <Plus className="h-3 w-3" /> Add input pin
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-medium text-slate-300">
              EXPECT Outputs (supports * wildcard don&apos;t-care)
            </label>
            <div className="space-y-1.5">
              {expRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={row.pin}
                    onChange={(e) => {
                      const next = [...expRows];
                      next[idx] = { ...row, pin: e.target.value };
                      setExpRows(next);
                    }}
                    placeholder="out"
                    className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <span className="text-slate-500">=</span>
                  <input
                    type="text"
                    value={row.val}
                    onChange={(e) => {
                      const next = [...expRows];
                      next[idx] = { ...row, val: e.target.value };
                      setExpRows(next);
                    }}
                    placeholder="0, 1, or *"
                    className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setExpRows(expRows.filter((_, i) => i !== idx))}
                    className="rounded p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setExpRows([...expRows, { pin: '', val: '0' }])}
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
              >
                <Plus className="h-3 w-3" /> Add expected output
              </button>
            </div>
          </div>

          {errors.length > 0 && (
            <div className="space-y-1 rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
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
            Save Step
          </button>
        </div>
      </div>
    </div>
  );
}
