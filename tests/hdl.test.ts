import { describe, expect, it } from 'vitest';
import { assemble } from '../src/core/asm/assembler';
import { parseHDL } from '../src/core/hdl/hdlParser';
import { runHdlTests } from '../src/core/hdl/runner';
import {
  VANILLA_HDL_SAMPLE_CMP,
  VANILLA_HDL_SAMPLE_CODE,
  VANILLA_HDL_SAMPLE_HDLTEST,
  VANILLA_HDL_SAMPLE_TST,
} from '../src/core/hdl/samples';
import { compileHDL } from '../src/core/hdl/simulator';
import {
  parseHdlSuiteFile,
  serializeHdlJson,
  serializeHdlTest,
} from '../src/core/hdl/testParser';
import { runHdlTstScript } from '../src/core/hdl/tstRunner';

describe('HDL Parser, Validator & Behavioral Simulator', () => {
  it('parses comments, optional IN/OUT, and rejects BUILTIN', () => {
    const ok = parseHDL(`
      /** Block doc */
      CHIP Minimal {
        // single-line comment
        IN a[16];
        OUT b;
        PARTS:
        Or8Way(in=a[0..7], out=b);
      }
    `);
    expect(ok.diagnostics).toHaveLength(0);
    expect(ok.chip?.name).toBe('Minimal');

    const badBuiltin = parseHDL(`
      CHIP Cheat {
        IN a;
        OUT out;
        BUILTIN Not;
      }
    `);
    expect(badBuiltin.diagnostics.some((d) => d.code === 'PARSE_DISALLOWED_BUILTIN')).toBe(true);
  });

  it('strictly rejects sub-busing on internal wires', () => {
    const res = compileHDL(`
      CHIP BadWireSlice {
        IN a[16];
        OUT out;
        PARTS:
        Not16(in=a, out=inv);
        Not(in=inv[0], out=out);
      }
    `);
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === 'SUBBUS_INTERNAL')).toBe(true);
  });

  it('supports tick/tock separation on clocked chips and zero false cycles on partial probes', () => {
    // Synthetic 1-bit clocked wrapper around DFF
    const dffWrap = compileHDL(`
      CHIP DelayBit {
        IN in;
        OUT out;
        PARTS:
        DFF(in=in, out=out);
      }
    `);
    expect(dffWrap.ok).toBe(true);
    const sim = dffWrap.simulator!;
    expect(sim.getOutput('out')).toBe(0);
    sim.setInput('in', 1);
    sim.tick();
    expect(sim.timeLabel).toBe('0+');
    expect(sim.getOutput('out')).toBe(0); // output unchanged at t+
    sim.tock();
    expect(sim.timeLabel).toBe('1');
    expect(sim.getOutput('out')).toBe(1); // output updated at t+1

    // Partial probe 1: ROM32K + CPU only (no Memory) — verifies zero combinational cycles
    const romCpu = compileHDL(`
      CHIP RomCpuProbe {
        IN reset;
        OUT outM[16], writeM, addressM[15];
        PARTS:
        ROM32K(address=pc, out=instr);
        CPU(inM=false, instruction=instr, reset=reset, outM=outM, writeM=writeM, addressM=addressM, pc=pc);
      }
    `);
    expect(romCpu.ok).toBe(true);
    expect(romCpu.diagnostics).toHaveLength(0);

    const prog = assemble('@7\nD=A\n@0\nM=D\n(END)\n@END\n0;JMP');
    expect(prog.ok).toBe(true);
    const rcSim = romCpu.simulator!;
    rcSim.loadRom(prog.rom);
    rcSim.runCycles(3); // executed @7, D=A, @0 -> now at M=D
    expect(rcSim.getOutput('outM')).toBe(7);
    expect(rcSim.getOutput('writeM')).toBe(1);
    expect(rcSim.getOutput('addressM')).toBe(0);
    expect(rcSim.getCpuRegisters()?.D).toBe(7);
    rcSim.runCycles(4); // enters (END) loop
    expect(rcSim.getCpuRegisters()?.D).toBe(7);

    // Partial probe 2: CPU + Memory only (no ROM32K) — verifies zero combinational cycles and RAM read/write
    const cpuMem = compileHDL(`
      CHIP CpuMemProbe {
        IN instr[16], reset;
        OUT memOut[16];
        PARTS:
        CPU(inM=memVal, instruction=instr, reset=reset, outM=outM, writeM=writeM, addressM=addrM, pc=pcOut);
        Memory(in=outM, load=writeM, address=addrM, out=memVal, out=memOut);
      }
    `);
    expect(cpuMem.ok).toBe(true);
    expect(cpuMem.diagnostics).toHaveLength(0);

    const seq = assemble('@11\nD=A\n@5\nM=D\n@0\nD=A\n@5\nD=M');
    expect(seq.ok).toBe(true);
    const cmSim = cpuMem.simulator!;
    for (let i = 0; i < seq.rom.length; i++) {
      cmSim.setInput('instr', seq.rom[i]);
      cmSim.tickTock();
    }
    expect(cmSim.getRam(5)).toBe(11);
    expect(cmSim.getOutput('memOut')).toBe(11);
    expect(cmSim.getCpuRegisters()?.D).toBe(11);
  });

  it('supports custom workspace .hdl dependency chips', () => {
    const customChips = {
      DemoHelper: `
        CHIP DemoHelper {
          IN x, y;
          OUT z;
          PARTS:
          Nand(a=x, b=y, out=z);
        }
      `,
    };
    const res = compileHDL(
      `
      CHIP OuterChip {
        IN a, b;
        OUT out;
        PARTS:
        DemoHelper(x=a, y=b, z=out);
      }
    `,
      { customChips }
    );
    expect(res.ok).toBe(true);
    res.simulator!.setInput('a', 1);
    res.simulator!.setInput('b', 1);
    res.simulator!.eval();
    expect(res.simulator!.getOutput('out')).toBe(0);
  });

  it('enforces allowedParts and maxPartInstances and runs DemoGate sample', () => {
    const parsed = parseHdlSuiteFile(VANILLA_HDL_SAMPLE_HDLTEST);
    expect(parsed.ok).toBe(true);
    const suite = parsed.suite!;

    const run = runHdlTests(VANILLA_HDL_SAMPLE_CODE, {
      expectedName: suite.chipName,
      steps: suite.steps,
      allowedParts: ['Nand'],
      maxPartInstances: { Nand: 1 },
    });
    expect(run.compiled).toBe(true);
    expect(run.passed).toBe(true);
    expect(run.passedSteps).toBe(4);

    // Disallowed part error
    const disallowed = runHdlTests(VANILLA_HDL_SAMPLE_CODE, {
      steps: suite.steps,
      allowedParts: ['Mux'],
    });
    expect(disallowed.compiled).toBe(false);
    expect(disallowed.diagnostics.some((d) => d.code === 'DISALLOWED_PART')).toBe(true);

    // Max instances exceeded (two parallel Nand gates driving separate outputs)
    const tooMany = compileHDL(
      `
      CHIP ParallelNands {
        IN a, b;
        OUT out1, out2;
        PARTS:
        Nand(a=a, b=b, out=out1);
        Nand(a=a, b=b, out=out2);
      }
    `,
      { allowedParts: ['Nand'], maxPartInstances: { Nand: 1 } }
    );
    expect(tooMany.ok).toBe(false);
    expect(tooMany.diagnostics.some((d) => d.code === 'MAX_INSTANCES_EXCEEDED')).toBe(true);
  });

  it('round-trips .hdltest and .json suites cleanly', () => {
    const p1 = parseHdlSuiteFile(`
      NAME: Seq Test
      CHIP: DelayBit
      ALLOWED_PARTS: DFF
      MAX_PARTS: DFF=1
      PAR_GATES: 2
      OPTIMAL_GATES: 1
      PAR_DEPTH: 2
      OPTIMAL_DEPTH: 1

      STEP Sample 1
      IN: in=1
      TICK
      EXPECT: out=*

      STEP Commit 1
      TOCK
      EXPECT: out=1
    `);
    expect(p1.ok).toBe(true);
    const txt = serializeHdlTest(p1.suite!);
    const p2 = parseHdlSuiteFile(txt, 's.hdltest');
    expect(p2.ok).toBe(true);
    expect(p2.suite!.steps).toHaveLength(2);
    expect(p2.suite!.steps[0].expect?.out).toBe('*');

    const json = serializeHdlJson(p2.suite!);
    const p3 = parseHdlSuiteFile(json, 's.json');
    expect(p3.ok).toBe(true);
    expect(p3.suite!.targets?.optimalGates).toBe(1);
  });
});

describe('HDL Standard .tst + .cmp Runner', () => {
  it('runs DemoGate .tst + .cmp with exact match and detects mismatch', () => {
    const passRes = runHdlTstScript(
      VANILLA_HDL_SAMPLE_CODE,
      VANILLA_HDL_SAMPLE_TST,
      VANILLA_HDL_SAMPLE_CMP
    );
    expect(passRes.compiled).toBe(true);
    expect(passRes.passed).toBe(true);
    expect(passRes.passedRows).toBe(4);

    const badCmp = VANILLA_HDL_SAMPLE_CMP.replace('|   1   |   1   |   0   |', '|   1   |   1   |   1   |');
    const failRes = runHdlTstScript(VANILLA_HDL_SAMPLE_CODE, VANILLA_HDL_SAMPLE_TST, badCmp);
    expect(failRes.passed).toBe(false);
    expect(failRes.rows[3].passed).toBe(false);
  });

  it('supports time%S1.3.1, %B literals, tick/tock, and * wildcard in .cmp', () => {
    const hdl = `
      CHIP DelayBit {
        IN in;
        OUT out;
        PARTS:
        DFF(in=in, out=out);
      }
    `;
    const tst = `
      load DelayBit.hdl,
      output-list time%S1.3.1 in%B2.1.2 out%B2.1.2;

      set in %B1, tick, output;
      tock, output;
      set in %B0, tick, output;
      tock, output;
    `;
    const cmp = `
      | time |  in | out |
      | 0+   |  1  |  *  |
      | 1    |  1  |  1  |
      | 1+   |  0  |  1  |
      | 2    |  0  |  0  |
    `;
    const res = runHdlTstScript(hdl, tst, cmp);
    expect(res.compiled).toBe(true);
    expect(res.passed).toBe(true);
    expect(res.rows.map((r) => r.cells[0].actualRaw)).toEqual(['0+', '1', '1+', '2']);
  });
});
