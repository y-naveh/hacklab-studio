import { BookOpen, Cpu, Play, Layers, X } from 'lucide-react';
import { useState } from 'react';

interface HelpModalProps {
  initialTab: 'hdl' | 'asm';
  onClose: () => void;
  onLoadVanillaHdlDemo: () => void;
  onLoadVanillaAsmDemo: () => void;
}

export function HelpModal({
  initialTab,
  onClose,
  onLoadVanillaHdlDemo,
  onLoadVanillaAsmDemo,
}: HelpModalProps) {
  const [tab, setTab] = useState<'hdl' | 'asm'>(initialTab);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-100">Cheatsheet &amp; Test Reference</h2>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('hdl')}
                className={`flex items-center gap-1 rounded-md px-3 py-1 font-medium transition ${
                  tab === 'hdl' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                HDL Guide
              </button>
              <button
                type="button"
                onClick={() => setTab('asm')}
                className={`flex items-center gap-1 rounded-md px-3 py-1 font-medium transition ${
                  tab === 'asm' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                ASM Guide
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-5 overflow-y-auto p-5 text-sm text-slate-300">
          {tab === 'hdl' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                <div>
                  <div className="font-semibold text-emerald-300">Try the Vanilla HDL Demo</div>
                  <p className="text-xs text-slate-300">
                    Loads a minimal <code className="font-mono-code">DemoGate</code> wrapper around primitive{' '}
                    <code className="font-mono-code">Nand</code> with a 4-row truth table.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onLoadVanillaHdlDemo();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  Load DemoGate Example
                </button>
              </div>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-100">HDL Syntax &amp; Wiring Rules</h3>
                <ul className="list-disc space-y-1 pl-5 text-xs text-slate-300">
                  <li>
                    Structure: <code className="font-mono-code">CHIP Name &#123; IN a, b[16]; OUT out[16]; PARTS: ... &#125;</code>
                  </li>
                  <li>
                    Bus slicing is LSB-first and inclusive: <code className="font-mono-code">a[0]</code> (LSB),{' '}
                    <code className="font-mono-code">a[0..7]</code> (low byte), <code className="font-mono-code">a[15]</code> (MSB).
                  </li>
                  <li>
                    <strong>Internal wires cannot be sub-bused:</strong> slice the part&apos;s output pin instead
                    (e.g., <code className="font-mono-code">out[0..7]=lowByte</code>).
                  </li>
                  <li>
                    Constants <code className="font-mono-code">true</code> (all 1s) and{' '}
                    <code className="font-mono-code">false</code> (all 0s) match any input slice width.
                  </li>
                  <li>
                    Fan-out on part outputs is supported: <code className="font-mono-code">out=out, out[15]=neg</code>.
                  </li>
                  <li>
                    Clocked chips sample inputs on <code className="font-mono-code">tick</code> (time <code className="font-mono-code">t+</code>) and update outputs on{' '}
                    <code className="font-mono-code">tock</code> (time <code className="font-mono-code">t+1</code>).
                  </li>
                </ul>
              </section>

              <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <h3 className="mb-1.5 text-sm font-semibold text-emerald-300">
                  Visual Schematic &amp; Live Sim Controls
                </h3>
                <ul className="list-disc space-y-1 pl-5 text-slate-300">
                  <li>
                    <strong>Wiring:</strong> Drag or click ports in either direction (source → target or target → source); press <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Esc</kbd> or right-click to cancel.
                  </li>
                  <li>
                    <strong>Navigation &amp; Layout:</strong> Scroll mouse wheel to zoom toward the cursor, drag empty canvas to pan, and drag gates or individual <code className="font-mono-code">IN</code>/<code className="font-mono-code">OUT</code> terminals freely.
                  </li>
                  <li>
                    <strong>Editing &amp; Precision:</strong> Double-click an internal wire label to rename it, use <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Shift</kbd>+Click or marquee drag for multi-select, toggle <strong>Grid Snap</strong> for aligned placement, and inspect live signal values directly on wires in <strong>Live Sim</strong> mode.
                  </li>
                </ul>
              </section>

              <section className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-emerald-300">
                    Format 1: Custom .hdltest / .json
                  </div>
                  <pre className="overflow-x-auto font-mono-code text-[11px] leading-relaxed text-slate-300">
{`NAME: My Chip Suite
CHIP: DemoGate
ALLOWED_PARTS: Nand

STEP Row 0
IN: a=0, b=0
EVAL
EXPECT: out=1

STEP Clocked Check
IN: in=42, load=1
TICK
EXPECT: out=*
TOCK`}
                  </pre>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-sky-300">
                    Format 2: Standard .tst + .cmp
                  </div>
                  <pre className="overflow-x-auto font-mono-code text-[11px] leading-relaxed text-slate-300">
{`load DemoGate.hdl,
output-file DemoGate.out,
compare-to DemoGate.cmp,
output-list a%B3.1.3 b%B3.1.3 out%B3.1.3;

set a 0, set b 0, eval, output;
set a 1, set b 1, eval, output;`}
                  </pre>
                  <p className="mt-2 text-[11px] text-slate-400">
                    Supports <code className="font-mono-code">time%S1.3.1</code>, <code className="font-mono-code">%B/%D/%X</code>,{' '}
                    <code className="font-mono-code">repeat N &#123; ... &#125;</code>, <code className="font-mono-code">ROM32K load</code>, and{' '}
                    <code className="font-mono-code">*</code> wildcards in <code className="font-mono-code">.cmp</code>.
                  </p>
                </div>
              </section>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5">
                <div>
                  <div className="font-semibold text-sky-300">Try the Vanilla ASM Demo</div>
                  <p className="text-xs text-slate-300">
                    Loads a positive-number array counter (<code className="font-mono-code">RAM[100]</code> of length{' '}
                    <code className="font-mono-code">R0</code> → count in <code className="font-mono-code">R1</code>) with test suite.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onLoadVanillaAsmDemo();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  Load Positive Count Example
                </button>
              </div>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-100">
                  16-Bit Assembly Instruction Set &amp; Termination Rule
                </h3>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                    <div className="mb-1 font-semibold text-slate-200">Canonical Infinite Loop (Required)</div>
                    <p className="mb-2 text-slate-400">
                      Standard tests require halting inside an explicit infinite loop. Falling past the end of ROM fails with{' '}
                      <code className="font-mono-code text-rose-300">MISSING_LOOP</code>.
                    </p>
                    <pre className="rounded bg-slate-900 p-2 font-mono-code text-[11px] text-amber-300">
{`(END)
@END
0;JMP`}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                    <div className="mb-1 font-semibold text-slate-200">Valid ALU Mnemonics</div>
                    <p className="font-mono-code text-[11px] leading-relaxed text-slate-300">
                      0, 1, -1, D, A, M, !D, !A, !M, -D, -A, -M, D+1, A+1, M+1, D-1, A-1, M-1, D+A, D+M, D-A, D-M, A-D, M-D, D&amp;A, D&amp;M, D|A, D|M
                    </p>
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      Predefined: <code className="font-mono-code">R0..R15</code>, <code className="font-mono-code">SP=0</code>,{' '}
                      <code className="font-mono-code">LCL=1</code>, <code className="font-mono-code">ARG=2</code>,{' '}
                      <code className="font-mono-code">THIS=3</code>, <code className="font-mono-code">THAT=4</code>,{' '}
                      <code className="font-mono-code">SCREEN=16384</code>, <code className="font-mono-code">KBD=24576</code>.
                    </p>
                  </div>
                </div>
              </section>

              <section className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <h3 className="mb-1.5 text-sm font-semibold text-sky-300">
                  Live Debugger &amp; Breakpoints
                </h3>
                <ul className="list-disc space-y-1 pl-5 text-slate-300">
                  <li>
                    <strong>Breakpoints:</strong> Click the left gutter in the ASM editor or any row dot in the <strong>ROM</strong> table to toggle red breakpoints; <strong>Run</strong> and <strong>Fast Run</strong> pause automatically when PC hits a breakpoint.
                  </li>
                  <li>
                    <strong>Variable Watch (<code className="font-mono-code">16(var)</code>):</strong> Allocated variables starting at RAM 16 appear as inline-editable watch pills (and <code className="font-mono-code">addr(name)</code> rows in RAM) that highlight whenever written.
                  </li>
                  <li>
                    <strong>Live Step Trace &amp; Test Loader:</strong> Watch the last executed instruction, next instruction, and changed registers step-by-step, or use <strong>Load Test</strong> to seed any test case&apos;s RAM/phases straight into the live CPU.
                  </li>
                </ul>
              </section>

              <section className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-emerald-300">
                    Format 1: Custom .hacktest / .json
                  </div>
                  <pre className="overflow-x-auto font-mono-code text-[11px] leading-relaxed text-slate-300">
{`MAX_CYCLES: 10000

TEST Array & Range Check
IN: R0=3, RAM[100]=[5, -2, 9]
EXPECT: R1=2

TEST Continuous I/O Multi-Step
STEP 5000
IN: KBD=65
EXPECT: RAM[16384..16399]=-1
STEP 5000
IN: KBD=0
EXPECT: RAM[16384..16399]=0`}
                  </pre>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-sky-300">
                    Format 2: Standard .tst + .cmp
                  </div>
                  <pre className="overflow-x-auto font-mono-code text-[11px] leading-relaxed text-slate-300">
{`load Program.asm,
output-file Program.out,
compare-to Program.cmp,
output-list RAM[0]%D2.6.2 RAM[1]%D2.6.2;

set PC 0, set RAM[0] 5;
repeat 120 {
  ticktock;
}
output;`}
                  </pre>
                  <p className="mt-2 text-[11px] text-slate-400">
                    Shortcut: Press <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px]">Ctrl/Cmd + Enter</kbd> to run tests. Drag-and-drop files anywhere to load them.
                  </p>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
