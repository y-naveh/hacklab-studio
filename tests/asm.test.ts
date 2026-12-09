import { describe, expect, it } from 'vitest';
import { assemble, COMP_TABLE, DEST_TABLE, JUMP_TABLE } from '../src/core/asm/assembler';
import { getAsmCompletions } from '../src/core/asm/asmAutocomplete';
import { CPU_HISTORY_CAPACITY, HackCPU, SCREEN_BASE, SCREEN_WORDS } from '../src/core/asm/cpu';
import { toBin16Grouped } from '../src/components/asm/AsmDebuggerPanel';
import { runTestSuite, runTestSuiteAsync } from '../src/core/asm/runner';
import {
  VANILLA_ASM_SAMPLE_CMP,
  VANILLA_ASM_SAMPLE_CODE,
  VANILLA_ASM_SAMPLE_HACKTEST,
  VANILLA_ASM_SAMPLE_TST,
} from '../src/core/asm/samples';
import {
  parseTestFile,
  serializeHackTest,
  serializeJson,
} from '../src/core/asm/testParser';
import { runAsmTstScript } from '../src/core/asm/tstRunner';

describe('ASM Assembler & CPU', () => {
  it('assembles all 28 comp, 7 dest, and 7 jump mnemonics accurately', () => {
    const lines: string[] = [];
    for (const comp of Object.keys(COMP_TABLE)) {
      lines.push(`D=${comp}`);
    }
    for (const dest of Object.keys(DEST_TABLE)) {
      lines.push(`${dest}=D`);
    }
    for (const jump of Object.keys(JUMP_TABLE)) {
      lines.push(`D;${jump}`);
    }
    const res = assemble(lines.join('\n'));
    expect(res.ok).toBe(true);
    expect(res.rom.length).toBe(28 + 7 + 7);
    expect(res.errors).toHaveLength(0);
  });

  it('rejects illegal ALU mnemonics and out-of-range constants with line numbers', () => {
    const bad = [
      '@32768',
      '@-1',
      'D=D+D',
      'D=M+M',
      'D=A+A',
      'D=A+D',
      'MDX=0',
      '0;JXYZ',
    ].join('\n');
    const res = assemble(bad);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBe(8);
    expect(res.errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('allocates variables from RAM[16] and resolves labels', () => {
    const res = assemble(`
      @alpha
      M=1
      @beta
      M=0
      (END)
      @END
      0;JMP
    `);
    expect(res.ok).toBe(true);
    expect(res.variables).toEqual([
      { name: 'alpha', address: 16, firstLine: 2 },
      { name: 'beta', address: 17, firstLine: 4 },
    ]);
    expect(res.labels.END).toBe(4);
  });

  it('handles simultaneous A/D/M/PC writes sampling pre-edge A', () => {
    const res = assemble(`
      @10
      D=A
      @5
      AM=D+1
      (END)
      @END
      0;JMP
    `);
    expect(res.ok).toBe(true);
    const cpu = new HackCPU(res.rom);
    cpu.step(); // @10
    cpu.step(); // D=A (10)
    cpu.step(); // @5
    cpu.step(); // AM=D+1 -> RAM[5]=11, A=11
    expect(cpu.readRam(5)).toBe(11);
    expect(cpu.A).toBe(11);
  });

  it('pauses cleanly at ROM breakpoints and resumes without stalling on 0 steps', () => {
    const res = assemble(`
      @3
      D=A
      @counter
      M=D
      (LOOP)
      @counter
      MD=M-1
      @LOOP
      D;JGT
      (END)
      @END
      0;JMP
    `);
    expect(res.ok).toBe(true);
    const cpu = new HackCPU(res.rom);
    const loopPc = res.labels.LOOP; // PC = 4
    const breakpoints = new Set<number>([loopPc]);

    // First run hits breakpoint at LOOP before executing PC=4
    const r1 = cpu.runBatch(100, { breakpoints, stopOnHaltLoop: true });
    expect(r1.stopped).toBe(true);
    expect(r1.reason).toBe('breakpoint');
    expect(cpu.PC).toBe(loopPc);
    expect(cpu.readRam(16)).toBe(3);

    // Resuming from LOOP executes the loop iteration and hits LOOP again on next iteration
    const r2 = cpu.runBatch(100, { breakpoints, stopOnHaltLoop: true });
    expect(r2.stopped).toBe(true);
    expect(r2.reason).toBe('breakpoint');
    expect(r2.steps).toBeGreaterThan(0);
    expect(cpu.PC).toBe(loopPc);
    expect(cpu.readRam(16)).toBe(2);

    // Works even with batchSize=1 (slow Run mode)
    const r3 = cpu.runBatch(1, { breakpoints: new Set<number>([loopPc + 1]) });
    expect(r3.stopped).toBe(true);
    expect(r3.reason).toBe('breakpoint');
    expect(r3.steps).toBe(1);
    expect(cpu.PC).toBe(loopPc + 1);
  });
});

describe('ASM Execution Modes, Ranges & Efficiency Grader', () => {
  it('distinguishes HALTED (Pattern A & B), MISSING_LOOP, and TIMEOUT', () => {
    const suiteRes = parseTestFile(`
      MAX_CYCLES: 50
      TEST Basic
      IN: R0=7
      EXPECT: R1=7
    `);
    expect(suiteRes.ok).toBe(true);
    const suite = suiteRes.suite!;

    // Pattern A: (END) / @END / 0;JMP
    const patA = assemble('@R0\nD=M\n@R1\nM=D\n(END)\n@END\n0;JMP');
    const resA = runTestSuite(patA, suite);
    expect(resA.allPassed).toBe(true);
    expect(resA.results[0].terminationPattern).toBe('A');

    // Pattern B: @END / (END) / 0;JMP
    const patB = assemble('@R0\nD=M\n@R1\nM=D\n@END\n(END)\n0;JMP');
    const resB = runTestSuite(patB, suite);
    expect(resB.allPassed).toBe(true);
    expect(resB.results[0].terminationPattern).toBe('B');

    // Missing infinite loop -> MISSING_LOOP
    const missing = assemble('@R0\nD=M\n@R1\nM=D');
    const resMiss = runTestSuite(missing, suite);
    expect(resMiss.allPassed).toBe(false);
    expect(resMiss.results[0].status).toBe('MISSING_LOOP');

    // Non-halting work loop -> TIMEOUT
    const spin = assemble('(L)\n@R1\nM=M+1\n@L\n0;JMP');
    const resTime = runTestSuite(spin, suite);
    expect(resTime.allPassed).toBe(false);
    expect(resTime.results[0].status).toBe('TIMEOUT');
  });

  it('round-trips .hacktest and .json including RUN_CYCLES, STEP, and RAM ranges', () => {
    const src = `
      NAME: Continuous IO Demo
      MAX_CYCLES: 20000
      TEST Single Timed
      RUN_CYCLES: 100
      IN: R0=3, RAM[100]=[1, 2, 3]
      EXPECT: RAM[200..225]=0

      TEST Multi Phase IO
      IN: R0=0
      STEP 80
      IN: KBD=65
      EXPECT: RAM[16384..16399]=-1
      STEP 80
      IN: KBD=0
      EXPECT: RAM[16384..16399]=0
    `;
    const p1 = parseTestFile(src, 'test.hacktest');
    expect(p1.ok).toBe(true);
    const serializedTxt = serializeHackTest(p1.suite!);
    const p2 = parseTestFile(serializedTxt, 'test.hacktest');
    expect(p2.ok).toBe(true);
    expect(p2.suite!.tests).toHaveLength(2);
    expect(p2.suite!.tests[0].runCycles).toBe(100);
    expect(p2.suite!.tests[1].steps).toHaveLength(2);

    const serializedJson = serializeJson(p2.suite!);
    const p3 = parseTestFile(serializedJson, 'test.json');
    expect(p3.ok).toBe(true);
    expect(p3.suite!.tests[1].steps?.[0].expect?.['RAM[16384..16399]']).toBe(-1);
  });

  it('produces compact range diffs for matching and >20 mismatched addresses', () => {
    const prog = assemble('@100\nM=1\n(END)\n@END\n0;JMP');
    expect(prog.ok).toBe(true);
    const passSuite = parseTestFile(`
      TEST Range Match
      IN: RAM[200..230]=7
      EXPECT: RAM[200..230]=7
    `).suite!;
    const passRun = runTestSuite(prog, passSuite);
    expect(passRun.allPassed).toBe(true);
    expect(passRun.results[0].diffs).toHaveLength(1);
    expect(passRun.results[0].diffs[0].wordCount).toBe(31);

    const failSuite = parseTestFile(`
      TEST Range Mismatch
      IN: RAM[200..230]=0
      EXPECT: RAM[200..230]=9
    `).suite!;
    const failRun = runTestSuite(prog, failSuite);
    expect(failRun.allPassed).toBe(false);
    // 20 individual rows + 1 omitted summary row = 21
    expect(failRun.results[0].diffs).toHaveLength(21);
    expect(failRun.results[0].diffs[20].summaryOnly).toBe(true);
    expect(failRun.results[0].diffs[20].label).toContain('...and 11 more mismatched addresses');
  });

  it('grades clean vanilla Positive Count >= 85 and penalizes sloppy code with line tips', () => {
    const suite = parseTestFile(VANILLA_ASM_SAMPLE_HACKTEST).suite!;
    const cleanAsm = assemble(VANILLA_ASM_SAMPLE_CODE);
    const cleanRes = runTestSuite(cleanAsm, suite);
    expect(cleanRes.allPassed).toBe(true);
    expect(cleanRes.efficiency).not.toBeNull();
    expect(cleanRes.efficiency!.score).toBeGreaterThanOrEqual(85);

    const sloppyCode = `
      @R1
      @R1
      M=0
      D=D
      @NEXT_INST
      0;JMP
      (NEXT_INST)
      @R0
      D=1
      D=M
      @END
      D;JLE
      @rem
      M=D
      @100
      D=A
      @ptr
      M=D
      (LOOP)
      @ptr
      A=M
      D=M
      @NOT_POS
      D;JLE
      @R1
      M=M+1
      (NOT_POS)
      @ptr
      M=M+1
      @rem
      MD=M-1
      @LOOP
      D;JGT
      (END)
      @END
      0;JMP
      // Unreachable dead code
      @999
      D=A
      @R5
      M=D
    `;
    const sloppyAsm = assemble(sloppyCode);
    const sloppyRes = runTestSuite(sloppyAsm, suite);
    expect(sloppyRes.allPassed).toBe(true);
    expect(sloppyRes.efficiency!.score).toBeLessThan(cleanRes.efficiency!.score - 15);
    expect(sloppyRes.efficiency!.tips.some((t) => t.line !== undefined)).toBe(true);
  });

  it('runs timed/multi-step continuous I/O tests without false headroom penalties', async () => {
    // Simple reactive loop: continuously mirrors KBD into R1
    const mirrorProg = assemble(`
      (POLL)
      @KBD
      D=M
      @R1
      M=D
      @POLL
      0;JMP
    `);
    const suite = parseTestFile(`
      TEST Mirror Keypresses
      STEP 40
      IN: KBD=65
      EXPECT: R1=65
      STEP 40
      IN: KBD=130
      EXPECT: R1=130
      STEP 40
      IN: KBD=0
      EXPECT: R1=0
    `).suite!;
    const res = await runTestSuiteAsync(mirrorProg, suite);
    expect(res.allPassed).toBe(true);
    expect(res.efficiency).not.toBeNull();
    const compactMetric = res.efficiency!.metrics.find((m) => m.id === 'compactness');
    expect(compactMetric?.score).toBe(20); // 10 ROM + 10 full headroom (zero false penalty)
  });

  it('supports calibrated Story Mode (50 base + 25 speed + 25 size) and Workbench (50+50)', () => {
    const cleanAsm = assemble(VANILLA_ASM_SAMPLE_CODE);
    const baseSuite = parseTestFile(VANILLA_ASM_SAMPLE_HACKTEST).suite!;

    const wbRun = runTestSuite(cleanAsm, {
      ...baseSuite,
      targets: { parSize: 50, optimalSize: 30, parCycles: 500, optimalCycles: 300 },
    });
    expect(wbRun.efficiency?.mode).toBe('calibrated');
    expect(wbRun.efficiency?.score).toBe(100);

    const storyRun = runTestSuite(cleanAsm, {
      ...baseSuite,
      targets: {
        parSize: 50,
        optimalSize: 30,
        parCycles: 500,
        optimalCycles: 300,
        correctnessBase: 50,
      },
    });
    expect(storyRun.efficiency?.mode).toBe('calibrated');
    expect(storyRun.efficiency?.score).toBe(100);
    expect(storyRun.efficiency?.metrics.find((m) => m.id === 'correctness')?.score).toBe(50);
  });
});

describe('ASM Standard .tst + .cmp Runner', () => {
  it('matches exact .cmp output and unlocks Automatic Efficiency Grader', () => {
    const asm = assemble(VANILLA_ASM_SAMPLE_CODE);
    const res = runAsmTstScript(asm, VANILLA_ASM_SAMPLE_TST, VANILLA_ASM_SAMPLE_CMP);
    expect(res.ok).toBe(true);
    expect(res.passed).toBe(true);
    expect(res.passedRows).toBe(2);
    expect(res.totalRows).toBe(2);
    expect(res.efficiency).not.toBeNull();
    expect(res.efficiency!.score).toBeGreaterThanOrEqual(80);
  });

  it('detects exact cell mismatches against .cmp', () => {
    const asm = assemble(VANILLA_ASM_SAMPLE_CODE);
    const wrongCmp = `|  RAM[0]  |  RAM[1]  |\n|       5  |       9  |\n|       3  |       3  |\n`;
    const res = runAsmTstScript(asm, VANILLA_ASM_SAMPLE_TST, wrongCmp);
    expect(res.ok).toBe(true);
    expect(res.passed).toBe(false);
    expect(res.passedRows).toBe(1);
    expect(res.rows[0].passed).toBe(false);
    expect(res.rows[0].cells[1].passed).toBe(false);
    expect(res.efficiency).toBeNull();
  });
});

describe('ASM Context-Aware Autocomplete', () => {
  it('suggests ONLY user-declared labels and RAM 16+ file variables after @ (no predefined symbols)', () => {
    const doc = [
      '@R0',
      'D=M',
      '@counter',
      'M=D',
      '@ptr',
      'M=0',
      '(LOOP)',
      '@',
      '(END)',
      '@END',
      '0;JMP',
    ].join('\n');
    const cursorOffset = doc.indexOf('@\n') + 1;
    const res = getAsmCompletions({ docText: doc, cursorOffset });

    expect(res.from).toBe(cursorOffset);
    expect(res.items.map((item) => item.label).sort()).toEqual(['END', 'LOOP', 'counter', 'ptr']);

    const byLabel = new Map(res.items.map((item) => [item.label, item]));
    expect(byLabel.get('LOOP')?.detail).toBe('label');
    expect(byLabel.get('END')?.detail).toBe('label');
    expect(byLabel.get('counter')?.detail).toBe('var · RAM 16');
    expect(byLabel.get('ptr')?.detail).toBe('var · RAM 17');

    // Predefined symbols must NOT appear
    expect(byLabel.has('R0')).toBe(false);
    expect(byLabel.has('R15')).toBe(false);
    expect(byLabel.has('SP')).toBe(false);
    expect(byLabel.has('SCREEN')).toBe(false);
    expect(byLabel.has('KBD')).toBe(false);

    // Typing @R or @SC returns empty when no matching user labels/vars exist
    expect(getAsmCompletions({ docText: '@R', cursorOffset: 2 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '@SC', cursorOffset: 3, explicit: true }).items).toEqual([]);

    // Filtered prefix on @co does not treat current half-typed line as a new variable
    const partialDoc = ['@counter', 'M=0', '@co'].join('\n');
    const partialRes = getAsmCompletions({
      docText: partialDoc,
      cursorOffset: partialDoc.length,
    });
    expect(partialRes.items.map((i) => i.label)).toEqual(['counter']);
    expect(partialRes.items[0].detail).toBe('var · RAM 16');
  });

  it('suggests all 7 jump mnemonics after ;', () => {
    const doc = 'D;';
    const res = getAsmCompletions({ docText: doc, cursorOffset: doc.length });
    expect(res.from).toBe(2);
    expect(res.items.map((i) => i.label).sort()).toEqual([
      'JEQ',
      'JGE',
      'JGT',
      'JLE',
      'JLT',
      'JMP',
      'JNE',
    ]);
    expect(res.items.find((i) => i.label === 'JMP')?.detail).toBe('unconditional');

    const filtered = getAsmCompletions({ docText: '0;JG', cursorOffset: 4 });
    expect(filtered.items.map((i) => i.label).sort()).toEqual(['JGE', 'JGT']);
  });

  it('suppresses autocomplete for = comp, C-instruction starts, numeric @literals, comments, label decls, and blank lines', () => {
    // No comp after '='
    expect(getAsmCompletions({ docText: 'D=', cursorOffset: 2 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: 'M=D+', cursorOffset: 4, explicit: true }).items).toEqual([]);

    // No dest= prefixes or jump idioms at C-instruction start
    expect(getAsmCompletions({ docText: 'D', cursorOffset: 1 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: 'AM', cursorOffset: 2, explicit: true }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '0', cursorOffset: 1, explicit: true }).items).toEqual([]);

    // No numeric literals after '@'
    expect(getAsmCompletions({ docText: '@123', cursorOffset: 4 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '@16384', cursorOffset: 6, explicit: true }).items).toEqual([]);

    // No suggestions inside // comments, (LABEL) decls, or blank lines
    expect(getAsmCompletions({ docText: '// @foo D;JMP', cursorOffset: 13 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '// @', cursorOffset: 4, explicit: true }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '(LO', cursorOffset: 3 }).items).toEqual([]);
    expect(getAsmCompletions({ docText: '   ', cursorOffset: 3, explicit: true }).items).toEqual([]);
  });
});

describe('ASM Debugger Step Back & 16-Bit Binary Formatting', () => {
  it('restores registers, PC, cycles, RAM, and Screen state accurately via stepBack()', () => {
    const asm = assemble(`
      @42
      D=A
      @16
      M=D
      @SCREEN
      M=-1
      D=D+1
      @16
      M=D
    `);
    expect(asm.ok).toBe(true);

    const cpu = new HackCPU(asm.rom);
    cpu.recordHistory = true;
    cpu.writeRam(16, 7);

    // Record exact snapshots before each step
    const snapshots: Array<{
      A: number;
      D: number;
      PC: number;
      cycles: number;
      ram16: number;
      screen0: number;
      lastWritten: number;
    }> = [];

    for (let i = 0; i < asm.instructions.length; i++) {
      snapshots.push({
        A: cpu.A,
        D: cpu.D,
        PC: cpu.PC,
        cycles: cpu.cycles,
        ram16: cpu.readRam(16),
        screen0: cpu.readRam(SCREEN_BASE),
        lastWritten: cpu.lastWrittenRamAddr,
      });
      expect(cpu.step(true).ok).toBe(true);
    }

    expect(cpu.cycles).toBe(9);
    expect(cpu.readRam(16)).toBe(43);
    expect(cpu.readRam(SCREEN_BASE)).toBe(-1);
    expect(cpu.screenNegOneCount).toBe(1);
    expect(cpu.screenZeroCount).toBe(SCREEN_WORDS - 1);
    expect(cpu.historyLength).toBe(9);
    expect(cpu.canStepBack).toBe(true);

    const screenVerBeforeUndo = cpu.screenVersion;

    // Step back all the way to cycle 0 and assert exact state restoration at every cycle
    for (let i = snapshots.length - 1; i >= 0; i--) {
      expect(cpu.stepBack()).toBe(true);
      const expected = snapshots[i];
      expect(cpu.A).toBe(expected.A);
      expect(cpu.D).toBe(expected.D);
      expect(cpu.PC).toBe(expected.PC);
      expect(cpu.cycles).toBe(expected.cycles);
      expect(cpu.readRam(16)).toBe(expected.ram16);
      expect(cpu.readRam(SCREEN_BASE)).toBe(expected.screen0);
      expect(cpu.lastWrittenRamAddr).toBe(expected.lastWritten);
    }

    expect(cpu.screenVersion).toBeGreaterThan(screenVerBeforeUndo);
    expect(cpu.screenNegOneCount).toBe(0);
    expect(cpu.screenZeroCount).toBe(SCREEN_WORDS);
    expect(cpu.canStepBack).toBe(false);
    expect(cpu.historyLength).toBe(0);
    expect(cpu.stepBack()).toBe(false);
  });

  it('caps history cleanly at 500-step ring buffer capacity and stays disabled by default', () => {
    const asm = assemble(`
      (LOOP)
      @16
      M=M+1
      @LOOP
      0;JMP
    `);
    expect(asm.ok).toBe(true);

    // Default recordHistory === false keeps zero history overhead
    const fastCpu = new HackCPU(asm.rom);
    fastCpu.runBatch(50);
    expect(fastCpu.historyLength).toBe(0);
    expect(fastCpu.canStepBack).toBe(false);

    // Enabled history caps at CPU_HISTORY_CAPACITY (500) and rewinds accurately after wraparound
    const dbgCpu = new HackCPU(asm.rom);
    dbgCpu.recordHistory = true;
    const totalCycles = CPU_HISTORY_CAPACITY + 40; // 540 cycles (4 cycles per loop iteration = 135 iterations)
    dbgCpu.runBatch(totalCycles, { trackModified: true });

    expect(dbgCpu.cycles).toBe(totalCycles);
    expect(dbgCpu.readRam(16)).toBe(totalCycles / 4);
    expect(dbgCpu.historyLength).toBe(CPU_HISTORY_CAPACITY);

    let rewound = 0;
    while (dbgCpu.stepBack()) {
      rewound++;
    }
    expect(rewound).toBe(CPU_HISTORY_CAPACITY);
    expect(dbgCpu.cycles).toBe(40);
    expect(dbgCpu.readRam(16)).toBe(10); // 40 / 4 = 10 increments
    expect(dbgCpu.canStepBack).toBe(false);
    expect(dbgCpu.stepBack()).toBe(false);

    // reset() clears history cleanly
    dbgCpu.runBatch(12);
    expect(dbgCpu.historyLength).toBe(12);
    dbgCpu.reset();
    expect(dbgCpu.historyLength).toBe(0);
    expect(dbgCpu.canStepBack).toBe(false);
  });

  it('formats 16-bit signed values into 4x4 grouped binary strings', () => {
    expect(toBin16Grouped(0)).toBe('0000 0000 0000 0000');
    expect(toBin16Grouped(5)).toBe('0000 0000 0000 0101');
    expect(toBin16Grouped(16384)).toBe('0100 0000 0000 0000');
    expect(toBin16Grouped(-1)).toBe('1111 1111 1111 1111');
    expect(toBin16Grouped(-32768)).toBe('1000 0000 0000 0000');
  });
});
