import { describe, expect, it } from 'vitest';
import { runLiveSimToFirstFail } from '../src/core/hdl/liveStep';
import { VANILLA_HDL_SAMPLE_CODE } from '../src/core/hdl/samples';
import {
  autoLayoutSchematic,
  evaluateSchematicEdgeSignals,
  extractGraphPinPositions,
  extractSchematicClipboard,
  getEdgeSignalNetKey,
  getNodeDimensions,
  getTerminalDimensions,
  hdlToSchematic,
  pasteSchematicClipboard,
  resolveSchematicChipSpec,
  SchematicGraph,
  schematicToHdl,
} from '../src/core/hdl/schematic';
import { compileHDL } from '../src/core/hdl/simulator';
import { HdlTestStep } from '../src/core/hdl/types';

describe('Bidirectional HDL <-> Schematic Compiler', () => {
  it('auto-names internal wires cleanly and supports fan-out, bus slices, and true/false constants', () => {
    const graph: SchematicGraph = {
      chipName: 'DualProbe',
      inputs: [
        { name: 'bus', width: 16 },
        { name: 'sel', width: 1 },
      ],
      outputs: [
        { name: 'outA', width: 1 },
        { name: 'outB', width: 1 },
      ],
      nodes: [
        { id: 'Nand_1', partName: 'Nand', x: 220, y: 60 },
        { id: 'Mux_1', partName: 'Mux', x: 460, y: 60 },
      ],
      edges: [
        // Slice 16-bit bus[0] -> Nand.a, constant true -> Nand.b
        {
          id: 'e1',
          source: { kind: 'chipIn', pin: 'bus', slice: { start: 0, end: 0 } },
          target: { kind: 'partPin', nodeId: 'Nand_1', pin: 'a' },
        },
        {
          id: 'e2',
          source: { kind: 'const', value: 'true' },
          target: { kind: 'partPin', nodeId: 'Nand_1', pin: 'b' },
        },
        // Fan-out from Nand_1.out -> chipOut outA AND Mux_1.a AND Mux_1.b
        {
          id: 'e3',
          source: { kind: 'partPin', nodeId: 'Nand_1', pin: 'out' },
          target: { kind: 'chipOut', pin: 'outA' },
        },
        {
          id: 'e4',
          source: { kind: 'partPin', nodeId: 'Nand_1', pin: 'out' },
          target: { kind: 'partPin', nodeId: 'Mux_1', pin: 'a' },
        },
        {
          id: 'e5',
          source: { kind: 'partPin', nodeId: 'Nand_1', pin: 'out' },
          target: { kind: 'partPin', nodeId: 'Mux_1', pin: 'b' },
        },
        {
          id: 'e6',
          source: { kind: 'chipIn', pin: 'sel' },
          target: { kind: 'partPin', nodeId: 'Mux_1', pin: 'sel' },
        },
        {
          id: 'e7',
          source: { kind: 'partPin', nodeId: 'Mux_1', pin: 'out' },
          target: { kind: 'chipOut', pin: 'outB' },
        },
      ],
    };

    const hdl = schematicToHdl(graph);
    expect(hdl).toContain('Nand(a=bus[0], b=true, out=outA, out=nand1_out);');
    expect(hdl).toContain('Mux(a=nand1_out, b=nand1_out, sel=sel, out=outB);');

    const compiled = compileHDL(hdl);
    expect(compiled.ok).toBe(true);
    const sim = compiled.simulator!;
    sim.setInput('bus', 0x0001);
    sim.setInput('sel', 0);
    sim.eval();
    expect(sim.getOutput('outA')).toBe(0);
    expect(sim.getOutput('outB')).toBe(0);

    sim.setInput('bus', 0x0000);
    sim.setInput('sel', 1);
    sim.eval();
    expect(sim.getOutput('outA')).toBe(1);
    expect(sim.getOutput('outB')).toBe(1);
  });

  it('serializes and round-trips newly placed and partially connected parts cleanly', () => {
    const graph: SchematicGraph = {
      chipName: 'WipChip',
      inputs: [{ name: 'a', width: 1 }],
      outputs: [{ name: 'out', width: 1 }],
      nodes: [
        { id: 'Nand_1', partName: 'Nand', x: 200, y: 60 },
        { id: 'Mux_1', partName: 'Mux', x: 420, y: 60 },
      ],
      edges: [
        {
          id: 'e1',
          source: { kind: 'chipIn', pin: 'a' },
          target: { kind: 'partPin', nodeId: 'Nand_1', pin: 'a' },
        },
      ],
    };

    const hdl = schematicToHdl(graph);
    expect(hdl).toContain('Nand(a=a);');
    expect(hdl).toContain('Mux();');

    const parsedBack = hdlToSchematic(hdl);
    expect(parsedBack.ok).toBe(true);
    if (parsedBack.ok) {
      expect(parsedBack.graph.nodes).toHaveLength(2);
      expect(parsedBack.graph.edges).toHaveLength(1);
    }
  });

  it('breaks clocked feedback cycles cleanly during auto-layout without hanging', () => {
    // Synthetic clocked feedback probe: Nand combines DFF feedback with enable input
    const src = `
      CHIP FeedbackProbe {
        IN en;
        OUT out;
        PARTS:
        Nand(a=fb, b=en, out=nextBit);
        DFF(in=nextBit, out=fb, out=out);
      }
    `;
    const parsed = hdlToSchematic(src);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const laid = autoLayoutSchematic(parsed.graph);
    const nandNode = laid.nodes.find((n) => n.partName === 'Nand')!;
    const dffNode = laid.nodes.find((n) => n.partName === 'DFF')!;
    // Nand must sit left of DFF because the clocked DFF -> Nand feedback edge is broken for layering
    expect(nandNode.x).toBeLessThan(dffNode.x);

    // Round-trip back to HDL and verify functional equivalence
    const regenerated = schematicToHdl(laid);
    const cOrig = compileHDL(src);
    const cRegen = compileHDL(regenerated);
    expect(cOrig.ok).toBe(true);
    expect(cRegen.ok).toBe(true);

    const s1 = cOrig.simulator!;
    const s2 = cRegen.simulator!;
    for (const en of [0, 1, 1, 1, 0, 1]) {
      s1.setInput('en', en);
      s2.setInput('en', en);
      s1.tick();
      s2.tick();
      expect(s2.getOutput('out')).toBe(s1.getOutput('out'));
      s1.tock();
      s2.tock();
      expect(s2.getOutput('out')).toBe(s1.getOutput('out'));
    }
  });

  it('round-trips DemoGate, DelayBit, and a 2-gate synthetic chip identically', () => {
    const chips = [
      {
        source: VANILLA_HDL_SAMPLE_CODE,
        vectors: [
          { a: 0, b: 0 },
          { a: 0, b: 1 },
          { a: 1, b: 0 },
          { a: 1, b: 1 },
        ],
        clocked: false,
      },
      {
        source: `
          CHIP DelayBit {
            IN in;
            OUT out;
            PARTS:
            DFF(in=in, out=out);
          }
        `,
        vectors: [{ in: 0 }, { in: 1 }, { in: 1 }, { in: 0 }],
        clocked: true,
      },
      {
        source: `
          CHIP DualProbe {
            IN a, b, sel;
            OUT out1, out2;
            PARTS:
            Nand(a=a, b=b, out=mid, out=out1);
            Mux(a=mid, b=false, sel=sel, out=out2);
          }
        `,
        vectors: [
          { a: 0, b: 0, sel: 0 },
          { a: 1, b: 1, sel: 0 },
          { a: 0, b: 1, sel: 1 },
          { a: 1, b: 0, sel: 0 },
        ],
        clocked: false,
      },
    ];

    for (const testCase of chips) {
      const toGraph = hdlToSchematic(testCase.source);
      expect(toGraph.ok).toBe(true);
      if (!toGraph.ok) continue;

      const regenHdl = schematicToHdl(toGraph.graph);
      const origSim = compileHDL(testCase.source).simulator!;
      const regenSim = compileHDL(regenHdl).simulator!;
      expect(origSim).not.toBeNull();
      expect(regenSim).not.toBeNull();

      for (const vec of testCase.vectors) {
        for (const [k, v] of Object.entries(vec)) {
          origSim.setInput(k, v);
          regenSim.setInput(k, v);
        }
        if (testCase.clocked) {
          origSim.tickTock();
          regenSim.tickTock();
        } else {
          origSim.eval();
          regenSim.eval();
        }
        expect(regenSim.getOutputs()).toEqual(origSim.getOutputs());
      }
    }
  });

  it('preserves custom IN/OUT pin positions across hdlToSchematic round-trips, keeps HDL unchanged, and resets via autoLayoutSchematic', () => {
    const initial = hdlToSchematic(VANILLA_HDL_SAMPLE_CODE);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const g = initial.graph;
    expect(g.inPositions?.a).toBeDefined();
    expect(g.inPositions?.b).toBeDefined();
    expect(g.outPositions?.out).toBeDefined();
    // Default layout places IN pins left of gates and OUT pins right of gates
    const gate = g.nodes[0];
    expect(g.inPositions!.a.x).toBeLessThan(gate.x);
    expect(g.outPositions!.out.x).toBeGreaterThan(gate.x);

    const hdlBeforeMove = schematicToHdl(g);

    // Move IN & OUT terminals to custom canvas positions
    const movedGraph: SchematicGraph = {
      ...g,
      nodes: g.nodes.map((n) => ({ ...n, x: 350, y: 210 })),
      inPositions: {
        a: { x: 140, y: 310 },
        b: { x: 420, y: 40 },
      },
      outPositions: {
        out: { x: 640, y: 290 },
      },
    };

    // Moving IN/OUT pins visually must never alter or reorder generated HDL
    const hdlAfterMove = schematicToHdl(movedGraph);
    expect(hdlAfterMove).toBe(hdlBeforeMove);

    // Re-parsing HDL with prevPositions + prevPinPositions preserves custom coordinates
    const prevPositions = Object.fromEntries(movedGraph.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const prevPinPositions = extractGraphPinPositions(movedGraph);
    const roundTripped = hdlToSchematic(hdlAfterMove, { prevPositions, prevPinPositions });
    expect(roundTripped.ok).toBe(true);
    if (!roundTripped.ok) return;

    expect(roundTripped.graph.inPositions?.a).toEqual({ x: 140, y: 310 });
    expect(roundTripped.graph.inPositions?.b).toEqual({ x: 420, y: 40 });
    expect(roundTripped.graph.outPositions?.out).toEqual({ x: 640, y: 290 });
    expect(roundTripped.graph.nodes[0]).toMatchObject({ x: 350, y: 210 });

    // Auto-layout resets IN pins back to aligned left column and OUT pins to right column
    const resetGraph = autoLayoutSchematic(roundTripped.graph);
    expect(resetGraph.inPositions!.a.x).toBe(resetGraph.inPositions!.b.x);
    expect(resetGraph.inPositions!.a.y).toBeLessThan(resetGraph.inPositions!.b.y);
    expect(resetGraph.inPositions!.a.x).toBeLessThan(resetGraph.nodes[0].x);
    expect(resetGraph.outPositions!.out.x).toBeGreaterThan(resetGraph.nodes[0].x);
    expect(schematicToHdl(resetGraph)).toBe(hdlBeforeMove);
  });

  it('evaluates live edge signals for 1-bit wires, multi-bit slices, true/false constants, and clocked tick/tock transitions', () => {
    // 1. 1-bit wires on synthetic DemoGate
    const demoParsed = hdlToSchematic(VANILLA_HDL_SAMPLE_CODE);
    expect(demoParsed.ok).toBe(true);
    if (!demoParsed.ok) return;
    const demoSim = compileHDL(VANILLA_HDL_SAMPLE_CODE).simulator!;
    demoSim.setInput('a', 1);
    demoSim.setInput('b', 0);
    demoSim.eval();

    const sig1 = evaluateSchematicEdgeSignals(demoParsed.graph, demoSim.getLiveSignalSnapshot());
    const edgeA = demoParsed.graph.edges.find(
      (e) => e.source.kind === 'chipIn' && e.source.pin === 'a'
    )!;
    const edgeB = demoParsed.graph.edges.find(
      (e) => e.source.kind === 'chipIn' && e.source.pin === 'b'
    )!;
    const edgeOut = demoParsed.graph.edges.find((e) => e.target.kind === 'chipOut')!;

    expect(sig1[edgeA.id]).toEqual({ value: 1, width: 1, isHigh: true });
    expect(sig1[edgeB.id]).toEqual({ value: 0, width: 1, isHigh: false });
    expect(sig1[edgeOut.id]).toEqual({ value: 1, width: 1, isHigh: true });

    demoSim.setInput('b', 1);
    demoSim.eval();
    const sig2 = evaluateSchematicEdgeSignals(demoParsed.graph, demoSim.getLiveSignalSnapshot());
    expect(sig2[edgeB.id]).toEqual({ value: 1, width: 1, isHigh: true });
    expect(sig2[edgeOut.id]).toEqual({ value: 0, width: 1, isHigh: false });

    // 2. Multi-bit slices, true/false constants, and internal wires on synthetic SliceConstProbe
    const sliceSrc = `
      CHIP SliceConstProbe {
        IN bus[16];
        OUT msbOut, lowByte[8];
        PARTS:
        Nand(a=bus[15], b=true, out=invMsb);
        Nand(a=invMsb, b=false, out=msbOut);
        Not16(in=bus, out[0..7]=lowByte);
      }
    `;
    const sliceParsed = hdlToSchematic(sliceSrc);
    expect(sliceParsed.ok).toBe(true);
    if (!sliceParsed.ok) return;
    const sliceSim = compileHDL(sliceSrc).simulator!;
    sliceSim.setInput('bus', 0x80f0);
    sliceSim.eval();

    const sliceSigs = evaluateSchematicEdgeSignals(
      sliceParsed.graph,
      sliceSim.getLiveSignalSnapshot()
    );
    const busMsbEdge = sliceParsed.graph.edges.find(
      (e) => e.source.kind === 'chipIn' && e.source.pin === 'bus' && e.source.slice?.start === 15
    )!;
    const constTrueEdge = sliceParsed.graph.edges.find(
      (e) => e.source.kind === 'const' && e.source.value === 'true'
    )!;
    const constFalseEdge = sliceParsed.graph.edges.find(
      (e) => e.source.kind === 'const' && e.source.value === 'false'
    )!;
    const internalEdge = sliceParsed.graph.edges.find((e) => e.wireName === 'invMsb')!;
    const lowByteEdge = sliceParsed.graph.edges.find(
      (e) => e.target.kind === 'chipOut' && e.target.pin === 'lowByte'
    )!;

    expect(sliceSigs[busMsbEdge.id]).toEqual({ value: 1, width: 1, isHigh: true });
    expect(sliceSigs[constTrueEdge.id]).toEqual({ value: 1, width: 1, isHigh: true });
    expect(sliceSigs[constFalseEdge.id]).toEqual({ value: 0, width: 1, isHigh: false });
    expect(sliceSigs[internalEdge.id]).toEqual({ value: 0, width: 1, isHigh: false });
    expect(sliceSigs[lowByteEdge.id]).toEqual({ value: 0x0f, width: 8, isHigh: true });

    // 3. Clocked Tick / Tock transitions on synthetic DelayBit
    const delaySrc = `
      CHIP DelayBit {
        IN in;
        OUT out;
        PARTS:
        DFF(in=in, out=out);
      }
    `;
    const delayParsed = hdlToSchematic(delaySrc);
    expect(delayParsed.ok).toBe(true);
    if (!delayParsed.ok) return;
    const delaySim = compileHDL(delaySrc).simulator!;
    const inEdge = delayParsed.graph.edges.find((e) => e.source.kind === 'chipIn')!;
    const outEdge = delayParsed.graph.edges.find((e) => e.target.kind === 'chipOut')!;

    delaySim.setInput('in', 1);
    delaySim.tick();
    const tickSnap = delaySim.getLiveSignalSnapshot();
    expect(tickSnap.timeLabel).toBe('0+');
    const tickSigs = evaluateSchematicEdgeSignals(delayParsed.graph, tickSnap);
    expect(tickSigs[inEdge.id]).toEqual({ value: 1, width: 1, isHigh: true });
    expect(tickSigs[outEdge.id]).toEqual({ value: 0, width: 1, isHigh: false });

    delaySim.tock();
    const tockSnap = delaySim.getLiveSignalSnapshot();
    expect(tockSnap.timeLabel).toBe('1');
    const tockSigs = evaluateSchematicEdgeSignals(delayParsed.graph, tockSnap);
    expect(tockSigs[outEdge.id]).toEqual({ value: 1, width: 1, isHigh: true });
  });

  it('copies & pastes selected gate sub-circuits with fresh collision-free wires and enforces maxPartInstances quotas', () => {
    const src = `
      CHIP SubcircuitProbe {
        IN a, b, sel;
        OUT out1, out2;
        PARTS:
        Nand(a=a, b=b, out=mid, out=out1);
        Mux(a=mid, b=false, sel=sel, out=out2);
      }
    `;
    const parsed = hdlToSchematic(src);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const nandNode = parsed.graph.nodes.find((n) => n.partName === 'Nand')!;
    const muxNode = parsed.graph.nodes.find((n) => n.partName === 'Mux')!;

    // Signal net focus groups fan-out edges from the same gate output together
    const nandOutEdges = parsed.graph.edges.filter(
      (e) => e.source.kind === 'partPin' && e.source.nodeId === nandNode.id
    );
    expect(nandOutEdges).toHaveLength(2);
    expect(getEdgeSignalNetKey(nandOutEdges[0])).toBe(getEdgeSignalNetKey(nandOutEdges[1]));
    const chipInEdge = parsed.graph.edges.find((e) => e.source.kind === 'chipIn')!;
    expect(getEdgeSignalNetKey(chipInEdge)).not.toBe(getEdgeSignalNetKey(nandOutEdges[0]));

    // Copy both gates -> keeps internal Nand->Mux edge only, excludes chipIn / chipOut / const edges
    const clip = extractSchematicClipboard(
      parsed.graph,
      new Set([nandNode.id, muxNode.id])
    );
    expect(clip).not.toBeNull();
    expect(clip!.nodes).toHaveLength(2);
    expect(clip!.edges).toHaveLength(1);
    expect(clip!.edges[0].source).toMatchObject({ kind: 'partPin', nodeId: nandNode.id });
    expect(clip!.edges[0].target).toMatchObject({ kind: 'partPin', nodeId: muxNode.id });

    // Quota guardrail blocks pasting when maxPartInstances would be exceeded
    const blocked = pasteSchematicClipboard(parsed.graph, clip!, {
      offsetX: 32,
      offsetY: 32,
      snapGrid: 16,
      maxPartInstances: { Nand: 1 },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.blockedPart).toBe('Nand');
      expect(blocked.remaining).toBe(0);
      expect(blocked.requested).toBe(1);
    }

    // Valid paste clones both gates offset by (+32, +32) snapped to 16px grid with fresh wire names
    const pasted = pasteSchematicClipboard(parsed.graph, clip!, {
      offsetX: 32,
      offsetY: 32,
      snapGrid: 16,
      maxPartInstances: { Nand: 2, Mux: 2 },
    });
    expect(pasted.ok).toBe(true);
    if (!pasted.ok) return;

    expect(pasted.pastedNodeIds).toHaveLength(2);
    expect(pasted.graph.nodes).toHaveLength(4);
    const clonedNand = pasted.graph.nodes.find((n) => n.id === pasted.pastedNodeIds[0])!;
    expect(clonedNand.x % 16).toBe(0);
    expect(clonedNand.y % 16).toBe(0);
    expect(clonedNand.x).toBe(Math.round((nandNode.x + 32) / 16) * 16);
    expect(clonedNand.y).toBe(Math.round((nandNode.y + 32) / 16) * 16);

    // Generated HDL must compile cleanly with zero duplicate internal wire driver collisions
    const pastedHdl = schematicToHdl(pasted.graph);
    const recompiled = compileHDL(pastedHdl);
    expect(recompiled.ok).toBe(true);

    // Consecutive second paste offsets cleanly and keeps unique IDs and valid HDL
    const pasted2 = pasteSchematicClipboard(pasted.graph, clip!, {
      offsetX: 64,
      offsetY: 64,
      snapGrid: 16,
    });
    expect(pasted2.ok).toBe(true);
    if (pasted2.ok) {
      expect(pasted2.graph.nodes).toHaveLength(6);
      expect(new Set(pasted2.graph.nodes.map((n) => n.id)).size).toBe(6);
      expect(compileHDL(schematicToHdl(pasted2.graph)).ok).toBe(true);
    }

    // Verify enlarged pin typography & 0/1 button sizing provides generous room on wide chips (ALU, CPU, Mux8Way16)
    for (const partName of ['ALU', 'CPU', 'Mux8Way16'] as const) {
      const spec = resolveSchematicChipSpec(partName, {});
      const dims = getNodeDimensions(spec);
      expect(dims.width).toBeGreaterThanOrEqual(220);
      expect(dims.height).toBeGreaterThanOrEqual(
        38 + Math.max(spec!.inputs.length, spec!.outputs.length) * 34
      );
    }
    const wideTerm = getTerminalDimensions({ name: 'instruction', width: 16 });
    expect(wideTerm.width).toBeGreaterThanOrEqual(250);
    expect(wideTerm.height).toBe(40);
  });

  it('runs Jump to First Fail cleanly: stops at the first failing step or reports all passed', () => {
    const sim = compileHDL(VANILLA_HDL_SAMPLE_CODE).simulator!;

    const passingSteps: HdlTestStep[] = [
      { label: 'Row 0', action: 'eval', set: { a: 0, b: 0 }, expect: { out: 1 } },
      { label: 'Row 1', action: 'eval', set: { a: 0, b: 1 }, expect: { out: 1 } },
      { label: 'Row 2', action: 'eval', set: { a: 1, b: 0 }, expect: { out: 1 } },
      { label: 'Row 3', action: 'eval', set: { a: 1, b: 1 }, expect: { out: 0 } },
    ];

    const allOk = runLiveSimToFirstFail(sim, passingSteps);
    expect(allOk.foundFail).toBe(false);
    expect(allOk.pass).toBe(true);
    expect(allOk.stepIndex).toBe(3);
    expect(allOk.stepLabel).toBe('All 4 steps passed');
    expect(allOk.checks.out?.pass).toBe(true);

    // Introduce an intentional expectation mismatch on Step 2 (index 2)
    const stepsWithFail: HdlTestStep[] = [
      passingSteps[0],
      passingSteps[1],
      { label: 'Mismatch Step', action: 'eval', set: { a: 1, b: 0 }, expect: { out: 0 } },
      passingSteps[3],
    ];

    const failRes = runLiveSimToFirstFail(sim, stepsWithFail);
    expect(failRes.foundFail).toBe(true);
    expect(failRes.pass).toBe(false);
    expect(failRes.stepIndex).toBe(2);
    expect(failRes.stepLabel).toBe('Mismatch Step');
    expect(failRes.checks.out).toEqual({ expected: 0, actual: 1, pass: false });
    expect(failRes.snapshot.inputs.a.value).toBe(1);
    expect(failRes.snapshot.inputs.b.value).toBe(0);
    expect(failRes.snapshot.outputs.out.value).toBe(1);
  });
});
