import { FastForward, Pause, Play, RotateCcw, StepForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { assemble, AssembleResult } from '../../core/asm/assembler';
import { HackCPU, KBD_ADDRESS, MAX_RAM_ADDRESS, SCREEN_BASE } from '../../core/asm/cpu';
import { KeyboardPad } from '../shared/KeyboardPad';
import { ScreenCanvas } from '../shared/ScreenCanvas';

interface AsmDebuggerPanelProps {
  source: string;
  initialRam?: Record<number, number>;
  defaultRamJump?: number;
  onActivePcLineChange?: (line: number | null) => void;
}

const QUICK_JUMPS = [
  { label: 'R0', addr: 0 },
  { label: '100', addr: 100 },
  { label: '200', addr: 200 },
  { label: '300', addr: 300 },
  { label: 'SCREEN', addr: SCREEN_BASE },
  { label: 'KBD', addr: KBD_ADDRESS },
];

export function AsmDebuggerPanel({
  source,
  initialRam,
  defaultRamJump = 0,
  onActivePcLineChange,
}: AsmDebuggerPanelProps) {
  const cpuRef = useRef<HackCPU>(new HackCPU());
  const [assembled, setAssembled] = useState<AssembleResult>(() => assemble(source));
  const [runningMode, setRunningMode] = useState<'idle' | 'normal' | 'fast'>('idle');
  const [speedHz, setSpeedHz] = useState(30);
  const [ramBase, setRamBase] = useState(defaultRamJump);
  const [ramJumpInput, setRamJumpInput] = useState(String(defaultRamJump));
  const [activeKey, setActiveKey] = useState(0);
  const [tickVersion, setTickVersion] = useState(0);
  const [subTab, setSubTab] = useState<'ram' | 'rom' | 'screen'>('ram');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const syncPcLine = (asm: AssembleResult) => {
    const pc = cpuRef.current.PC;
    if (asm.ok && pc >= 0 && pc < asm.romToLine.length) {
      onActivePcLineChange?.(asm.romToLine[pc]);
    } else {
      onActivePcLineChange?.(null);
    }
  };

  const resetCpu = (src = source) => {
    setRunningMode('idle');
    const res = assemble(src);
    setAssembled(res);
    const cpu = cpuRef.current;
    cpu.reset(res.ok ? res.rom : new Uint16Array(0));
    if (initialRam) {
      for (const [k, v] of Object.entries(initialRam)) {
        const addr = Number(k);
        if (addr >= 0 && addr <= MAX_RAM_ADDRESS) cpu.writeRam(addr, v);
      }
    }
    cpu.setKey(activeKey);
    setStatusMsg(res.ok ? null : `Assembly error on line ${res.errors[0]?.line ?? 1}`);
    syncPcLine(res);
    setTickVersion((v) => v + 1);
  };

  // Re-assemble & reset when source changes
  useEffect(() => {
    resetCpu(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  useEffect(() => {
    setRamBase(defaultRamJump);
    setRamJumpInput(String(defaultRamJump));
  }, [defaultRamJump]);

  // Run loop
  useEffect(() => {
    if (runningMode === 'idle' || !assembled.ok) return;
    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const cpu = cpuRef.current;
      const dt = Math.max(1, now - lastTime);
      lastTime = now;

      const batchSize =
        runningMode === 'fast'
          ? 25000
          : Math.max(1, Math.round((speedHz * dt) / 1000));

      const res = cpu.runBatch(batchSize, {
        stopOnHaltLoop: runningMode === 'normal',
        trackModified: true,
      });

      syncPcLine(assembled);
      setTickVersion((v) => v + 1);

      if (res.stopped) {
        if (res.reason === 'halt') {
          setStatusMsg(`Halted at PC=${cpu.PC} after ${cpu.cycles.toLocaleString()} cycles`);
          setRunningMode('idle');
          return;
        }
        if (res.reason === 'eof') {
          setStatusMsg(`Reached end of ROM (PC=${cpu.PC})`);
          setRunningMode('idle');
          return;
        }
        if (res.reason === 'error') {
          setStatusMsg(cpu.lastError ?? 'CPU runtime error');
          setRunningMode('idle');
          return;
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningMode, speedHz, assembled]);

  const handleStep = () => {
    if (!assembled.ok) return;
    setRunningMode('idle');
    const res = cpuRef.current.step(true);
    if (!res.ok) setStatusMsg(res.error ?? 'Execution error');
    else setStatusMsg(null);
    syncPcLine(assembled);
    setTickVersion((v) => v + 1);
  };

  const handleKeyChange = (code: number) => {
    setActiveKey(code);
    cpuRef.current.setKey(code);
    setTickVersion((v) => v + 1);
  };

  const cpu = cpuRef.current;
  const visibleRamRows = 24;
  const safeBase = Math.max(0, Math.min(MAX_RAM_ADDRESS - visibleRamRows + 1, ramBase));

  return (
    <div className="flex h-full flex-col gap-2.5 overflow-y-auto p-3 text-xs">
      {/* Execution Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 p-2">
        <button
          type="button"
          disabled={!assembled.ok}
          onClick={handleStep}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
        >
          <StepForward className="h-3.5 w-3.5 text-amber-400" />
          Step
        </button>

        {runningMode === 'idle' ? (
          <>
            <button
              type="button"
              disabled={!assembled.ok}
              onClick={() => setRunningMode('normal')}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Run
            </button>
            <button
              type="button"
              disabled={!assembled.ok}
              onClick={() => setRunningMode('fast')}
              className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
            >
              <FastForward className="h-3.5 w-3.5" />
              Fast Run
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setRunningMode('idle')}
            className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
          >
            <Pause className="h-3.5 w-3.5" />
            Pause
          </button>
        )}

        <button
          type="button"
          onClick={() => resetCpu(source)}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300 hover:bg-slate-700"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>

        <div className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400">
          <span>Speed</span>
          <input
            type="range"
            min={2}
            max={500}
            value={speedHz}
            onChange={(e) => setSpeedHz(Number(e.target.value))}
            className="w-20 accent-emerald-500"
          />
        </div>
      </div>

      {statusMsg && (
        <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          {statusMsg}
        </div>
      )}

      {/* Registers */}
      <div className="grid grid-cols-5 gap-1.5 font-mono-code">
        {[
          { label: 'A', val: cpu.A },
          { label: 'D', val: cpu.D },
          { label: 'PC', val: cpu.PC },
          { label: 'M', val: cpu.getM() },
          { label: 'Cycles', val: cpu.cycles },
        ].map((reg) => (
          <div
            key={reg.label}
            className="rounded border border-slate-800 bg-slate-950/80 px-2 py-1.5 text-center"
          >
            <div className="text-[10px] text-slate-500">{reg.label}</div>
            <div className="font-semibold text-emerald-300">{reg.val}</div>
          </div>
        ))}
      </div>

      {/* Inspector Sub-Tabs */}
      <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
        {(
          [
            ['ram', 'RAM Inspector'],
            ['rom', `ROM (${assembled.rom.length})`],
            ['screen', 'Screen & Keyboard'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`flex-1 rounded-md py-1 font-medium transition ${
              subTab === id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'ram' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            {QUICK_JUMPS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setRamBase(q.addr);
                  setRamJumpInput(String(q.addr));
                }}
                className={`rounded border px-2 py-0.5 font-mono-code text-[10px] ${
                  safeBase === q.addr
                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {q.label}
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number(ramJumpInput);
                if (Number.isInteger(n) && n >= 0 && n <= MAX_RAM_ADDRESS) {
                  setRamBase(n);
                }
              }}
              className="ml-auto flex items-center gap-1"
            >
              <input
                type="text"
                value={ramJumpInput}
                onChange={(e) => setRamJumpInput(e.target.value)}
                className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono-code text-[11px] text-slate-200"
                placeholder="Addr"
              />
              <button
                type="submit"
                className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                Go
              </button>
            </form>
          </div>

          <div className="max-h-72 overflow-y-auto rounded border border-slate-800">
            <table className="w-full border-collapse font-mono-code text-[11px]">
              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                <tr>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Addr</th>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Dec (Edit)</th>
                  <th className="border-b border-slate-800 px-2 py-1 text-left">Hex</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: visibleRamRows }, (_, idx) => {
                  const addr = safeBase + idx;
                  const val = cpu.ram[addr];
                  const isModified = cpu.modifiedRam.has(addr);
                  const isLast = cpu.lastWrittenRamAddr === addr;
                  return (
                    <tr
                      key={addr}
                      className={
                        isLast
                          ? 'bg-emerald-500/20'
                          : isModified
                            ? 'bg-amber-500/10'
                            : 'bg-slate-950/30'
                      }
                    >
                      <td className="border-b border-slate-800/60 px-2 py-0.5 text-slate-400">
                        {addr <= 15 ? `R${addr} (${addr})` : addr === KBD_ADDRESS ? 'KBD' : addr}
                      </td>
                      <td className="border-b border-slate-800/60 px-2 py-0.5">
                        <input
                          type="number"
                          value={val}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              cpu.writeRam(addr, n);
                              setTickVersion((v) => v + 1);
                            }
                          }}
                          className="w-24 rounded border border-transparent bg-transparent px-1 text-slate-100 hover:border-slate-700 focus:border-emerald-500 focus:bg-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="border-b border-slate-800/60 px-2 py-0.5 text-slate-400">
                        0x{(val & 0xffff).toString(16).toUpperCase().padStart(4, '0')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'rom' && (
        <div className="max-h-80 overflow-y-auto rounded border border-slate-800">
          <table className="w-full border-collapse font-mono-code text-[11px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="border-b border-slate-800 px-2 py-1 text-left">PC</th>
                <th className="border-b border-slate-800 px-2 py-1 text-left">Instruction</th>
                <th className="border-b border-slate-800 px-2 py-1 text-left">Binary</th>
              </tr>
            </thead>
            <tbody>
              {assembled.instructions.map((ins) => {
                const isActive = ins.romAddress === cpu.PC;
                return (
                  <tr
                    key={ins.romAddress}
                    className={isActive ? 'bg-amber-500/20 text-amber-200' : 'bg-slate-950/30 text-slate-300'}
                  >
                    <td className="border-b border-slate-800/60 px-2 py-0.5">
                      {isActive ? '▶ ' : ''}
                      {ins.romAddress}
                    </td>
                    <td className="border-b border-slate-800/60 px-2 py-0.5">{ins.rawText}</td>
                    <td className="border-b border-slate-800/60 px-2 py-0.5 text-slate-500">
                      {ins.word.toString(2).padStart(16, '0')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'screen' && (
        <div className="space-y-2.5">
          <ScreenCanvas
            buffer={cpu.ram.subarray(SCREEN_BASE, SCREEN_BASE + 8192)}
            version={cpu.screenVersion + tickVersion}
          />
          <KeyboardPad activeKey={activeKey} onKeyChange={handleKeyChange} />
        </div>
      )}
    </div>
  );
}
