import {
  Clock,
  Cpu,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  StepForward,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { formatBusValue } from '../../core/hdl/runner';
import { parseHdlIntLiteral } from '../../core/hdl/testParser';
import { NumberFormat, RomPreset } from '../../core/hdl/types';
import { KeyboardPad } from '../shared/KeyboardPad';
import { ScreenCanvas } from '../shared/ScreenCanvas';
import { HdlLiveSimController } from './useHdlLiveSim';

interface HdlSandboxPanelProps {
  liveSim: HdlLiveSimController;
  numberFormat: NumberFormat;
  romPresets?: RomPreset[];
}

export function HdlSandboxPanel({
  liveSim,
  numberFormat,
  romPresets,
}: HdlSandboxPanelProps) {
  const [runCyclesCount, setRunCyclesCount] = useState('10');
  const [ramOffset, setRamOffset] = useState(0);

  const sim = liveSim.simulator;

  if (!sim) {
    return (
      <div className="space-y-2 p-3 text-xs">
        <div className="font-semibold text-rose-300">
          Fix HDL errors to activate the live hardware sandbox:
        </div>
        {liveSim.diagnostics.map((d, i) => (
          <div
            key={i}
            className="rounded border border-rose-500/30 bg-rose-500/10 p-2 font-mono-code text-rose-200"
          >
            Line {d.line}:{d.col} — {d.message}
          </div>
        ))}
      </div>
    );
  }

  const peripherals = sim.hasHardwarePeripherals();
  const internalPins = sim.getInternalPins();
  const cpuRegs = sim.getCpuRegisters();
  const ramBuf = sim.getRamBuffer();
  const scrBuf = sim.getScreenBuffer();

  const applyRomPreset = (preset: RomPreset) => {
    liveSim.loadRomPreset(preset);
    if (preset.recommendedCycles) {
      setRunCyclesCount(String(preset.recommendedCycles));
    }
  };

  return (
    <div className="space-y-3 overflow-y-auto p-3 text-xs">
      {/* Synchronized Step-Through-Tests Bar */}
      {liveSim.testSteps.length > 0 && (
        <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-sky-300">Test Stepper</span>
              <button
                type="button"
                disabled={liveSim.currentStepIndex >= liveSim.testSteps.length - 1}
                onClick={liveSim.stepNextTest}
                className="inline-flex items-center gap-1 rounded border border-sky-500/50 bg-sky-600/30 px-2.5 py-1 font-medium text-sky-100 hover:bg-sky-600/45 disabled:opacity-40"
              >
                <StepForward className="h-3 w-3" />
                Step {Math.max(0, liveSim.currentStepIndex + 1)}/{liveSim.testSteps.length}
              </button>
              {liveSim.isPlaying ? (
                <button
                  type="button"
                  onClick={liveSim.pauseTestStepper}
                  className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
                >
                  <Pause className="h-3 w-3" /> Pause
                </button>
              ) : (
                <button
                  type="button"
                  onClick={liveSim.playTestStepper}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
                >
                  <Play className="h-3 w-3" /> Play
                </button>
              )}
              <button
                type="button"
                disabled={liveSim.currentStepIndex < 0}
                onClick={liveSim.resetTestStepper}
                title="Reset test stepper to t=0"
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
              {liveSim.enableJumpToFail && (
                <button
                  type="button"
                  onClick={liveSim.jumpToFirstFail}
                  title="Reset and step directly to the first failing test step"
                  className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  <SkipForward className="h-3 w-3" /> Jump to Fail
                </button>
              )}
            </div>

            {liveSim.currentStepIndex >= 0 && liveSim.lastStepStatus !== 'idle' && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono-code text-[11px] font-semibold ${
                  liveSim.lastStepStatus === 'pass'
                    ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                }`}
              >
                {liveSim.lastStepLabel && (
                  <span className="font-sans font-normal text-slate-200">
                    {liveSim.lastStepLabel}
                  </span>
                )}
                <span>{liveSim.lastStepStatus === 'pass' ? 'PASS' : 'FAIL'}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">Pace:</span>
              <input
                type="range"
                min={250}
                max={1200}
                step={50}
                value={liveSim.playSpeedMs}
                onChange={(e) => liveSim.setPlaySpeedMs(Number(e.target.value))}
                className="w-24 accent-sky-400"
              />
              <span className="font-mono-code text-[10px] text-slate-400">
                {liveSim.playSpeedMs}ms/step
              </span>
            </div>
            {liveSim.enableJumpToFail && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={liveSim.pauseOnFail}
                  onChange={(e) => liveSim.setPauseOnFail(e.target.checked)}
                  className="accent-rose-500"
                />
                Pause on fail
              </label>
            )}
          </div>
        </div>
      )}

      {/* Clock & Control Bar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 p-2">
        <span className="rounded bg-slate-950 px-2 py-1 font-mono-code text-emerald-300">
          t = {liveSim.snapshot?.timeLabel ?? sim.timeLabel}
        </span>
        <button
          type="button"
          onClick={liveSim.eval}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
        >
          <Zap className="h-3 w-3 text-amber-400" />
          Eval
        </button>
        <button
          type="button"
          onClick={liveSim.tick}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
        >
          <Clock className="h-3 w-3 text-sky-400" />
          Tick
        </button>
        <button
          type="button"
          onClick={liveSim.tock}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
        >
          <Clock className="h-3 w-3 text-violet-400" />
          Tock
        </button>
        <button
          type="button"
          onClick={liveSim.tickTock}
          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
        >
          <Play className="h-3 w-3" />
          Cycle
        </button>

        <div className="flex items-center gap-1">
          <input
            type="number"
            min={1}
            max={50000}
            value={runCyclesCount}
            onChange={(e) => setRunCyclesCount(e.target.value)}
            className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono-code text-slate-100"
          />
          <button
            type="button"
            onClick={() => liveSim.runCycles(Number(runCyclesCount) || 1)}
            className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-sky-300 hover:bg-sky-500/25"
          >
            <FastForward className="h-3 w-3" />
            Run N
          </button>
        </div>

        <button
          type="button"
          onClick={liveSim.reset}
          className="ml-auto inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      {/* Optional ROM Presets (e.g., for Computer levels) */}
      {romPresets && romPresets.length > 0 && peripherals.hasRom && (
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="font-semibold text-slate-300">ROM Program Presets</div>
          <div className="flex flex-wrap gap-1.5">
            {romPresets.map((p, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => applyRomPreset(p)}
                className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                Load {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Chip IN & OUT Pins */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="font-semibold text-sky-300">IN Pins ({sim.inputs.length})</div>
          {sim.inputs.length === 0 ? (
            <div className="text-slate-500">No external IN pins.</div>
          ) : (
            sim.inputs.map((pin) => {
              const val = sim.getInput(pin.name);
              return (
                <div key={pin.name} className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-slate-200">
                    {pin.name}
                    {pin.width > 1 && <span className="text-slate-500">[{pin.width}]</span>}
                  </span>
                  {pin.width === 1 ? (
                    <button
                      type="button"
                      onClick={() => liveSim.setInput(pin.name, val ? 0 : 1)}
                      className={`w-14 rounded border px-2 py-0.5 font-mono-code font-bold transition ${
                        val
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                          : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {val}
                    </button>
                  ) : (
                    <input
                      type="text"
                      defaultValue={formatBusValue(val, pin.width, numberFormat)}
                      key={`${pin.name}-${numberFormat}-${liveSim.version}`}
                      onBlur={(e) => {
                        const parsed = parseHdlIntLiteral(e.target.value);
                        if (parsed.ok) {
                          liveSim.setInput(pin.name, parsed.value);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono-code text-right text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="font-semibold text-emerald-300">OUT Pins ({sim.outputs.length})</div>
          {sim.outputs.length === 0 ? (
            <div className="text-slate-500">No external OUT pins.</div>
          ) : (
            sim.outputs.map((pin) => {
              const val = sim.getOutput(pin.name);
              const check = liveSim.outputChecks[pin.name];
              return (
                <div key={pin.name} className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-slate-200">
                    {pin.name}
                    {pin.width > 1 && <span className="text-slate-500">[{pin.width}]</span>}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded border px-2 py-0.5 font-mono-code ${
                        check
                          ? check.pass
                            ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                            : 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                          : 'border-transparent bg-slate-950 text-emerald-300'
                      }`}
                    >
                      {formatBusValue(val, pin.width, numberFormat)}
                    </span>
                    {check && !check.pass && check.expected !== '*' && (
                      <span className="font-mono-code text-[10px] text-rose-300">
                        exp {formatBusValue(check.expected, pin.width, numberFormat)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Internal Wires Table */}
      {internalPins.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="mb-1.5 font-semibold text-slate-300">
            Internal Wires ({internalPins.length})
          </div>
          <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
            {internalPins.map((w) => (
              <div
                key={w.name}
                className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1 font-mono-code text-[11px]"
              >
                <span className="text-slate-400">
                  {w.name}
                  {w.width > 1 ? `[${w.width}]` : ''}
                </span>
                <span className="text-amber-300">
                  {formatBusValue(w.value, w.width, numberFormat)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Hardware Peripherals (CPU Regs, Screen, Keyboard, RAM) */}
      {cpuRegs && (
        <div className="grid grid-cols-3 gap-2 font-mono-code">
          {(['A', 'D', 'PC'] as const).map((k) => (
            <div
              key={k}
              className="rounded border border-slate-800 bg-slate-900/70 p-2 text-center"
            >
              <div className="flex items-center justify-center gap-1 text-[10px] text-slate-500">
                <Cpu className="h-3 w-3" /> {k}
              </div>
              <div className="font-semibold text-emerald-300">
                {formatBusValue(cpuRegs[k], k === 'PC' ? 15 : 16, numberFormat)}
              </div>
            </div>
          ))}
        </div>
      )}

      {scrBuf && (
        <div className="space-y-1.5">
          <div className="font-semibold text-slate-300">512×256 Monochrome Screen</div>
          <ScreenCanvas buffer={scrBuf} version={liveSim.version} />
        </div>
      )}

      {peripherals.hasKeyboard && (
        <KeyboardPad activeKey={liveSim.activeKey} onKeyChange={liveSim.setKeyboard} />
      )}

      {ramBuf && (
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-300">
              RAM Inspector ({ramBuf.length} words)
            </span>
            <div className="flex items-center gap-1">
              {[0, 16, 100].map(
                (addr) =>
                  addr < ramBuf.length && (
                    <button
                      key={addr}
                      type="button"
                      onClick={() => setRamOffset(addr)}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono-code text-[10px] text-slate-300"
                    >
                      {addr}
                    </button>
                  )
              )}
            </div>
          </div>
          <div className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto font-mono-code text-[11px]">
            {Array.from({ length: Math.min(16, ramBuf.length - ramOffset) }, (_, i) => {
              const addr = ramOffset + i;
              return (
                <div
                  key={addr}
                  className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-0.5"
                >
                  <span className="text-slate-500">[{addr}]</span>
                  <input
                    type="number"
                    value={ramBuf[addr]}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) {
                        liveSim.setRam(addr, n);
                      }
                    }}
                    className="w-20 bg-transparent text-right text-slate-200 focus:bg-slate-900 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
