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
                    <strong>Editing &amp; Precision:</strong> Use <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl</kbd>/<kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Shift</kbd>+Click or marquee drag for multi-select, <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl+C</kbd>/<kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl+V</kbd> to duplicate gate sub-circuits, <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl+Z</kbd>/<kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl+Shift+Z</kbd> for Undo/Redo, hover any wire for its HDL name/value tooltip, and toggle <strong>Snap</strong> (16px grid) or <strong>Focus</strong> (trace full fan-out net). Custom layouts persist automatically.
                  </li>
                  <li>
                    <strong>Live Sim &amp; Export:</strong> Inspect live wire values, click <code className="font-mono-code">IN</code> value pills to toggle inputs, step through tests or click <strong>Jump to Fail</strong> (toggleable in Settings), and export diagrams as <strong>SVG</strong> or 2× <strong>PNG</strong>.
                  </li>
                  <li>
                    <strong>Writing | Trace | Translate:</strong> When a loaded pack includes drills or translation tracks, switch between <strong>Writing</strong> (curriculum levels), <strong>Trace</strong> (truth tables, clock-cycle traces, analysis), and <strong>Translate</strong> (spec/Boolean-to-HDL code challenges + reverse/quick Boolean equivalence drills accepting <code className="font-mono-code">!</code>, <code className="font-mono-code">~</code>, <code className="font-mono-code">&apos;</code>, <code className="font-mono-code">&amp;</code>, <code className="font-mono-code">*</code>, <code className="font-mono-code">|</code>, <code className="font-mono-code">+</code>, <code className="font-mono-code">^</code>).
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

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-100">
                  Hack ASM Quick Reference
                </h3>

                {/* Instruction Syntax */}
                <div className="grid gap-2.5 md:grid-cols-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1 font-semibold text-sky-300">A-Instruction</div>
                    <code className="font-mono-code text-amber-300">@value</code>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Loads a 15-bit constant or symbol address into register{' '}
                      <code className="font-mono-code text-slate-200">A</code> (
                      <code className="font-mono-code text-slate-200">M</code> then refers to{' '}
                      <code className="font-mono-code text-slate-200">RAM[A]</code>).
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1 font-semibold text-emerald-300">C-Instruction</div>
                    <code className="font-mono-code text-amber-300">dest=comp;jump</code>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Computes <code className="font-mono-code text-slate-200">comp</code>, stores in{' '}
                      <code className="font-mono-code text-slate-200">dest</code>, and jumps if{' '}
                      <code className="font-mono-code text-slate-200">jump</code> holds. Both{' '}
                      <code className="font-mono-code text-slate-200">dest=</code> and{' '}
                      <code className="font-mono-code text-slate-200">;jump</code> are optional.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1 font-semibold text-amber-300">ROM Label</div>
                    <code className="font-mono-code text-amber-300">(LABEL)</code>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Marks the ROM address of the next instruction (takes 0 ROM slots) for{' '}
                      <code className="font-mono-code text-slate-200">@LABEL</code> jumps.
                    </p>
                  </div>
                </div>

                {/* Mnemonics Tables: dest, comp, jump */}
                <div className="grid gap-2.5 md:grid-cols-3 text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1.5 font-semibold text-slate-200">
                      <code className="font-mono-code text-emerald-300">dest</code> (store result)
                    </div>
                    <table className="w-full font-mono-code text-[11px]">
                      <tbody className="divide-y divide-slate-800/70 text-slate-300">
                        <tr><td className="py-0.5 text-slate-500">omitted</td><td className="py-0.5 text-right text-slate-400">not stored</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">M</td><td className="py-0.5 text-right text-slate-400">RAM[A]</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">D</td><td className="py-0.5 text-right text-slate-400">D</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">MD</td><td className="py-0.5 text-right text-slate-400">RAM[A], D</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">A</td><td className="py-0.5 text-right text-slate-400">A</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">AM</td><td className="py-0.5 text-right text-slate-400">A, RAM[A]</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">AD</td><td className="py-0.5 text-right text-slate-400">A, D</td></tr>
                        <tr><td className="py-0.5 text-emerald-300">AMD</td><td className="py-0.5 text-right text-slate-400">A, RAM[A], D</td></tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1.5 font-semibold text-slate-200">
                      <code className="font-mono-code text-sky-300">comp</code> (28 ALU ops)
                    </div>
                    <div className="space-y-1.5 text-[11px]">
                      <div>
                        <span className="text-slate-500">Constants:</span>{' '}
                        <code className="font-mono-code text-slate-200">0, 1, -1</code>
                      </div>
                      <div>
                        <span className="text-slate-500">Unary:</span>{' '}
                        <code className="font-mono-code text-slate-200">D, A, M, !D, !A, !M, -D, -A, -M</code>
                      </div>
                      <div>
                        <span className="text-slate-500">Inc/Dec:</span>{' '}
                        <code className="font-mono-code text-slate-200">D+1, A+1, M+1, D-1, A-1, M-1</code>
                      </div>
                      <div>
                        <span className="text-slate-500">Binary:</span>{' '}
                        <code className="font-mono-code text-slate-200">
                          D+A, D+M, D-A, D-M, A-D, M-D, D&amp;A, D&amp;M, D|A, D|M
                        </code>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="mb-1.5 font-semibold text-slate-200">
                      <code className="font-mono-code text-rose-300">jump</code> (branch to A)
                    </div>
                    <table className="w-full font-mono-code text-[11px]">
                      <tbody className="divide-y divide-slate-800/70 text-slate-300">
                        <tr><td className="py-0.5 text-rose-300">JGT</td><td className="py-0.5 text-right text-slate-400">out &gt; 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JEQ</td><td className="py-0.5 text-right text-slate-400">out = 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JGE</td><td className="py-0.5 text-right text-slate-400">out ≥ 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JLT</td><td className="py-0.5 text-right text-slate-400">out &lt; 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JNE</td><td className="py-0.5 text-right text-slate-400">out ≠ 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JLE</td><td className="py-0.5 text-right text-slate-400">out ≤ 0</td></tr>
                        <tr><td className="py-0.5 text-rose-300">JMP</td><td className="py-0.5 text-right text-slate-400">always</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Predefined Symbols, Variables RAM 16+, and Infinite Loop Rule */}
                <div className="grid gap-3 md:grid-cols-2 text-xs">
                  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                    <div className="font-semibold text-slate-200">
                      Predefined Symbols &amp; Variables (<code className="font-mono-code text-violet-300">RAM 16+</code>)
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      <code className="font-mono-code text-sky-300">R0</code>–<code className="font-mono-code text-sky-300">R15</code> (0–15),{' '}
                      <code className="font-mono-code text-sky-300">SP</code> (0),{' '}
                      <code className="font-mono-code text-sky-300">LCL</code> (1),{' '}
                      <code className="font-mono-code text-sky-300">ARG</code> (2),{' '}
                      <code className="font-mono-code text-sky-300">THIS</code> (3),{' '}
                      <code className="font-mono-code text-sky-300">THAT</code> (4),{' '}
                      <code className="font-mono-code text-sky-300">SCREEN</code> (16384–24575),{' '}
                      <code className="font-mono-code text-sky-300">KBD</code> (24576).
                    </p>
                    <div className="rounded border border-violet-500/30 bg-violet-500/10 p-2 text-[11px] text-violet-100">
                      <strong>Variables:</strong> Any new <code className="font-mono-code">@name</code> symbol that is not predefined and not declared as{' '}
                      <code className="font-mono-code">(name)</code> is automatically assigned a RAM address starting at{' '}
                      <strong>16</strong> (<code className="font-mono-code">16</code>, <code className="font-mono-code">17</code>, <code className="font-mono-code">18</code>, …) in order of first appearance — displayed as{' '}
                      <code className="font-mono-code text-violet-200">16(name)</code> in the Debugger&apos;s Variables Watch and RAM Inspector.
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                    <div className="mb-1 font-semibold text-slate-200">Canonical Infinite Loop (Required)</div>
                    <p className="mb-2 text-[11px] text-slate-400">
                      Standard tests require halting inside an explicit infinite loop. Falling past the end of ROM fails with{' '}
                      <code className="font-mono-code text-rose-300">MISSING_LOOP</code>.
                    </p>
                    <pre className="rounded bg-slate-900 p-2 font-mono-code text-[11px] text-amber-300">
{`(END)
@END
0;JMP`}
                    </pre>
                    <p className="mt-2 text-[11px] text-slate-400">
                      <strong>Autocomplete:</strong> Type <code className="font-mono-code">@</code> (for file <code className="font-mono-code">(LABEL)</code>s &amp; <code className="font-mono-code">RAM 16+</code> variables) or <code className="font-mono-code">;</code> (for jump mnemonics) — or press{' '}
                      <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-[10px]">Ctrl+Space</kbd>. Toggleable in <strong>Settings</strong>.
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
                    <strong>Step Back &amp; 16-Bit Binary View:</strong> Use <strong>Step Back</strong> (500-cycle undo buffer) to rewind execution; inspect grouped 16-bit binary directly on <code className="font-mono-code">A</code>/<code className="font-mono-code">D</code>/<code className="font-mono-code">M</code> cards and on hover over RAM rows or variable pills.
                  </li>
                  <li>
                    <strong>Live Step Trace &amp; Test Loader:</strong> Watch the last executed instruction, next instruction, and changed registers step-by-step, or use <strong>Load Test</strong> to seed any test case&apos;s RAM/phases straight into the live CPU.
                  </li>
                  <li>
                    <strong>Writing | Trace | Translate:</strong> When a loaded pack includes ASM drills or translation tracks, switch between <strong>Writing</strong> (curriculum levels), <strong>Trace</strong> (execution tracing, what-if diffs, symbols &amp; 16-bit binary encoding), and <strong>Translate</strong> (full Pseudocode → ASM IDE levels with highlighted exam pseudocode sheets + reverse/quick fill-in-the-blank drills).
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
