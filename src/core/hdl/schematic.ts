import { parseHDL } from './hdlParser';
import type { HdlLiveSignalSnapshot } from './simulator';
import { isStandardChipName, maskBits, STANDARD_CHIPS } from './standardChips';
import { BusSlice, PinDef, StandardChipName } from './types';

export interface SchematicChipSpec {
  name: string;
  inputs: PinDef[];
  outputs: PinDef[];
  clocked: boolean;
}

export type SchematicEndpoint =
  | { kind: 'chipIn'; pin: string; slice?: BusSlice }
  | { kind: 'chipOut'; pin: string; slice?: BusSlice }
  | { kind: 'partPin'; nodeId: string; pin: string; slice?: BusSlice }
  | { kind: 'const'; value: 'true' | 'false' };

export interface SchematicPosition {
  x: number;
  y: number;
}

export interface SchematicPinPositions {
  in: Record<string, SchematicPosition>;
  out: Record<string, SchematicPosition>;
}

export interface SchematicNode {
  id: string;
  partName: string;
  x: number;
  y: number;
}

export interface SchematicEdge {
  id: string;
  source: SchematicEndpoint;
  target: SchematicEndpoint;
  wireName?: string;
}

export interface SchematicGraph {
  chipName: string;
  inputs: PinDef[];
  outputs: PinDef[];
  nodes: SchematicNode[];
  edges: SchematicEdge[];
  inPositions?: Record<string, SchematicPosition>;
  outPositions?: Record<string, SchematicPosition>;
}

export interface SchematicError {
  line: number;
  message: string;
}

export type HdlToSchematicResult =
  | { ok: true; graph: SchematicGraph }
  | { ok: false; errors: SchematicError[] };

export interface HdlToSchematicOptions {
  customChips?: Record<string, string>;
  prevPositions?: Record<string, SchematicPosition>;
  prevPinPositions?: SchematicPinPositions;
}

const RESERVED_IDENTIFIERS = new Set([
  'CHIP',
  'IN',
  'OUT',
  'PARTS',
  'BUILTIN',
  'CLOCKED',
  'true',
  'false',
]);

export function formatSlice(slice?: BusSlice): string {
  if (!slice) return '';
  return slice.start === slice.end ? `[${slice.start}]` : `[${slice.start}..${slice.end}]`;
}

export function sliceWidth(fullWidth: number, slice?: BusSlice): number {
  if (!slice) return fullWidth;
  return Math.max(1, slice.end - slice.start + 1);
}

export function buildCustomChipSpecMap(
  customChips?: Record<string, string>
): Record<string, SchematicChipSpec> {
  const out: Record<string, SchematicChipSpec> = {};
  if (!customChips) return out;
  for (const [key, src] of Object.entries(customChips)) {
    const parsed = parseHDL(src);
    if (!parsed.chip) continue;
    const isClocked = parsed.chip.parts.some(
      (p) => isStandardChipName(p.name) && STANDARD_CHIPS[p.name].clocked
    );
    const spec: SchematicChipSpec = {
      name: parsed.chip.name,
      inputs: parsed.chip.inputs.map((p) => ({ name: p.name, width: p.width })),
      outputs: parsed.chip.outputs.map((p) => ({ name: p.name, width: p.width })),
      clocked: isClocked,
    };
    out[key] = spec;
    out[parsed.chip.name] = spec;
  }
  return out;
}

export function resolveSchematicChipSpec(
  partName: string,
  customSpecs: Record<string, SchematicChipSpec>
): SchematicChipSpec | null {
  if (isStandardChipName(partName)) {
    const s = STANDARD_CHIPS[partName];
    return {
      name: s.name,
      inputs: s.inputs,
      outputs: s.outputs,
      clocked: s.clocked,
    };
  }
  return customSpecs[partName] ?? null;
}

export const NODE_HEADER_H = 38;
export const NODE_PIN_ROW_H = 34;
export const NODE_PIN_OFFSET_Y = 17;

export const TERMINAL_HEIGHT = 40;
export const TERMINAL_ROW_GAP = 14;
export const TERMINAL_IN_X = 24;
export const TERMINAL_TOP_Y = 56;

/** Deterministic terminal pill sizing for draggable Chip IN / OUT pins. */
export function getTerminalDimensions(pin: PinDef): { width: number; height: number } {
  const labelLen = pin.name.length + (pin.width > 1 ? 4 : 0);
  const width = Math.max(182, Math.min(316, Math.ceil(labelLen * 9.2 + 124)));
  return { width, height: TERMINAL_HEIGHT };
}

export function extractGraphPinPositions(graph: SchematicGraph): SchematicPinPositions {
  return {
    in: { ...(graph.inPositions ?? {}) },
    out: { ...(graph.outPositions ?? {}) },
  };
}

/** Dynamic card sizing so wide chips (Mux8Way16, ALU, DMux8Way, CPU) never overlap pins, labels, or 0/1 controls. */
export function getNodeDimensions(spec: SchematicChipSpec | null): { width: number; height: number } {
  const inCount = spec?.inputs.length ?? 2;
  const outCount = spec?.outputs.length ?? 1;
  const maxPins = Math.max(inCount, outCount, 1);
  const bottomPad = 14;
  const height = Math.max(88, NODE_HEADER_H + maxPins * NODE_PIN_ROW_H + bottomPad);

  const longestIn = Math.max(
    0,
    ...(spec?.inputs.map((p) => p.name.length + (p.width > 1 ? 4 : 0)) ?? [2])
  );
  const longestOut = Math.max(
    0,
    ...(spec?.outputs.map((p) => p.name.length + (p.width > 1 ? 4 : 0)) ?? [3])
  );
  const titleWidth = (spec?.name.length ?? 4) * 9.4 + (spec?.clocked ? 70 : 38);
  // Left port pad (16) + input label + gap (8) + two 24px tie-off buttons with 4px gap (52)
  const inBlockWidth = inCount > 0 ? 76 + longestIn * 8.6 : 18;
  const outBlockWidth = outCount > 0 ? longestOut * 8.6 + 20 : 18;
  const width = Math.max(
    220,
    Math.min(440, Math.ceil(Math.max(titleWidth, inBlockWidth + 22 + outBlockWidth)))
  );
  return { width, height };
}

export function getEndpointBitWidth(
  ep: SchematicEndpoint,
  graph: SchematicGraph,
  customSpecs: Record<string, SchematicChipSpec>
): number | null {
  if (ep.kind === 'const') return null; // matches any width
  if (ep.kind === 'chipIn') {
    const pin = graph.inputs.find((p) => p.name === ep.pin);
    return pin ? sliceWidth(pin.width, ep.slice) : null;
  }
  if (ep.kind === 'chipOut') {
    const pin = graph.outputs.find((p) => p.name === ep.pin);
    return pin ? sliceWidth(pin.width, ep.slice) : null;
  }
  const node = graph.nodes.find((n) => n.id === ep.nodeId);
  if (!node) return null;
  const spec = resolveSchematicChipSpec(node.partName, customSpecs);
  if (!spec) return null;
  const pin =
    spec.inputs.find((p) => p.name === ep.pin) ?? spec.outputs.find((p) => p.name === ep.pin);
  return pin ? sliceWidth(pin.width, ep.slice) : null;
}

/**
 * Computes a clean left-to-right topological layered layout.
 * Breaks feedback cycles at clocked chips (DFF, Register, RAM, PC, CPU, etc.)
 * AND guards against arbitrary combinational cycles so layout always terminates cleanly.
 */
export function autoLayoutSchematic(
  graph: SchematicGraph,
  customChips?: Record<string, string>
): SchematicGraph {
  const customSpecs = buildCustomChipSpecMap(customChips);
  const nodes = graph.nodes;

  const maxInWidth = graph.inputs.reduce(
    (maxW, pin) => Math.max(maxW, getTerminalDimensions(pin).width),
    122
  );
  const inPositions: Record<string, SchematicPosition> = {};
  graph.inputs.forEach((pin, idx) => {
    inPositions[pin.name] = {
      x: TERMINAL_IN_X,
      y: TERMINAL_TOP_Y + idx * (TERMINAL_HEIGHT + TERMINAL_ROW_GAP),
    };
  });

  const startX = Math.max(220, TERMINAL_IN_X + maxInWidth + 74);

  if (nodes.length === 0) {
    const outColX = startX + 260;
    const outPositions: Record<string, SchematicPosition> = {};
    graph.outputs.forEach((pin, idx) => {
      outPositions[pin.name] = {
        x: outColX,
        y: TERMINAL_TOP_Y + idx * (TERMINAL_HEIGHT + TERMINAL_ROW_GAP),
      };
    });
    return { ...graph, nodes: [], inPositions, outPositions };
  }

  const nodeIdxMap = new Map<string, number>();
  nodes.forEach((n, idx) => nodeIdxMap.set(n.id, idx));

  const adj: number[][] = Array.from({ length: nodes.length }, () => []);
  const inDegree = new Int32Array(nodes.length);
  const seenEdge = new Set<string>();

  for (const edge of graph.edges) {
    if (edge.source.kind !== 'partPin' || edge.target.kind !== 'partPin') continue;
    const u = nodeIdxMap.get(edge.source.nodeId);
    const v = nodeIdxMap.get(edge.target.nodeId);
    if (u === undefined || v === undefined || u === v) continue;

    // Break cycles at clocked sources so sequential feedback (e.g. DFF -> Mux -> DFF) lays out cleanly
    const srcSpec = resolveSchematicChipSpec(nodes[u].partName, customSpecs);
    if (srcSpec?.clocked) continue;

    const edgeKey = `${u}->${v}`;
    if (seenEdge.has(edgeKey)) continue;
    seenEdge.add(edgeKey);
    adj[u].push(v);
    inDegree[v]++;
  }

  // Kahn's topological sort with longest-path layer assignment
  const layer = new Int32Array(nodes.length);
  const queue: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (inDegree[i] === 0) queue.push(i);
  }

  const visited = new Uint8Array(nodes.length);
  let head = 0;
  let maxLayer = 0;

  while (head < queue.length) {
    const u = queue[head++];
    visited[u] = 1;
    for (const v of adj[u]) {
      if (layer[u] + 1 > layer[v]) {
        layer[v] = layer[u] + 1;
        if (layer[v] > maxLayer) maxLayer = layer[v];
      }
      inDegree[v]--;
      if (inDegree[v] === 0) queue.push(v);
    }
  }

  // Fallback for any nodes stuck in an invalid combinational cycle
  let cycleFallbackLayer = maxLayer + 1;
  for (let i = 0; i < nodes.length; i++) {
    if (!visited[i]) {
      layer[i] = cycleFallbackLayer;
      if (cycleFallbackLayer > maxLayer) maxLayer = cycleFallbackLayer;
    }
  }

  // Group nodes by column layer
  const columns: number[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (let i = 0; i < nodes.length; i++) {
    columns[layer[i]].push(i);
  }

  const colGap = 90;
  const rowGap = 32;
  const topY = TERMINAL_TOP_Y;

  const positioned = nodes.map((n) => ({ ...n }));
  let cursorX = startX;
  let maxGateRight = startX + 160;

  for (let c = 0; c < columns.length; c++) {
    const colIndices = columns[c];
    if (colIndices.length === 0) continue;
    let colMaxWidth = 160;
    let cursorY = topY;

    for (const idx of colIndices) {
      const spec = resolveSchematicChipSpec(nodes[idx].partName, customSpecs);
      const dims = getNodeDimensions(spec);
      if (dims.width > colMaxWidth) colMaxWidth = dims.width;
      positioned[idx].x = cursorX;
      positioned[idx].y = cursorY;
      if (cursorX + dims.width > maxGateRight) {
        maxGateRight = cursorX + dims.width;
      }
      cursorY += dims.height + rowGap;
    }

    cursorX += colMaxWidth + colGap;
  }

  const outColX = maxGateRight + 96;
  const outPositions: Record<string, SchematicPosition> = {};
  graph.outputs.forEach((pin, idx) => {
    outPositions[pin.name] = {
      x: outColX,
      y: TERMINAL_TOP_Y + idx * (TERMINAL_HEIGHT + TERMINAL_ROW_GAP),
    };
  });

  return {
    ...graph,
    nodes: positioned,
    inPositions,
    outPositions,
  };
}

/**
 * Parses valid HDL text into an interactive SchematicGraph.
 * Preserves existing internal wire names, fan-out, bus slices, true/false constants,
 * and partial/unconnected parts (e.g. `Nand();` or `Nand(a=a);`).
 */
export function hdlToSchematic(
  source: string,
  options: HdlToSchematicOptions = {}
): HdlToSchematicResult {
  const { chip, diagnostics } = parseHDL(source);
  const parseErrors = diagnostics.filter((d) => d.severity === 'error');
  if (!chip || parseErrors.length > 0) {
    return {
      ok: false,
      errors: parseErrors.map((d) => ({ line: d.line, message: d.message })),
    };
  }

  const customSpecs = buildCustomChipSpecMap(options.customChips);
  const errors: SchematicError[] = [];

  const inPinSet = new Set(chip.inputs.map((p) => p.name));
  const outPinSet = new Set(chip.outputs.map((p) => p.name));

  // Build deterministic stable node IDs per part type occurrence (e.g. Nand_1, Nand_2)
  const typeCounters: Record<string, number> = {};
  const nodes: SchematicNode[] = [];
  const partSpecs: SchematicChipSpec[] = [];

  for (const part of chip.parts) {
    const spec = resolveSchematicChipSpec(part.name, customSpecs);
    if (!spec) {
      errors.push({
        line: part.line,
        message: `Unknown chip '${part.name}' cannot be placed on the schematic.`,
      });
      continue;
    }
    typeCounters[part.name] = (typeCounters[part.name] ?? 0) + 1;
    const id = `${part.name}_${typeCounters[part.name]}`;
    nodes.push({ id, partName: part.name, x: 0, y: 0 });
    partSpecs.push(spec);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const edges: SchematicEdge[] = [];
  let edgeCounter = 0;
  const nextEdgeId = () => `e_${++edgeCounter}`;

  // Pass 1: collect part output bindings (chipOut edges + internal wire driver map)
  const wireDrivers = new Map<string, { nodeId: string; pin: string; slice?: BusSlice }>();

  for (let i = 0; i < chip.parts.length; i++) {
    const part = chip.parts[i];
    const spec = partSpecs[i];
    const node = nodes[i];
    const outNames = new Set(spec.outputs.map((p) => p.name));

    for (const conn of part.connections) {
      if (!outNames.has(conn.lhsPin)) continue;

      if (outPinSet.has(conn.rhsName)) {
        edges.push({
          id: nextEdgeId(),
          source: {
            kind: 'partPin',
            nodeId: node.id,
            pin: conn.lhsPin,
            ...(conn.lhsSlice ? { slice: { ...conn.lhsSlice } } : {}),
          },
          target: {
            kind: 'chipOut',
            pin: conn.rhsName,
            ...(conn.rhsSlice ? { slice: { ...conn.rhsSlice } } : {}),
          },
        });
      } else if (
        conn.rhsName !== 'true' &&
        conn.rhsName !== 'false' &&
        !inPinSet.has(conn.rhsName)
      ) {
        if (conn.rhsSlice) {
          errors.push({
            line: conn.line,
            message: `Sub-busing internal wire '${conn.rhsName}' is disallowed in HDL.`,
          });
          continue;
        }
        wireDrivers.set(conn.rhsName, {
          nodeId: node.id,
          pin: conn.lhsPin,
          slice: conn.lhsSlice ? { ...conn.lhsSlice } : undefined,
        });
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Pass 2: collect part input bindings (const, chipIn, and internal wires)
  for (let i = 0; i < chip.parts.length; i++) {
    const part = chip.parts[i];
    const spec = partSpecs[i];
    const node = nodes[i];
    const inNames = new Set(spec.inputs.map((p) => p.name));

    for (const conn of part.connections) {
      if (!inNames.has(conn.lhsPin)) continue;

      const target: SchematicEndpoint = {
        kind: 'partPin',
        nodeId: node.id,
        pin: conn.lhsPin,
        ...(conn.lhsSlice ? { slice: { ...conn.lhsSlice } } : {}),
      };

      if (conn.rhsName === 'true' || conn.rhsName === 'false') {
        edges.push({
          id: nextEdgeId(),
          source: { kind: 'const', value: conn.rhsName },
          target,
        });
      } else if (inPinSet.has(conn.rhsName)) {
        edges.push({
          id: nextEdgeId(),
          source: {
            kind: 'chipIn',
            pin: conn.rhsName,
            ...(conn.rhsSlice ? { slice: { ...conn.rhsSlice } } : {}),
          },
          target,
        });
      } else if (!outPinSet.has(conn.rhsName)) {
        if (conn.rhsSlice) {
          errors.push({
            line: conn.line,
            message: `Sub-busing internal wire '${conn.rhsName}' is disallowed in HDL.`,
          });
          continue;
        }
        const drv = wireDrivers.get(conn.rhsName);
        if (drv) {
          edges.push({
            id: nextEdgeId(),
            source: {
              kind: 'partPin',
              nodeId: drv.nodeId,
              pin: drv.pin,
              ...(drv.slice ? { slice: { ...drv.slice } } : {}),
            },
            target,
            wireName: conn.rhsName,
          });
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const baseGraph: SchematicGraph = {
    chipName: chip.name,
    inputs: chip.inputs.map((p) => ({ name: p.name, width: p.width })),
    outputs: chip.outputs.map((p) => ({ name: p.name, width: p.width })),
    nodes,
    edges,
  };

  const laidOut = autoLayoutSchematic(baseGraph, options.customChips);

  if (options.prevPositions) {
    for (const node of laidOut.nodes) {
      const prev = options.prevPositions[node.id];
      if (prev) {
        node.x = prev.x;
        node.y = prev.y;
      }
    }
  }

  if (options.prevPinPositions) {
    const inPos = { ...(laidOut.inPositions ?? {}) };
    for (const pin of laidOut.inputs) {
      const prev = options.prevPinPositions.in[pin.name];
      if (prev) {
        inPos[pin.name] = { x: prev.x, y: prev.y };
      }
    }
    const outPos = { ...(laidOut.outPositions ?? {}) };
    for (const pin of laidOut.outputs) {
      const prev = options.prevPinPositions.out[pin.name];
      if (prev) {
        outPos[pin.name] = { x: prev.x, y: prev.y };
      }
    }
    laidOut.inPositions = inPos;
    laidOut.outPositions = outPos;
  }

  return { ok: true, graph: laidOut };
}

function isValidWireIdentifier(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED_IDENTIFIERS.has(name);
}

function sourceGroupKey(ep: Extract<SchematicEndpoint, { kind: 'partPin' }>): string {
  return `${ep.nodeId}::${ep.pin}::${formatSlice(ep.slice)}`;
}

/**
 * Deterministically compiles a SchematicGraph into clean, readable, valid HDL.
 * - Auto-names internal wires cleanly (e.g. nand1_out, mux2_out, alu1_zr) avoiding collisions.
 * - Reuses a single wire name for fan-out from the same part output slice.
 * - Emits valid partial HDL (`Nand();`, `Nand(a=a);`) for newly placed / partially wired parts.
 * - Never generates illegal sub-busing on internal wires.
 */
export function schematicToHdl(
  graph: SchematicGraph,
  customChips?: Record<string, string>
): string {
  const customSpecs = buildCustomChipSpecMap(customChips);
  const usedNames = new Set<string>(RESERVED_IDENTIFIERS);
  for (const p of graph.inputs) usedNames.add(p.name);
  for (const p of graph.outputs) usedNames.add(p.name);

  // Assign stable 1-based instance numbers per part type for clean wire names (nand1_out, mux2_out...)
  const partInstanceNum = new Map<string, number>();
  const partTypeCounts: Record<string, number> = {};
  const nodeMap = new Map<string, SchematicNode>();
  for (const node of graph.nodes) {
    nodeMap.set(node.id, node);
    partTypeCounts[node.partName] = (partTypeCounts[node.partName] ?? 0) + 1;
    partInstanceNum.set(node.id, partTypeCounts[node.partName]);
  }

  // Group internal (partPin -> partPin) edges by exact (sourceNodeId, sourcePin, sourceSlice)
  const internalGroups = new Map<
    string,
    {
      source: Extract<SchematicEndpoint, { kind: 'partPin' }>;
      edges: SchematicEdge[];
      preferredName?: string;
    }
  >();

  for (const edge of graph.edges) {
    if (edge.source.kind === 'partPin' && edge.target.kind === 'partPin') {
      if (!nodeMap.has(edge.source.nodeId) || !nodeMap.has(edge.target.nodeId)) continue;
      const key = sourceGroupKey(edge.source);
      let grp = internalGroups.get(key);
      if (!grp) {
        grp = { source: edge.source, edges: [] };
        internalGroups.set(key, grp);
      }
      grp.edges.push(edge);
      if (!grp.preferredName && edge.wireName && isValidWireIdentifier(edge.wireName)) {
        grp.preferredName = edge.wireName;
      }
    }
  }

  // Resolve unique collision-free wire name per internal source group
  const groupWireName = new Map<string, string>();

  // Pass A: honor explicit valid user wireNames first
  for (const [key, grp] of internalGroups.entries()) {
    if (grp.preferredName && !usedNames.has(grp.preferredName)) {
      usedNames.add(grp.preferredName);
      groupWireName.set(key, grp.preferredName);
    }
  }

  // Pass B: auto-generate smart names for remaining groups
  for (const [key, grp] of internalGroups.entries()) {
    if (groupWireName.has(key)) continue;
    const node = nodeMap.get(grp.source.nodeId)!;
    const instNum = partInstanceNum.get(node.id) ?? 1;
    const basePart = node.partName.toLowerCase();
    const sliceSuffix = grp.source.slice
      ? grp.source.slice.start === grp.source.slice.end
        ? `_b${grp.source.slice.start}`
        : `_b${grp.source.slice.start}_${grp.source.slice.end}`
      : '';
    const baseName = `${basePart}${instNum}_${grp.source.pin}${sliceSuffix}`;

    let candidate = baseName;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${baseName}_${suffix++}`;
    }
    usedNames.add(candidate);
    groupWireName.set(key, candidate);
  }

  // Build ordered pin bindings for every node
  const nodeBindings = new Map<string, string[]>();
  for (const node of graph.nodes) {
    const spec = resolveSchematicChipSpec(node.partName, customSpecs);
    const inOrder = spec ? spec.inputs.map((p) => p.name) : [];
    const outOrder = spec ? spec.outputs.map((p) => p.name) : [];

    const inConnsByPin = new Map<string, string[]>();
    const outConnsByPin = new Map<string, string[]>();

    // Collect incoming edges targeting this node's input pins
    for (const edge of graph.edges) {
      if (edge.target.kind !== 'partPin' || edge.target.nodeId !== node.id) continue;
      const lhs = `${edge.target.pin}${formatSlice(edge.target.slice)}`;
      let rhs: string | null = null;
      if (edge.source.kind === 'const') {
        rhs = edge.source.value;
      } else if (edge.source.kind === 'chipIn') {
        rhs = `${edge.source.pin}${formatSlice(edge.source.slice)}`;
      } else if (edge.source.kind === 'partPin') {
        rhs = groupWireName.get(sourceGroupKey(edge.source)) ?? null;
      }
      if (rhs !== null) {
        const list = inConnsByPin.get(edge.target.pin) ?? [];
        const binding = `${lhs}=${rhs}`;
        if (!list.includes(binding)) list.push(binding);
        inConnsByPin.set(edge.target.pin, list);
      }
    }

    // Collect outgoing chipOut edges from this node's output pins
    for (const edge of graph.edges) {
      if (
        edge.source.kind === 'partPin' &&
        edge.source.nodeId === node.id &&
        edge.target.kind === 'chipOut'
      ) {
        const lhs = `${edge.source.pin}${formatSlice(edge.source.slice)}`;
        const rhs = `${edge.target.pin}${formatSlice(edge.target.slice)}`;
        const list = outConnsByPin.get(edge.source.pin) ?? [];
        const binding = `${lhs}=${rhs}`;
        if (!list.includes(binding)) list.push(binding);
        outConnsByPin.set(edge.source.pin, list);
      }
    }

    // Collect outgoing internal wire bindings (at most one per source group for fan-out!)
    for (const [key, grp] of internalGroups.entries()) {
      if (grp.source.nodeId !== node.id) continue;
      const wName = groupWireName.get(key);
      if (!wName) continue;
      const lhs = `${grp.source.pin}${formatSlice(grp.source.slice)}`;
      const list = outConnsByPin.get(grp.source.pin) ?? [];
      const binding = `${lhs}=${wName}`;
      if (!list.includes(binding)) list.push(binding);
      outConnsByPin.set(grp.source.pin, list);
    }

    const ordered: string[] = [];
    const seenIn = new Set<string>();
    for (const pin of inOrder) {
      seenIn.add(pin);
      const list = inConnsByPin.get(pin);
      if (list) ordered.push(...list);
    }
    for (const [pin, list] of inConnsByPin.entries()) {
      if (!seenIn.has(pin)) ordered.push(...list);
    }

    const seenOut = new Set<string>();
    for (const pin of outOrder) {
      seenOut.add(pin);
      const list = outConnsByPin.get(pin);
      if (list) ordered.push(...list);
    }
    for (const [pin, list] of outConnsByPin.entries()) {
      if (!seenOut.has(pin)) ordered.push(...list);
    }

    nodeBindings.set(node.id, ordered);
  }

  const lines: string[] = [];
  lines.push(`CHIP ${graph.chipName || 'MyChip'} {`);
  if (graph.inputs.length > 0) {
    const inDecls = graph.inputs
      .map((p) => (p.width > 1 ? `${p.name}[${p.width}]` : p.name))
      .join(', ');
    lines.push(`    IN ${inDecls};`);
  }
  if (graph.outputs.length > 0) {
    const outDecls = graph.outputs
      .map((p) => (p.width > 1 ? `${p.name}[${p.width}]` : p.name))
      .join(', ');
    lines.push(`    OUT ${outDecls};`);
  }
  lines.push('    PARTS:');
  for (const node of graph.nodes) {
    const bindings = nodeBindings.get(node.id) ?? [];
    lines.push(`    ${node.partName}(${bindings.join(', ')});`);
  }
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

/**
 * Returns the resolved auto/custom wire name for every internal edge in the graph,
 * so the Schematic Canvas renders exact wire labels matching the generated HDL.
 */
export function resolveEdgeWireNames(
  graph: SchematicGraph,
  customChips?: Record<string, string>
): Record<string, string> {
  // Re-run the exact same deterministic naming rules as schematicToHdl
  const customSpecs = buildCustomChipSpecMap(customChips);
  void customSpecs;
  const usedNames = new Set<string>(RESERVED_IDENTIFIERS);
  for (const p of graph.inputs) usedNames.add(p.name);
  for (const p of graph.outputs) usedNames.add(p.name);

  const partInstanceNum = new Map<string, number>();
  const partTypeCounts: Record<string, number> = {};
  const nodeMap = new Map<string, SchematicNode>();
  for (const node of graph.nodes) {
    nodeMap.set(node.id, node);
    partTypeCounts[node.partName] = (partTypeCounts[node.partName] ?? 0) + 1;
    partInstanceNum.set(node.id, partTypeCounts[node.partName]);
  }

  const internalGroups = new Map<
    string,
    {
      source: Extract<SchematicEndpoint, { kind: 'partPin' }>;
      edges: SchematicEdge[];
      preferredName?: string;
    }
  >();

  for (const edge of graph.edges) {
    if (edge.source.kind === 'partPin' && edge.target.kind === 'partPin') {
      if (!nodeMap.has(edge.source.nodeId) || !nodeMap.has(edge.target.nodeId)) continue;
      const key = sourceGroupKey(edge.source);
      let grp = internalGroups.get(key);
      if (!grp) {
        grp = { source: edge.source, edges: [] };
        internalGroups.set(key, grp);
      }
      grp.edges.push(edge);
      if (!grp.preferredName && edge.wireName && isValidWireIdentifier(edge.wireName)) {
        grp.preferredName = edge.wireName;
      }
    }
  }

  const groupWireName = new Map<string, string>();
  for (const [key, grp] of internalGroups.entries()) {
    if (grp.preferredName && !usedNames.has(grp.preferredName)) {
      usedNames.add(grp.preferredName);
      groupWireName.set(key, grp.preferredName);
    }
  }
  for (const [key, grp] of internalGroups.entries()) {
    if (groupWireName.has(key)) continue;
    const node = nodeMap.get(grp.source.nodeId)!;
    const instNum = partInstanceNum.get(node.id) ?? 1;
    const basePart = node.partName.toLowerCase();
    const sliceSuffix = grp.source.slice
      ? grp.source.slice.start === grp.source.slice.end
        ? `_b${grp.source.slice.start}`
        : `_b${grp.source.slice.start}_${grp.source.slice.end}`
      : '';
    const baseName = `${basePart}${instNum}_${grp.source.pin}${sliceSuffix}`;
    let candidate = baseName;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${baseName}_${suffix++}`;
    }
    usedNames.add(candidate);
    groupWireName.set(key, candidate);
  }

  const edgeLabels: Record<string, string> = {};
  for (const [key, grp] of internalGroups.entries()) {
    const name = groupWireName.get(key);
    if (!name) continue;
    for (const edge of grp.edges) {
      edgeLabels[edge.id] = name;
    }
  }
  return edgeLabels;
}

export interface SchematicEdgeSignal {
  value: number;
  width: number;
  isHigh: boolean;
}

/**
 * Resolves the exact live signal value and width for every edge in a SchematicGraph
 * from a ChipSimulator's live signal snapshot (handling chipIn, true/false constants,
 * internal wires, chipOut fan-outs, and bus slices).
 */
export function evaluateSchematicEdgeSignals(
  graph: SchematicGraph,
  snapshot: HdlLiveSignalSnapshot,
  customChips?: Record<string, string>
): Record<string, SchematicEdgeSignal> {
  const customSpecs = buildCustomChipSpecMap(customChips);
  const edgeWireNames = resolveEdgeWireNames(graph, customChips);
  const out: Record<string, SchematicEdgeSignal> = {};

  for (const edge of graph.edges) {
    const src = edge.source;
    const tgt = edge.target;

    if (src.kind === 'const') {
      const w = getEndpointBitWidth(tgt, graph, customSpecs) ?? 1;
      const value = src.value === 'true' ? maskBits(w) : 0;
      out[edge.id] = { value, width: w, isHigh: value !== 0 };
      continue;
    }

    if (src.kind === 'chipIn') {
      const entry = snapshot.inputs[src.pin];
      if (!entry) continue;
      if (src.slice) {
        const w = Math.max(1, src.slice.end - src.slice.start + 1);
        const value = (entry.value >>> src.slice.start) & maskBits(w);
        out[edge.id] = { value, width: w, isHigh: value !== 0 };
      } else {
        const w = entry.width;
        const value = entry.value & maskBits(w);
        out[edge.id] = { value, width: w, isHigh: value !== 0 };
      }
      continue;
    }

    // Source is a partPin -> either internal wire (to partPin) or chipOut
    if (src.kind === 'partPin') {
      if (tgt.kind === 'partPin') {
        const wireName = edgeWireNames[edge.id];
        const wireEntry = wireName ? snapshot.internals[wireName] : undefined;
        if (wireEntry) {
          const w = wireEntry.width;
          const value = wireEntry.value & maskBits(w);
          out[edge.id] = { value, width: w, isHigh: value !== 0 };
          continue;
        }
        const partEntry = snapshot.partOutputs?.[src.nodeId]?.[src.pin];
        if (partEntry) {
          if (src.slice) {
            const w = Math.max(1, src.slice.end - src.slice.start + 1);
            const value = (partEntry.value >>> src.slice.start) & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          } else {
            const w = partEntry.width;
            const value = partEntry.value & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          }
        }
        continue;
      }

      if (tgt.kind === 'chipOut') {
        const outEntry = snapshot.outputs[tgt.pin];
        if (outEntry) {
          if (tgt.slice) {
            const w = Math.max(1, tgt.slice.end - tgt.slice.start + 1);
            const value = (outEntry.value >>> tgt.slice.start) & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          } else {
            const w = outEntry.width;
            const value = outEntry.value & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          }
          continue;
        }
        const partEntry = snapshot.partOutputs?.[src.nodeId]?.[src.pin];
        if (partEntry) {
          if (src.slice) {
            const w = Math.max(1, src.slice.end - src.slice.start + 1);
            const value = (partEntry.value >>> src.slice.start) & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          } else {
            const w = partEntry.width;
            const value = partEntry.value & maskBits(w);
            out[edge.id] = { value, width: w, isHigh: value !== 0 };
          }
        }
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Persistent Schematic Layout Storage (localStorage)
// ---------------------------------------------------------------------------

export interface StoredSchematicLayout {
  nodes: Record<string, SchematicPosition>;
  pins: SchematicPinPositions;
}

function sanitizePositionRecord(raw: unknown): Record<string, SchematicPosition> {
  const out: Record<string, SchematicPosition> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (
      v &&
      typeof v === 'object' &&
      typeof (v as SchematicPosition).x === 'number' &&
      typeof (v as SchematicPosition).y === 'number' &&
      Number.isFinite((v as SchematicPosition).x) &&
      Number.isFinite((v as SchematicPosition).y)
    ) {
      out[k] = { x: (v as SchematicPosition).x, y: (v as SchematicPosition).y };
    }
  }
  return out;
}

export function loadStoredSchematicLayout(storageKey: string): StoredSchematicLayout | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const nodes = sanitizePositionRecord(parsed.nodes);
    const rawPins = parsed.pins as Record<string, unknown> | undefined;
    const pins: SchematicPinPositions = {
      in: sanitizePositionRecord(rawPins?.in),
      out: sanitizePositionRecord(rawPins?.out),
    };
    if (
      Object.keys(nodes).length === 0 &&
      Object.keys(pins.in).length === 0 &&
      Object.keys(pins.out).length === 0
    ) {
      return null;
    }
    return { nodes, pins };
  } catch {
    return null;
  }
}

export function saveStoredSchematicLayout(
  storageKey: string,
  layout: StoredSchematicLayout
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, JSON.stringify(layout));
  } catch {
    // Ignore storage quota or private-mode errors cleanly
  }
}

export function clearStoredSchematicLayout(storageKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// Schematic Signal Net Identity (Fan-Out Focus Highlighting)
// ---------------------------------------------------------------------------

/**
 * Returns a canonical net key identifying all edges driven by the same source signal
 * (e.g., all fan-out branches from a gate output or chip IN pin).
 */
export function getEdgeSignalNetKey(edge: SchematicEdge): string {
  const src = edge.source;
  if (src.kind === 'partPin') {
    return `partOut:${src.nodeId}:${src.pin}${formatSlice(src.slice)}`;
  }
  if (src.kind === 'chipIn') {
    return `chipIn:${src.pin}${formatSlice(src.slice)}`;
  }
  if (src.kind === 'const') {
    return `const:${src.value}`;
  }
  return `edge:${edge.id}`;
}

// ---------------------------------------------------------------------------
// Schematic Copy / Paste (Gate Cloning & Instance Quota Guardrails)
// ---------------------------------------------------------------------------

export interface SchematicClipboard {
  nodes: SchematicNode[];
  edges: SchematicEdge[];
}

export interface PasteSchematicOptions {
  offsetX: number;
  offsetY: number;
  snapGrid?: number;
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
}

export type PasteSchematicResult =
  | { ok: true; graph: SchematicGraph; pastedNodeIds: string[] }
  | { ok: false; error: string; blockedPart: string; remaining: number; requested: number };

/**
 * Extracts selected gate nodes (ignoring IN/OUT terminals) plus all internal edges
 * whose source AND target are both inside the copied gate set.
 */
export function extractSchematicClipboard(
  graph: SchematicGraph,
  selectedNodeIds: ReadonlySet<string>
): SchematicClipboard | null {
  if (selectedNodeIds.size === 0) return null;
  const nodes = graph.nodes
    .filter((n) => selectedNodeIds.has(n.id))
    .map((n) => ({ ...n }));
  if (nodes.length === 0) return null;

  const copiedIdSet = new Set(nodes.map((n) => n.id));
  const edges = graph.edges
    .filter(
      (e) =>
        e.source.kind === 'partPin' &&
        copiedIdSet.has(e.source.nodeId) &&
        e.target.kind === 'partPin' &&
        copiedIdSet.has(e.target.nodeId)
    )
    .map((e) => ({
      ...e,
      source: { ...e.source, slice: e.source.kind !== 'const' && e.source.slice ? { ...e.source.slice } : undefined },
      target: { ...e.target, slice: e.target.kind !== 'const' && e.target.slice ? { ...e.target.slice } : undefined },
    }));

  return { nodes, edges };
}

/**
 * Clones clipboard gates & internal edges into graph with offset coordinates,
 * fresh collision-free IDs and auto wire names, and strict maxPartInstances enforcement.
 */
export function pasteSchematicClipboard(
  graph: SchematicGraph,
  clipboard: SchematicClipboard,
  options: PasteSchematicOptions
): PasteSchematicResult {
  if (clipboard.nodes.length === 0) {
    return { ok: true, graph, pastedNodeIds: [] };
  }

  // Enforce per-part instance quotas before mutating
  if (options.maxPartInstances) {
    const requestedByPart: Record<string, number> = {};
    for (const n of clipboard.nodes) {
      requestedByPart[n.partName] = (requestedByPart[n.partName] ?? 0) + 1;
    }
    const usedByPart: Record<string, number> = {};
    for (const n of graph.nodes) {
      usedByPart[n.partName] = (usedByPart[n.partName] ?? 0) + 1;
    }
    for (const [partName, requested] of Object.entries(requestedByPart)) {
      const limit = options.maxPartInstances[partName as StandardChipName];
      if (limit !== undefined) {
        const used = usedByPart[partName] ?? 0;
        const remaining = Math.max(0, limit - used);
        if (used + requested > limit) {
          return {
            ok: false,
            blockedPart: partName,
            remaining,
            requested,
            error: `Cannot paste: ${partName} limit is ${limit} (${remaining} remaining, clipboard needs ${requested}).`,
          };
        }
      }
    }
  }

  const existingIds = new Set(graph.nodes.map((n) => n.id));
  const idMap = new Map<string, string>();
  const snap = options.snapGrid && options.snapGrid > 0 ? options.snapGrid : 0;

  const snapVal = (v: number) => (snap > 0 ? Math.round(v / snap) * snap : Math.round(v));

  const pastedNodes: SchematicNode[] = [];
  const pastedNodeIds: string[] = [];

  for (const srcNode of clipboard.nodes) {
    let suffix = 1;
    while (existingIds.has(`${srcNode.partName}_${suffix}`)) suffix++;
    const newId = `${srcNode.partName}_${suffix}`;
    existingIds.add(newId);
    idMap.set(srcNode.id, newId);
    pastedNodeIds.push(newId);
    pastedNodes.push({
      id: newId,
      partName: srcNode.partName,
      x: snapVal(srcNode.x + options.offsetX),
      y: snapVal(srcNode.y + options.offsetY),
    });
  }

  const existingEdgeIds = new Set(graph.edges.map((e) => e.id));
  let edgeSeq = 1;
  const pastedEdges: SchematicEdge[] = [];

  for (const srcEdge of clipboard.edges) {
    if (srcEdge.source.kind !== 'partPin' || srcEdge.target.kind !== 'partPin') continue;
    const newSrcNodeId = idMap.get(srcEdge.source.nodeId);
    const newTgtNodeId = idMap.get(srcEdge.target.nodeId);
    if (!newSrcNodeId || !newTgtNodeId) continue;

    while (existingEdgeIds.has(`e_paste_${edgeSeq}`)) edgeSeq++;
    const newEdgeId = `e_paste_${edgeSeq++}`;
    existingEdgeIds.add(newEdgeId);

    // Strip custom wireName so schematicToHdl assigns fresh collision-free internal wire names
    pastedEdges.push({
      id: newEdgeId,
      source: {
        kind: 'partPin',
        nodeId: newSrcNodeId,
        pin: srcEdge.source.pin,
        ...(srcEdge.source.slice ? { slice: { ...srcEdge.source.slice } } : {}),
      },
      target: {
        kind: 'partPin',
        nodeId: newTgtNodeId,
        pin: srcEdge.target.pin,
        ...(srcEdge.target.slice ? { slice: { ...srcEdge.target.slice } } : {}),
      },
    });
  }

  return {
    ok: true,
    graph: {
      ...graph,
      nodes: [...graph.nodes, ...pastedNodes],
      edges: [...graph.edges, ...pastedEdges],
    },
    pastedNodeIds,
  };
}
