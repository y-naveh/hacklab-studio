import { describe, expect, it } from 'vitest';
import { VANILLA_HDL_SAMPLE_CODE } from '../src/core/hdl/samples';
import {
  autoLayoutSchematic,
  extractGraphPinPositions,
  hdlToSchematic,
  SchematicGraph,
  schematicToHdl,
} from '../src/core/hdl/schematic';
import { compileHDL } from '../src/core/hdl/simulator';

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
});
