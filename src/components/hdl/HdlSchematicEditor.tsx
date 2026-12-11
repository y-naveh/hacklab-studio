import {
  Activity,
  AlertCircle,
  BoxSelect,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  Focus,
  Hand,
  Image as ImageIcon,
  LayoutGrid,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  SkipForward,
  StepForward,
  Trash2,
  Undo2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatBusValue } from '../../core/hdl/runner';
import {
  autoLayoutSchematic,
  buildCustomChipSpecMap,
  clearStoredSchematicLayout,
  evaluateSchematicEdgeSignals,
  extractGraphPinPositions,
  extractSchematicClipboard,
  formatSlice,
  getEdgeSignalNetKey,
  getNodeDimensions,
  getTerminalDimensions,
  NODE_HEADER_H,
  NODE_PIN_OFFSET_Y,
  NODE_PIN_ROW_H,
  pasteSchematicClipboard,
  resolveEdgeWireNames,
  resolveSchematicChipSpec,
  saveStoredSchematicLayout,
  SchematicChipSpec,
  SchematicClipboard,
  SchematicEdge,
  SchematicEdgeSignal,
  SchematicEndpoint,
  SchematicGraph,
  SchematicNode,
  SchematicPinPositions,
  SchematicPosition,
  schematicToHdl,
  TERMINAL_HEIGHT,
  TERMINAL_IN_X,
  TERMINAL_ROW_GAP,
  TERMINAL_TOP_Y,
} from '../../core/hdl/schematic';
import { formatChipSignature, STANDARD_CHIPS } from '../../core/hdl/standardChips';
import { parseHdlIntLiteral } from '../../core/hdl/testParser';
import {
  BusSlice,
  NumberFormat,
  PinDef,
  STANDARD_CHIP_NAMES,
  StandardChipName,
} from '../../core/hdl/types';
import { HdlLiveSimController } from './useHdlLiveSim';

export interface HdlSchematicHandle {
  addNode(partName: string): void;
}

interface HdlSchematicEditorProps {
  graph: SchematicGraph;
  onGraphEdit: (nextGraph: SchematicGraph, nextHdl: string) => void;
  onVisualMove?: (
    nextGraph: SchematicGraph,
    positions: Record<string, SchematicPosition>,
    pinPositions: SchematicPinPositions
  ) => void;
  onPositionsChange?: (
    positions: Record<string, SchematicPosition>,
    pinPositions: SchematicPinPositions
  ) => void;
  onRunShortcut?: () => void;
  editableHeader: boolean;
  allowedParts?: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  customChips?: Record<string, string>;
  compileStatus: {
    ok: boolean;
    gateCost: number;
    criticalDepth: number;
    errorCount: number;
  };
  liveSim?: HdlLiveSimController;
  numberFormat?: NumberFormat;
  layoutStorageKey?: string;
}

interface PortDescriptor {
  key: string;
  side: 'source' | 'target';
  endpoint: SchematicEndpoint;
  width: number;
  x: number;
  y: number;
}

interface PendingWire {
  phase: 'drag' | 'click';
  origin: PortDescriptor;
  startClientX: number;
  startClientY: number;
  movedBeyondThreshold: boolean;
  curX: number;
  curY: number;
  hoveredTarget: PortDescriptor | null;
}

interface SlicePromptState {
  source: SchematicEndpoint;
  target: SchematicEndpoint;
  sourceWidth: number;
  targetWidth: number;
  sliceOn: 'source' | 'target';
  wideWidth: number;
  narrowWidth: number;
  startBit: string;
  endBit: string;
  anchorX: number;
  anchorY: number;
}

interface PinEditorModalState {
  mode: 'add' | 'edit';
  kind: 'in' | 'out';
  originalName?: string;
}

interface LiveBusInputPrompt {
  pinName: string;
  width: number;
  draft: string;
  anchorX: number;
  anchorY: number;
}

interface MarqueeBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

type ActiveInteraction =
  | {
      kind: 'groupDrag';
      anchorKey: string;
      wasAlreadySelected: boolean;
      hasMoved: boolean;
      preDragGraph: SchematicGraph;
      startWorldX: number;
      startWorldY: number;
      anchorStartX: number;
      anchorStartY: number;
      origNodes: Record<string, SchematicPosition>;
      origInPins: Record<string, SchematicPosition>;
      origOutPins: Record<string, SchematicPosition>;
    }
  | {
      kind: 'marquee';
      startWorldX: number;
      startWorldY: number;
      additive: boolean;
      baseSelection: Set<string>;
    }
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      origPanX: number;
      origPanY: number;
    }
  | null;

const PALETTE_GROUPS: Array<{ title: string; chips: StandardChipName[] }> = [
  { title: 'Primitives', chips: ['Nand', 'DFF', 'ARegister', 'DRegister', 'Screen', 'Keyboard', 'ROM32K'] },
  {
    title: 'Logic',
    chips: [
      'Not', 'And', 'Or', 'Xor', 'Mux', 'DMux', 'Not16', 'And16', 'Or16', 'Mux16',
      'Or8Way', 'DMux4Way', 'DMux8Way', 'Mux4Way16', 'Mux8Way16',
    ],
  },
  { title: 'Arithmetic', chips: ['HalfAdder', 'FullAdder', 'Add16', 'Inc16', 'ALU'] },
  { title: 'Sequential', chips: ['Bit', 'Register', 'RAM8', 'RAM64', 'RAM512', 'RAM4K', 'RAM16K', 'PC'] },
  { title: 'System', chips: ['Memory', 'CPU', 'Computer'] },
];

const GRID_STEP = 16;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;
const WIRE_DRAG_THRESHOLD_PX = 5;
const PORT_SNAP_SCREEN_PX = 20;
const PORT_HIT_RADIUS = 16;
const PORT_BASE_RADIUS = 8;
const PORT_HOVER_RADIUS = 9.5;

function getPartPinY(idx: number): number {
  return NODE_HEADER_H + idx * NODE_PIN_ROW_H + NODE_PIN_OFFSET_Y;
}

function getDefaultOutColumnX(
  graph: SchematicGraph,
  customSpecs: Record<string, SchematicChipSpec>
): number {
  let maxRight = 480;
  for (const n of graph.nodes) {
    const spec = resolveSchematicChipSpec(n.partName, customSpecs);
    const dims = getNodeDimensions(spec);
    if (n.x + dims.width + 96 > maxRight) maxRight = n.x + dims.width + 96;
  }
  return maxRight;
}

function resolveInPinPos(graph: SchematicGraph, pinName: string, idx: number): SchematicPosition {
  return (
    graph.inPositions?.[pinName] ?? {
      x: TERMINAL_IN_X,
      y: TERMINAL_TOP_Y + idx * (TERMINAL_HEIGHT + TERMINAL_ROW_GAP),
    }
  );
}

function resolveOutPinPos(
  graph: SchematicGraph,
  pinName: string,
  idx: number,
  defaultOutX: number
): SchematicPosition {
  return (
    graph.outPositions?.[pinName] ?? {
      x: defaultOutX,
      y: TERMINAL_TOP_Y + idx * (TERMINAL_HEIGHT + TERMINAL_ROW_GAP),
    }
  );
}

function buildResolvedPinPositions(
  graph: SchematicGraph,
  defaultOutX: number
): SchematicPinPositions {
  const inMap: Record<string, SchematicPosition> = {};
  graph.inputs.forEach((pin, idx) => {
    inMap[pin.name] = { ...resolveInPinPos(graph, pin.name, idx) };
  });
  const outMap: Record<string, SchematicPosition> = {};
  graph.outputs.forEach((pin, idx) => {
    outMap[pin.name] = { ...resolveOutPinPos(graph, pin.name, idx, defaultOutX) };
  });
  return { in: inMap, out: outMap };
}

function endpointIdentity(ep: SchematicEndpoint): string {
  if (ep.kind === 'const') return `const:${ep.value}`;
  if (ep.kind === 'chipIn') return `chipIn:${ep.pin}${formatSlice(ep.slice)}`;
  if (ep.kind === 'chipOut') return `chipOut:${ep.pin}${formatSlice(ep.slice)}`;
  return `partPin:${ep.nodeId}:${ep.pin}${formatSlice(ep.slice)}`;
}

function isPortCompatible(a: PortDescriptor, b: PortDescriptor): boolean {
  if (a.key === b.key || a.side === b.side) return false;
  const src = a.side === 'source' ? a : b;
  const tgt = a.side === 'target' ? a : b;
  if (src.endpoint.kind === 'chipIn' && tgt.endpoint.kind === 'chipOut') return false;
  return true;
}

function getPinPortPos(
  ep: SchematicEndpoint,
  graph: SchematicGraph,
  defaultOutX: number,
  customSpecs: Record<string, SchematicChipSpec>
): SchematicPosition | null {
  if (ep.kind === 'chipIn') {
    const idx = graph.inputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    const pin = graph.inputs[idx];
    const pos = resolveInPinPos(graph, pin.name, idx);
    const dims = getTerminalDimensions(pin);
    return { x: pos.x + dims.width, y: pos.y + dims.height / 2 };
  }
  if (ep.kind === 'chipOut') {
    const idx = graph.outputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    const pin = graph.outputs[idx];
    const pos = resolveOutPinPos(graph, pin.name, idx, defaultOutX);
    const dims = getTerminalDimensions(pin);
    return { x: pos.x, y: pos.y + dims.height / 2 };
  }
  if (ep.kind === 'partPin') {
    const node = graph.nodes.find((n) => n.id === ep.nodeId);
    if (!node) return null;
    const spec = resolveSchematicChipSpec(node.partName, customSpecs);
    if (!spec) return null;
    const dims = getNodeDimensions(spec);
    const inIdx = spec.inputs.findIndex((p) => p.name === ep.pin);
    if (inIdx !== -1) {
      return { x: node.x, y: node.y + getPartPinY(inIdx) };
    }
    const outIdx = spec.outputs.findIndex((p) => p.name === ep.pin);
    if (outIdx !== -1) {
      return { x: node.x + dims.width, y: node.y + getPartPinY(outIdx) };
    }
  }
  return null;
}

function buildWirePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { d: string; midX: number; midY: number } {
  if (x2 > x1 + 24) {
    const dx = Math.max(40, (x2 - x1) * 0.45);
    const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    return { d, midX: (x1 + x2) / 2, midY: (y1 + y2) / 2 };
  }
  const loopOffset = 46;
  const bendY = Math.max(y1, y2) + 54;
  const d = `M ${x1} ${y1} C ${x1 + loopOffset} ${y1}, ${x1 + loopOffset} ${bendY}, ${(x1 + x2) / 2} ${bendY} S ${x2 - loopOffset} ${y2}, ${x2} ${y2}`;
  return { d, midX: (x1 + x2) / 2, midY: bendY - 4 };
}

function isTypingElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

function boxesIntersect(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): boolean {
  const minBx = Math.min(bx1, bx2);
  const maxBx = Math.max(bx1, bx2);
  const minBy = Math.min(by1, by2);
  const maxBy = Math.max(by1, by2);
  return ax <= maxBx && ax + aw >= minBx && ay <= maxBy && ay + ah >= minBy;
}

function formatCompactSignal(val: number, width: number, fmt: NumberFormat): string {
  if (width === 1) return String(val & 1);
  if (fmt === 'bin' && width > 8) {
    // Keep wide 16-bit binary badges readable on wires/pills using hex fallback when very long?
    // Actually full 16-bit binary fits in a slightly wider pill if user chose bin!
    return formatBusValue(val, width, 'bin');
  }
  return formatBusValue(val, width, fmt);
}

export const HdlSchematicEditor = forwardRef<HdlSchematicHandle, HdlSchematicEditorProps>(
  function HdlSchematicEditor(
    {
      graph,
      onGraphEdit,
      onVisualMove,
      onPositionsChange,
      onRunShortcut,
      editableHeader,
      allowedParts,
      maxPartInstances,
      customChips,
      compileStatus,
      liveSim,
      numberFormat = 'dec',
      layoutStorageKey,
    },
    ref
  ) {
    const rootWrapRef = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const sceneGroupRef = useRef<SVGGElement | null>(null);
    const canvasWrapRef = useRef<HTMLDivElement | null>(null);

    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [isPanning, setIsPanning] = useState(false);
    const [isGroupDragging, setIsGroupDragging] = useState(false);
    const [snapEnabled, setSnapEnabled] = useState(true);
    const [signalFocusEnabled, setSignalFocusEnabled] = useState(true);
    const [cursorMode, setCursorMode] = useState<'pan' | 'select'>('pan');
    const [liveSimEnabled, setLiveSimEnabled] = useState(true);
    const [showExportMenu, setShowExportMenu] = useState(false);
    const [hoveredPortKey, setHoveredPortKey] = useState<string | null>(null);
    const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

    const [search, setSearch] = useState('');
    const [selectedItems, setSelectedItems] = useState<Set<string>>(() => new Set());
    const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
    const [marqueeBox, setMarqueeBox] = useState<MarqueeBox | null>(null);
    const [pendingWire, setPendingWire] = useState<PendingWire | null>(null);
    const [slicePrompt, setSlicePrompt] = useState<SlicePromptState | null>(null);
    const [liveBusPrompt, setLiveBusPrompt] = useState<LiveBusInputPrompt | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    const [editingWireEdgeId, setEditingWireEdgeId] = useState<string | null>(null);
    const [wireRenameDraft, setWireRenameDraft] = useState('');
    const [pinModal, setPinModal] = useState<PinEditorModalState | null>(null);
    const [pinNameDraft, setPinNameDraft] = useState('');
    const [pinWidthDraft, setPinWidthDraft] = useState('1');
    const [recentlyChangedEdges, setRecentlyChangedEdges] = useState<Set<string>>(() => new Set());

    // Local Undo / Redo stacks & in-memory schematic clipboard
    const [undoStack, setUndoStack] = useState<SchematicGraph[]>([]);
    const [redoStack, setRedoStack] = useState<SchematicGraph[]>([]);
    const undoStackRef = useRef<SchematicGraph[]>([]);
    const redoStackRef = useRef<SchematicGraph[]>([]);
    const [hasClipboard, setHasClipboard] = useState(false);
    const placeStaggerRef = useRef(0);
    const clipboardRef = useRef<{ data: SchematicClipboard; pasteCount: number } | null>(null);
    const layoutSaveTimerRef = useRef<number | null>(null);

    undoStackRef.current = undoStack;
    redoStackRef.current = redoStack;

    // Refs synced with latest state so window pointer/wheel listeners never suffer stale closures
    const transformRef = useRef({ panX: 0, panY: 0, zoom: 1 });
    const interactionRef = useRef<ActiveInteraction>(null);
    const pendingWireRef = useRef<PendingWire | null>(null);
    const selectedItemsRef = useRef<Set<string>>(selectedItems);
    const snapEnabledRef = useRef(snapEnabled);
    const graphRef = useRef(graph);
    const customChipsRef = useRef(customChips);
    const maxPartInstancesRef = useRef(maxPartInstances);
    const layoutStorageKeyRef = useRef(layoutStorageKey);
    const onVisualMoveRef = useRef(onVisualMove);
    const onGraphEditRef = useRef(onGraphEdit);
    const onPositionsChangeRef = useRef(onPositionsChange);

    selectedItemsRef.current = selectedItems;
    snapEnabledRef.current = snapEnabled;
    graphRef.current = graph;
    customChipsRef.current = customChips;
    maxPartInstancesRef.current = maxPartInstances;
    layoutStorageKeyRef.current = layoutStorageKey;
    onVisualMoveRef.current = onVisualMove;
    onGraphEditRef.current = onGraphEdit;
    onPositionsChangeRef.current = onPositionsChange;

    const schedulePersistLayout = useCallback(
      (positions: Record<string, SchematicPosition>, pinPositions: SchematicPinPositions) => {
        const key = layoutStorageKeyRef.current;
        if (!key) return;
        if (layoutSaveTimerRef.current !== null) {
          window.clearTimeout(layoutSaveTimerRef.current);
        }
        layoutSaveTimerRef.current = window.setTimeout(() => {
          layoutSaveTimerRef.current = null;
          saveStoredSchematicLayout(key, { nodes: positions, pins: pinPositions });
        }, 200);
      },
      []
    );

    useEffect(() => {
      return () => {
        if (layoutSaveTimerRef.current !== null) {
          window.clearTimeout(layoutSaveTimerRef.current);
        }
      };
    }, []);

    const setSelectedItemsSync = useCallback((next: Set<string>) => {
      selectedItemsRef.current = next;
      setSelectedItems(next);
    }, []);

    const updateTransform = useCallback((nextPanX: number, nextPanY: number, nextZoom: number) => {
      transformRef.current = { panX: nextPanX, panY: nextPanY, zoom: nextZoom };
      setPan({ x: nextPanX, y: nextPanY });
      setZoom(nextZoom);
    }, []);

    const setPendingWireSync = useCallback((next: PendingWire | null) => {
      pendingWireRef.current = next;
      setPendingWire(next);
    }, []);

    const customSpecs = useMemo(() => buildCustomChipSpecMap(customChips), [customChips]);
    const customSpecsRef = useRef(customSpecs);
    customSpecsRef.current = customSpecs;

    const edgeWireNames = useMemo(() => resolveEdgeWireNames(graph, customChips), [graph, customChips]);
    const defaultOutX = useMemo(
      () => getDefaultOutColumnX(graph, customSpecs),
      [graph, customSpecs]
    );
    const defaultOutXRef = useRef(defaultOutX);
    defaultOutXRef.current = defaultOutX;

    const partCounts = useMemo(() => {
      const counts: Record<string, number> = {};
      for (const n of graph.nodes) counts[n.partName] = (counts[n.partName] ?? 0) + 1;
      return counts;
    }, [graph.nodes]);

    // Live simulation signal evaluation for all edges
    const showLiveOverlay = Boolean(
      liveSim && liveSimEnabled && liveSim.compiled && liveSim.snapshot
    );

    const edgeSignals = useMemo<Record<string, SchematicEdgeSignal>>(() => {
      if (!showLiveOverlay || !liveSim?.snapshot) return {};
      return evaluateSchematicEdgeSignals(graph, liveSim.snapshot, customChips);
    }, [showLiveOverlay, liveSim?.snapshot, graph, customChips]);

    const prevEdgeSignals = useMemo<Record<string, SchematicEdgeSignal>>(() => {
      if (!showLiveOverlay || !liveSim?.prevSnapshot) return {};
      return evaluateSchematicEdgeSignals(graph, liveSim.prevSnapshot, customChips);
    }, [showLiveOverlay, liveSim?.prevSnapshot, graph, customChips]);

    // Briefly highlight edges whose live signal changed on the most recent eval/step
    useEffect(() => {
      if (!showLiveOverlay || !liveSim?.prevSnapshot) {
        setRecentlyChangedEdges(new Set());
        return;
      }
      const changed = new Set<string>();
      for (const [edgeId, sig] of Object.entries(edgeSignals)) {
        const prev = prevEdgeSignals[edgeId];
        if (prev && prev.value !== sig.value) {
          changed.add(edgeId);
        }
      }
      if (changed.size === 0) return;
      setRecentlyChangedEdges(changed);
      const timer = window.setTimeout(() => {
        setRecentlyChangedEdges(new Set());
      }, 700);
      return () => window.clearTimeout(timer);
    }, [liveSim?.version, showLiveOverlay, edgeSignals, prevEdgeSignals, liveSim?.prevSnapshot]);

    // Unified port registry sharing exact coordinates with rendered SVG ports & Bezier wires
    const allPorts = useMemo<PortDescriptor[]>(() => {
      const ports: PortDescriptor[] = [];
      graph.inputs.forEach((pin, idx) => {
        const pos = resolveInPinPos(graph, pin.name, idx);
        const dims = getTerminalDimensions(pin);
        ports.push({
          key: `chipIn:${pin.name}`,
          side: 'source',
          endpoint: { kind: 'chipIn', pin: pin.name },
          width: pin.width,
          x: pos.x + dims.width,
          y: pos.y + dims.height / 2,
        });
      });
      graph.outputs.forEach((pin, idx) => {
        const pos = resolveOutPinPos(graph, pin.name, idx, defaultOutX);
        const dims = getTerminalDimensions(pin);
        ports.push({
          key: `chipOut:${pin.name}`,
          side: 'target',
          endpoint: { kind: 'chipOut', pin: pin.name },
          width: pin.width,
          x: pos.x,
          y: pos.y + dims.height / 2,
        });
      });
      for (const node of graph.nodes) {
        const spec = resolveSchematicChipSpec(node.partName, customSpecs);
        if (!spec) continue;
        const dims = getNodeDimensions(spec);
        spec.inputs.forEach((pin, idx) => {
          ports.push({
            key: `partIn:${node.id}:${pin.name}`,
            side: 'target',
            endpoint: { kind: 'partPin', nodeId: node.id, pin: pin.name },
            width: pin.width,
            x: node.x,
            y: node.y + getPartPinY(idx),
          });
        });
        spec.outputs.forEach((pin, idx) => {
          ports.push({
            key: `partOut:${node.id}:${pin.name}`,
            side: 'source',
            endpoint: { kind: 'partPin', nodeId: node.id, pin: pin.name },
            width: pin.width,
            x: node.x + dims.width,
            y: node.y + getPartPinY(idx),
          });
        });
      }
      return ports;
    }, [graph, defaultOutX, customSpecs]);

    const portByKey = useMemo(() => {
      const m = new Map<string, PortDescriptor>();
      for (const p of allPorts) m.set(p.key, p);
      return m;
    }, [allPorts]);

    // Set of port keys currently attached to at least one edge or constant tie-off
    const connectedPortKeys = useMemo(() => {
      const set = new Set<string>();
      for (const e of graph.edges) {
        if (e.source.kind === 'chipIn') {
          set.add(`chipIn:${e.source.pin}`);
        } else if (e.source.kind === 'partPin') {
          set.add(`partOut:${e.source.nodeId}:${e.source.pin}`);
        }
        if (e.target.kind === 'chipOut') {
          set.add(`chipOut:${e.target.pin}`);
        } else if (e.target.kind === 'partPin') {
          set.add(`partIn:${e.target.nodeId}:${e.target.pin}`);
        }
      }
      return set;
    }, [graph.edges]);

    // Active signal net key for fan-out focus highlighting & dimming unrelated wires
    const activeFocusNetKey = useMemo(() => {
      if (!signalFocusEnabled) return null;
      const focusEdgeId = hoveredEdgeId ?? selectedEdgeId;
      if (!focusEdgeId) return null;
      const edge = graph.edges.find((e) => e.id === focusEdgeId);
      return edge ? getEdgeSignalNetKey(edge) : null;
    }, [signalFocusEnabled, hoveredEdgeId, selectedEdgeId, graph.edges]);

    const allPortsRef = useRef(allPorts);
    allPortsRef.current = allPorts;

    // Clean up stale selection / wiring if graph changes externally
    useEffect(() => {
      const validKeys = new Set<string>();
      for (const n of graph.nodes) validKeys.add(`node:${n.id}`);
      for (const p of graph.inputs) validKeys.add(`in:${p.name}`);
      for (const p of graph.outputs) validKeys.add(`out:${p.name}`);

      let changed = false;
      const nextSel = new Set<string>();
      for (const k of selectedItemsRef.current) {
        if (validKeys.has(k)) nextSel.add(k);
        else changed = true;
      }
      if (changed) setSelectedItemsSync(nextSel);

      if (selectedEdgeId && !graph.edges.some((e) => e.id === selectedEdgeId)) {
        setSelectedEdgeId(null);
      }
      if (hoveredEdgeId && !graph.edges.some((e) => e.id === hoveredEdgeId)) {
        setHoveredEdgeId(null);
      }
      if (editingWireEdgeId && !graph.edges.some((e) => e.id === editingWireEdgeId)) {
        setEditingWireEdgeId(null);
      }
      if (pendingWireRef.current && !portByKey.has(pendingWireRef.current.origin.key)) {
        setPendingWireSync(null);
      }
    }, [
      graph,
      selectedEdgeId,
      hoveredEdgeId,
      editingWireEdgeId,
      portByKey,
      setPendingWireSync,
      setSelectedItemsSync,
    ]);

    const showToast = useCallback((msg: string) => {
      setToast(msg);
      window.setTimeout(() => {
        setToast((prev) => (prev === msg ? null : prev));
      }, 3200);
    }, []);

    const snapCoord = useCallback((val: number): number => {
      return snapEnabledRef.current ? Math.round(val / GRID_STEP) * GRID_STEP : Math.round(val);
    }, []);

    const clientToCanvas = useCallback((clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const { panX, panY, zoom: curZoom } = transformRef.current;
      return {
        x: (clientX - rect.left - panX) / curZoom,
        y: (clientY - rect.top - panY) / curZoom,
      };
    }, []);

    const snapshotCurrentGraph = useCallback((base: SchematicGraph = graphRef.current): SchematicGraph => {
      const resolvedPins = buildResolvedPinPositions(base, defaultOutXRef.current);
      return {
        ...base,
        nodes: base.nodes.map((n) => ({ ...n })),
        edges: base.edges.map((e) => ({ ...e })),
        inPositions: resolvedPins.in,
        outPositions: resolvedPins.out,
      };
    }, []);

    const pushUndoSnapshot = useCallback((snap: SchematicGraph) => {
      const nextUndo = [...undoStackRef.current.slice(-39), snap];
      undoStackRef.current = nextUndo;
      redoStackRef.current = [];
      setUndoStack(nextUndo);
      setRedoStack([]);
    }, []);

    const commitGraph = useCallback(
      (nextGraph: SchematicGraph, pushHistory = true) => {
        if (pushHistory) {
          pushUndoSnapshot(snapshotCurrentGraph(graphRef.current));
        }
        const posMap: Record<string, SchematicPosition> = {};
        for (const n of nextGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
        const pinPosMap = buildResolvedPinPositions(nextGraph, defaultOutXRef.current);
        const graphWithPins: SchematicGraph = {
          ...nextGraph,
          inPositions: pinPosMap.in,
          outPositions: pinPosMap.out,
        };
        onPositionsChangeRef.current?.(posMap, pinPosMap);
        schedulePersistLayout(posMap, pinPosMap);
        graphRef.current = graphWithPins;
        const hdl = schematicToHdl(graphWithPins, customChipsRef.current);
        onGraphEditRef.current(graphWithPins, hdl);
      },
      [pushUndoSnapshot, snapshotCurrentGraph, schedulePersistLayout]
    );

    const placeNode = useCallback(
      (partName: string, coords?: SchematicPosition) => {
        const curGraph = graphRef.current;
        if (maxPartInstances && partName in maxPartInstances) {
          const limit = maxPartInstances[partName as StandardChipName];
          const used = curGraph.nodes.filter((n) => n.partName === partName).length;
          if (limit !== undefined && used >= limit) {
            showToast(`Limit reached for ${partName} (max ${limit}).`);
            return;
          }
        }
        const existingNums = new Set(curGraph.nodes.map((n) => n.id));
        let idx = 1;
        while (existingNums.has(`${partName}_${idx}`)) idx++;
        const id = `${partName}_${idx}`;
        const stagger = (placeStaggerRef.current++ % 6) * 32;

        let x: number;
        let y: number;
        if (coords) {
          x = coords.x;
          y = coords.y;
        } else {
          const rect = svgRef.current?.getBoundingClientRect();
          const { panX, panY, zoom: curZoom } = transformRef.current;
          if (rect && rect.width > 0 && rect.height > 0) {
            const centerWorldX = (rect.width * 0.45 - panX) / curZoom;
            const centerWorldY = (rect.height * 0.35 - panY) / curZoom;
            x = Math.max(192, centerWorldX - 80 + stagger);
            y = Math.max(48, centerWorldY - 32 + stagger);
          } else {
            x = 240 + stagger;
            y = 80 + stagger;
          }
        }

        const nextGraph: SchematicGraph = {
          ...curGraph,
          nodes: [...curGraph.nodes, { id, partName, x: snapCoord(x), y: snapCoord(y) }],
        };
        setSelectedItemsSync(new Set([`node:${id}`]));
        setSelectedEdgeId(null);
        setPendingWireSync(null);
        commitGraph(nextGraph);
        canvasWrapRef.current?.focus({ preventScroll: true });
      },
      [maxPartInstances, commitGraph, showToast, setPendingWireSync, setSelectedItemsSync, snapCoord]
    );

    useImperativeHandle(ref, () => ({
      addNode(partName: string) {
        placeNode(partName);
      },
    }));

    const restoreHistorySnapshot = useCallback(
      (targetGraph: SchematicGraph) => {
        const curHdl = schematicToHdl(graphRef.current, customChipsRef.current);
        const posMap: Record<string, SchematicPosition> = {};
        for (const n of targetGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
        const pinPosMap = buildResolvedPinPositions(targetGraph, defaultOutXRef.current);
        const fullTarget: SchematicGraph = {
          ...targetGraph,
          inPositions: pinPosMap.in,
          outPositions: pinPosMap.out,
        };
        const targetHdl = schematicToHdl(fullTarget, customChipsRef.current);

        graphRef.current = fullTarget;
        onPositionsChangeRef.current?.(posMap, pinPosMap);
        schedulePersistLayout(posMap, pinPosMap);

        if (targetHdl === curHdl && onVisualMoveRef.current) {
          onVisualMoveRef.current(fullTarget, posMap, pinPosMap);
        } else {
          onGraphEditRef.current(fullTarget, targetHdl);
        }
      },
      [schedulePersistLayout]
    );

    const handleUndo = useCallback(() => {
      const curUndo = undoStackRef.current;
      if (curUndo.length === 0) return;
      const prev = curUndo[curUndo.length - 1];
      const nextUndo = curUndo.slice(0, -1);
      const nextRedo = [...redoStackRef.current.slice(-39), snapshotCurrentGraph(graphRef.current)];
      undoStackRef.current = nextUndo;
      redoStackRef.current = nextRedo;
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
      setPendingWireSync(null);
      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal(null);
      setShowExportMenu(false);
      restoreHistorySnapshot(prev);
    }, [restoreHistorySnapshot, snapshotCurrentGraph, setPendingWireSync]);

    const handleRedo = useCallback(() => {
      const curRedo = redoStackRef.current;
      if (curRedo.length === 0) return;
      const next = curRedo[curRedo.length - 1];
      const nextRedo = curRedo.slice(0, -1);
      const nextUndo = [...undoStackRef.current.slice(-39), snapshotCurrentGraph(graphRef.current)];
      redoStackRef.current = nextRedo;
      undoStackRef.current = nextUndo;
      setRedoStack(nextRedo);
      setUndoStack(nextUndo);
      setPendingWireSync(null);
      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal(null);
      setShowExportMenu(false);
      restoreHistorySnapshot(next);
    }, [restoreHistorySnapshot, snapshotCurrentGraph, setPendingWireSync]);

    const selectedGateCount = useMemo(() => {
      let count = 0;
      for (const key of selectedItems) {
        if (key.startsWith('node:')) count++;
      }
      return count;
    }, [selectedItems]);

    const handleCopySelection = useCallback((): boolean => {
      const selectedNodeIds = new Set<string>();
      for (const key of selectedItemsRef.current) {
        if (key.startsWith('node:')) selectedNodeIds.add(key.slice(5));
      }
      if (selectedNodeIds.size === 0) return false;
      const clip = extractSchematicClipboard(graphRef.current, selectedNodeIds);
      if (!clip) return false;
      clipboardRef.current = { data: clip, pasteCount: 0 };
      setHasClipboard(true);
      showToast(`Copied ${clip.nodes.length} gate${clip.nodes.length === 1 ? '' : 's'}`);
      return true;
    }, [showToast]);

    const handlePasteClipboard = useCallback((): boolean => {
      if (!clipboardRef.current) return false;
      const nextPasteCount = clipboardRef.current.pasteCount + 1;
      const offset = nextPasteCount * 32;
      const res = pasteSchematicClipboard(graphRef.current, clipboardRef.current.data, {
        offsetX: offset,
        offsetY: offset,
        snapGrid: snapEnabledRef.current ? GRID_STEP : 0,
        maxPartInstances: maxPartInstancesRef.current,
      });
      if (!res.ok) {
        showToast(res.error);
        return true;
      }
      clipboardRef.current.pasteCount = nextPasteCount;
      setSelectedItemsSync(new Set(res.pastedNodeIds.map((id) => `node:${id}`)));
      setSelectedEdgeId(null);
      setPendingWireSync(null);
      commitGraph(res.graph);
      showToast(`Pasted ${res.pastedNodeIds.length} gate${res.pastedNodeIds.length === 1 ? '' : 's'}`);
      return true;
    }, [commitGraph, showToast, setPendingWireSync, setSelectedItemsSync]);

    const deletableCount = useMemo(() => {
      let count = selectedEdgeId ? 1 : 0;
      for (const key of selectedItems) {
        if (key.startsWith('node:')) count++;
        else if (editableHeader && (key.startsWith('in:') || key.startsWith('out:'))) count++;
      }
      return count;
    }, [selectedItems, selectedEdgeId, editableHeader]);

    const handleDeleteSelection = useCallback(() => {
      const curGraph = graphRef.current;
      const sel = selectedItemsRef.current;

      const nodeIdsToRemove = new Set<string>();
      const inPinsToRemove = new Set<string>();
      const outPinsToRemove = new Set<string>();

      for (const key of sel) {
        if (key.startsWith('node:')) {
          nodeIdsToRemove.add(key.slice(5));
        } else if (editableHeader && key.startsWith('in:')) {
          inPinsToRemove.add(key.slice(3));
        } else if (editableHeader && key.startsWith('out:')) {
          outPinsToRemove.add(key.slice(4));
        }
      }

      if (
        nodeIdsToRemove.size > 0 ||
        inPinsToRemove.size > 0 ||
        outPinsToRemove.size > 0 ||
        selectedEdgeId
      ) {
        const curPins = buildResolvedPinPositions(curGraph, defaultOutXRef.current);
        const nextInPos = { ...curPins.in };
        const nextOutPos = { ...curPins.out };
        for (const p of inPinsToRemove) delete nextInPos[p];
        for (const p of outPinsToRemove) delete nextOutPos[p];

        const nextGraph: SchematicGraph = {
          ...curGraph,
          inputs: curGraph.inputs.filter((p) => !inPinsToRemove.has(p.name)),
          outputs: curGraph.outputs.filter((p) => !outPinsToRemove.has(p.name)),
          nodes: curGraph.nodes.filter((n) => !nodeIdsToRemove.has(n.id)),
          edges: curGraph.edges.filter((e) => {
            if (selectedEdgeId && e.id === selectedEdgeId) return false;
            if (e.source.kind === 'partPin' && nodeIdsToRemove.has(e.source.nodeId)) return false;
            if (e.target.kind === 'partPin' && nodeIdsToRemove.has(e.target.nodeId)) return false;
            if (e.source.kind === 'chipIn' && inPinsToRemove.has(e.source.pin)) return false;
            if (e.target.kind === 'chipOut' && outPinsToRemove.has(e.target.pin)) return false;
            return true;
          }),
          inPositions: nextInPos,
          outPositions: nextOutPos,
        };

        // Keep any non-deleted pins (in Story Mode where editableHeader=false) unselected cleanly
        setSelectedItemsSync(new Set());
        setSelectedEdgeId(null);
        setPendingWireSync(null);
        setSlicePrompt(null);
        setLiveBusPrompt(null);
        setEditingWireEdgeId(null);
        commitGraph(nextGraph);
      }
    }, [editableHeader, selectedEdgeId, commitGraph, setPendingWireSync, setSelectedItemsSync]);

    // Safe keyboard shortcuts using physical e.code + e.key so English, Hebrew, and all layouts work reliably
    useEffect(() => {
      const isKey = (e: KeyboardEvent, code: string, letter: string) =>
        e.code === code || e.key.toLowerCase() === letter;

      const onKeyDown = (e: KeyboardEvent) => {
        const mod = e.ctrlKey || e.metaKey;

        if (mod && (e.code === 'Enter' || e.key === 'Enter')) {
          e.preventDefault();
          onRunShortcut?.();
          return;
        }

        if (e.code === 'Escape' || e.key === 'Escape') {
          if (
            pendingWireRef.current ||
            slicePrompt ||
            liveBusPrompt ||
            editingWireEdgeId ||
            pinModal ||
            showExportMenu
          ) {
            e.preventDefault();
            setPendingWireSync(null);
            setSlicePrompt(null);
            setLiveBusPrompt(null);
            setEditingWireEdgeId(null);
            setPinModal(null);
            setShowExportMenu(false);
          } else if (selectedItemsRef.current.size > 0 || selectedEdgeId) {
            setSelectedItemsSync(new Set());
            setSelectedEdgeId(null);
          }
          return;
        }

        // Only skip schematic shortcuts when focus is inside an editable form field
        if (isTypingElement(e.target) || isTypingElement(document.activeElement)) return;

        // Guard Copy/Paste against active non-empty DOM text selection so normal text copy is never hijacked
        const hasPageTextSelection =
          (window.getSelection()?.toString() ?? '').trim().length > 0;

        // Ctrl/Cmd + A: select all movable items when focus is in the schematic workspace or body
        if (mod && !e.altKey && isKey(e, 'KeyA', 'a')) {
          const activeEl = document.activeElement;
          const inSchematic =
            Boolean(rootWrapRef.current && activeEl && rootWrapRef.current.contains(activeEl)) ||
            activeEl === document.body;
          if (inSchematic && !hasPageTextSelection) {
            e.preventDefault();
            const cur = graphRef.current;
            const all = new Set<string>();
            for (const n of cur.nodes) all.add(`node:${n.id}`);
            for (const p of cur.inputs) all.add(`in:${p.name}`);
            for (const p of cur.outputs) all.add(`out:${p.name}`);
            setSelectedEdgeId(null);
            setSelectedItemsSync(all);
          }
          return;
        }

        // Ctrl/Cmd + C: copy selected gate nodes (ignoring IN/OUT terminals) + internal edges
        if (mod && !e.altKey && !e.shiftKey && isKey(e, 'KeyC', 'c')) {
          if (hasPageTextSelection) return;
          if (handleCopySelection()) {
            e.preventDefault();
          }
          return;
        }

        // Ctrl/Cmd + V: paste cloned gates with offset (+32,+32), fresh wires & quota enforcement
        if (mod && !e.altKey && !e.shiftKey && isKey(e, 'KeyV', 'v')) {
          if (hasPageTextSelection) return;
          if (handlePasteClipboard()) {
            e.preventDefault();
          }
          return;
        }

        if (
          e.code === 'Delete' ||
          e.code === 'Backspace' ||
          e.key === 'Delete' ||
          e.key === 'Backspace'
        ) {
          if (selectedItemsRef.current.size > 0 || selectedEdgeId) {
            e.preventDefault();
            handleDeleteSelection();
          }
          return;
        }

        // Universal Undo (Ctrl/Cmd+Z) & Redo (Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y), layout-independent
        if (mod && !e.altKey && isKey(e, 'KeyZ', 'z')) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (mod && !e.altKey && !e.shiftKey && isKey(e, 'KeyY', 'y')) {
          e.preventDefault();
          handleRedo();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      selectedEdgeId,
      slicePrompt,
      liveBusPrompt,
      editingWireEdgeId,
      pinModal,
      showExportMenu,
      handleCopySelection,
      handlePasteClipboard,
      handleDeleteSelection,
      handleUndo,
      handleRedo,
      onRunShortcut,
      setPendingWireSync,
      setSelectedItemsSync,
    ]);

    // Native non-passive wheel listener for smooth zoom-toward-cursor
    useEffect(() => {
      const el = canvasWrapRef.current;
      if (!el) return;

      const handleWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0 || rect.height === 0) return;

        let deltaY = e.deltaY;
        if (e.deltaMode === 1) deltaY *= 32;
        else if (e.deltaMode === 2) deltaY *= 300;

        const clampedDelta = Math.max(-240, Math.min(240, deltaY));
        const zoomFactor = Math.exp(-clampedDelta * 0.0018);

        const { panX, panY, zoom: curZoom } = transformRef.current;
        const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, curZoom * zoomFactor));
        if (Math.abs(nextZoom - curZoom) < 1e-5) return;

        const cursorX = e.clientX - rect.left;
        const cursorY = e.clientY - rect.top;
        const worldX = (cursorX - panX) / curZoom;
        const worldY = (cursorY - panY) / curZoom;

        const nextPanX = cursorX - worldX * nextZoom;
        const nextPanY = cursorY - worldY * nextZoom;

        updateTransform(nextPanX, nextPanY, nextZoom);
      };

      el.addEventListener('wheel', handleWheel, { passive: false });
      return () => el.removeEventListener('wheel', handleWheel);
    }, [updateTransform]);

    const addConnectionEdge = useCallback(
      (source: SchematicEndpoint, target: SchematicEndpoint) => {
        const curGraph = graphRef.current;
        const srcId = endpointIdentity(source);
        const tgtId = endpointIdentity(target);

        const alreadyExists = curGraph.edges.some(
          (e) => endpointIdentity(e.source) === srcId && endpointIdentity(e.target) === tgtId
        );
        if (alreadyExists) return;

        const newEdge: SchematicEdge = {
          id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          source,
          target,
        };

        const targetSliceStr = target.kind !== 'const' ? formatSlice(target.slice) : '';

        const filtered = curGraph.edges.filter((e) => {
          if (target.kind === 'partPin' && e.target.kind === 'partPin') {
            if (e.target.nodeId === target.nodeId && e.target.pin === target.pin) {
              if (formatSlice(e.target.slice) === targetSliceStr) return false;
            }
          }
          if (target.kind === 'chipOut' && e.target.kind === 'chipOut') {
            if (e.target.pin === target.pin && formatSlice(e.target.slice) === targetSliceStr) {
              return false;
            }
          }
          return true;
        });

        commitGraph({ ...curGraph, edges: [...filtered, newEdge] });
      },
      [commitGraph]
    );

    const computeClampedPopoverPos = useCallback(
      (clientPos?: { clientX: number; clientY: number }, popW = 328, popH = 200) => {
        const wrapRect = canvasWrapRef.current?.getBoundingClientRect();
        const pad = 12;
        if (!wrapRect) return { anchorX: 16, anchorY: 16 };
        const rawX = clientPos
          ? clientPos.clientX - wrapRect.left - popW / 2
          : (wrapRect.width - popW) / 2;
        const rawY = clientPos ? clientPos.clientY - wrapRect.top + 14 : 44;
        const maxX = Math.max(pad, wrapRect.width - popW - pad);
        const maxY = Math.max(pad, wrapRect.height - popH - pad);
        return {
          anchorX: Math.round(Math.max(pad, Math.min(maxX, rawX))),
          anchorY: Math.round(Math.max(pad, Math.min(maxY, rawY))),
        };
      },
      []
    );

    const finalizeWireConnection = useCallback(
      (
        src: PortDescriptor,
        tgt: PortDescriptor,
        clientPos?: { clientX: number; clientY: number }
      ) => {
        if (src.endpoint.kind === 'chipIn' && tgt.endpoint.kind === 'chipOut') {
          showToast('HDL requires at least one part between IN and OUT pins.');
          return;
        }
        if (src.width === tgt.width) {
          addConnectionEdge(src.endpoint, tgt.endpoint);
          return;
        }
        const sliceOn = src.width > tgt.width ? 'source' : 'target';
        const wideWidth = Math.max(src.width, tgt.width);
        const narrowWidth = Math.min(src.width, tgt.width);
        const { anchorX, anchorY } = computeClampedPopoverPos(clientPos);
        setSlicePrompt({
          source: src.endpoint,
          target: tgt.endpoint,
          sourceWidth: src.width,
          targetWidth: tgt.width,
          sliceOn,
          wideWidth,
          narrowWidth,
          startBit: '0',
          endBit: String(narrowWidth - 1),
          anchorX,
          anchorY,
        });
      },
      [addConnectionEdge, showToast, computeClampedPopoverPos]
    );

    const finalizeWireConnectionRef = useRef(finalizeWireConnection);
    finalizeWireConnectionRef.current = finalizeWireConnection;

    const findNearestPort = useCallback(
      (
        origin: PortDescriptor,
        worldX: number,
        worldY: number,
        curZoom: number,
        requireCompatible: boolean
      ): PortDescriptor | null => {
        let best: PortDescriptor | null = null;
        let bestDistSq = PORT_SNAP_SCREEN_PX * PORT_SNAP_SCREEN_PX;

        for (const p of allPortsRef.current) {
          if (p.key === origin.key || p.side === origin.side) continue;
          if (requireCompatible && !isPortCompatible(origin, p)) continue;
          const dx = (p.x - worldX) * curZoom;
          const dy = (p.y - worldY) * curZoom;
          const distSq = dx * dx + dy * dy;
          if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            best = p;
          }
        }
        return best;
      },
      []
    );

    // Window-level pointer tracking for group drags, marquee selection, panning, and drag/click wiring
    useEffect(() => {
      const emitVisualUpdate = (nextGraph: SchematicGraph) => {
        const posMap: Record<string, SchematicPosition> = {};
        for (const n of nextGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
        const pinPosMap = buildResolvedPinPositions(nextGraph, defaultOutXRef.current);
        const fullNext: SchematicGraph = {
          ...nextGraph,
          inPositions: pinPosMap.in,
          outPositions: pinPosMap.out,
        };
        graphRef.current = fullNext;
        onPositionsChangeRef.current?.(posMap, pinPosMap);
        if (onVisualMoveRef.current) {
          onVisualMoveRef.current(fullNext, posMap, pinPosMap);
        } else {
          onGraphEditRef.current(fullNext, schematicToHdl(fullNext, customChipsRef.current));
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        const active = interactionRef.current;

        if (active?.kind === 'groupDrag') {
          const pt = clientToCanvas(e.clientX, e.clientY);
          const rawAnchorX = active.anchorStartX + (pt.x - active.startWorldX);
          const rawAnchorY = active.anchorStartY + (pt.y - active.startWorldY);
          const targetAnchorX = snapCoord(rawAnchorX);
          const targetAnchorY = snapCoord(rawAnchorY);
          const dx = targetAnchorX - active.anchorStartX;
          const dy = targetAnchorY - active.anchorStartY;

          const curGraph = graphRef.current;
          const curPinPos = buildResolvedPinPositions(curGraph, defaultOutXRef.current);

          let anyChanged = false;
          const nextNodes = curGraph.nodes.map((n) => {
            const orig = active.origNodes[n.id];
            if (!orig) return n;
            const nx = orig.x + dx;
            const ny = orig.y + dy;
            if (nx !== n.x || ny !== n.y) anyChanged = true;
            return { ...n, x: nx, y: ny };
          });

          const nextInPos = { ...curPinPos.in };
          for (const [pinName, orig] of Object.entries(active.origInPins)) {
            const nx = orig.x + dx;
            const ny = orig.y + dy;
            if (!nextInPos[pinName] || nextInPos[pinName].x !== nx || nextInPos[pinName].y !== ny) {
              anyChanged = true;
            }
            nextInPos[pinName] = { x: nx, y: ny };
          }

          const nextOutPos = { ...curPinPos.out };
          for (const [pinName, orig] of Object.entries(active.origOutPins)) {
            const nx = orig.x + dx;
            const ny = orig.y + dy;
            if (!nextOutPos[pinName] || nextOutPos[pinName].x !== nx || nextOutPos[pinName].y !== ny) {
              anyChanged = true;
            }
            nextOutPos[pinName] = { x: nx, y: ny };
          }

          if (!anyChanged) return;
          active.hasMoved = true;
          emitVisualUpdate({
            ...curGraph,
            nodes: nextNodes,
            inPositions: nextInPos,
            outPositions: nextOutPos,
          });
          return;
        }

        if (active?.kind === 'marquee') {
          const pt = clientToCanvas(e.clientX, e.clientY);
          setMarqueeBox({
            x1: active.startWorldX,
            y1: active.startWorldY,
            x2: pt.x,
            y2: pt.y,
          });

          const curGraph = graphRef.current;
          const curSpecs = customSpecsRef.current;
          const curDefaultOutX = defaultOutXRef.current;
          const hit = new Set<string>(active.additive ? active.baseSelection : []);

          for (const node of curGraph.nodes) {
            const dims = getNodeDimensions(resolveSchematicChipSpec(node.partName, curSpecs));
            if (
              boxesIntersect(
                node.x,
                node.y,
                dims.width,
                dims.height,
                active.startWorldX,
                active.startWorldY,
                pt.x,
                pt.y
              )
            ) {
              hit.add(`node:${node.id}`);
            }
          }
          curGraph.inputs.forEach((pin, idx) => {
            const pos = resolveInPinPos(curGraph, pin.name, idx);
            const dims = getTerminalDimensions(pin);
            if (
              boxesIntersect(
                pos.x,
                pos.y,
                dims.width,
                dims.height,
                active.startWorldX,
                active.startWorldY,
                pt.x,
                pt.y
              )
            ) {
              hit.add(`in:${pin.name}`);
            }
          });
          curGraph.outputs.forEach((pin, idx) => {
            const pos = resolveOutPinPos(curGraph, pin.name, idx, curDefaultOutX);
            const dims = getTerminalDimensions(pin);
            if (
              boxesIntersect(
                pos.x,
                pos.y,
                dims.width,
                dims.height,
                active.startWorldX,
                active.startWorldY,
                pt.x,
                pt.y
              )
            ) {
              hit.add(`out:${pin.name}`);
            }
          });

          setSelectedItemsSync(hit);
          return;
        }

        if (active?.kind === 'pan') {
          const nextPanX = active.origPanX + (e.clientX - active.startClientX);
          const nextPanY = active.origPanY + (e.clientY - active.startClientY);
          updateTransform(nextPanX, nextPanY, transformRef.current.zoom);
          return;
        }

        const pw = pendingWireRef.current;
        if (pw) {
          const moved =
            pw.movedBeyondThreshold ||
            Math.hypot(e.clientX - pw.startClientX, e.clientY - pw.startClientY) >=
              WIRE_DRAG_THRESHOLD_PX;
          const pt = clientToCanvas(e.clientX, e.clientY);
          const hovered = findNearestPort(pw.origin, pt.x, pt.y, transformRef.current.zoom, true);
          setPendingWireSync({
            ...pw,
            movedBeyondThreshold: moved,
            curX: hovered ? hovered.x : pt.x,
            curY: hovered ? hovered.y : pt.y,
            hoveredTarget: hovered,
          });
        }
      };

      const handlePointerUp = (e: PointerEvent) => {
        const finished = interactionRef.current;
        if (finished) {
          interactionRef.current = null;
          setIsPanning(false);
          setIsGroupDragging(false);
          setMarqueeBox(null);

          if (finished.kind === 'groupDrag') {
            if (finished.hasMoved) {
              pushUndoSnapshot(finished.preDragGraph);
              const curGraph = graphRef.current;
              const posMap: Record<string, SchematicPosition> = {};
              for (const n of curGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
              const pinPosMap = buildResolvedPinPositions(curGraph, defaultOutXRef.current);
              schedulePersistLayout(posMap, pinPosMap);
            } else if (finished.wasAlreadySelected && selectedItemsRef.current.size > 1) {
              // Single-clicking an already multi-selected item without dragging focuses ONLY that item
              setSelectedItemsSync(new Set([finished.anchorKey]));
            }
          }
        }

        const pw = pendingWireRef.current;
        if (pw && pw.phase === 'drag') {
          const moved =
            pw.movedBeyondThreshold ||
            Math.hypot(e.clientX - pw.startClientX, e.clientY - pw.startClientY) >=
              WIRE_DRAG_THRESHOLD_PX;
          const pt = clientToCanvas(e.clientX, e.clientY);
          const dropPort =
            findNearestPort(pw.origin, pt.x, pt.y, transformRef.current.zoom, false) ??
            pw.hoveredTarget;

          if (dropPort && dropPort.key !== pw.origin.key && dropPort.side !== pw.origin.side) {
            const src = dropPort.side === 'source' ? dropPort : pw.origin;
            const tgt = dropPort.side === 'target' ? dropPort : pw.origin;
            setPendingWireSync(null);
            finalizeWireConnectionRef.current(src, tgt, {
              clientX: e.clientX,
              clientY: e.clientY,
            });
          } else if (!moved) {
            setPendingWireSync({
              ...pw,
              phase: 'click',
              curX: pt.x,
              curY: pt.y,
              hoveredTarget: null,
            });
          } else {
            setPendingWireSync(null);
          }
        }
      };

      const handleCancelAll = () => {
        if (interactionRef.current) {
          interactionRef.current = null;
          setIsPanning(false);
          setIsGroupDragging(false);
          setMarqueeBox(null);
        }
        if (pendingWireRef.current?.phase === 'drag') {
          setPendingWireSync(null);
        }
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handleCancelAll);
      window.addEventListener('blur', handleCancelAll);
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handleCancelAll);
        window.removeEventListener('blur', handleCancelAll);
      };
    }, [
      clientToCanvas,
      findNearestPort,
      pushUndoSnapshot,
      schedulePersistLayout,
      setPendingWireSync,
      setSelectedItemsSync,
      snapCoord,
      updateTransform,
    ]);

    const beginItemPointerDown = (
      e: React.PointerEvent<SVGGElement>,
      itemKey: string,
      anchorPos: SchematicPosition
    ) => {
      e.stopPropagation();
      canvasWrapRef.current?.focus({ preventScroll: true });

      if (e.button === 2) {
        if (pendingWireRef.current) {
          e.preventDefault();
          setPendingWireSync(null);
        }
        return;
      }
      if (e.button !== 0) return;
      e.preventDefault();

      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal(null);

      // If click-wiring is active and pointer is snapped near a compatible port, complete connection
      if (pendingWireRef.current) {
        const pw = pendingWireRef.current;
        const pt = clientToCanvas(e.clientX, e.clientY);
        const snapped =
          pw.hoveredTarget ??
          findNearestPort(pw.origin, pt.x, pt.y, transformRef.current.zoom, false);
        if (snapped && snapped.key !== pw.origin.key && snapped.side !== pw.origin.side) {
          const src = snapped.side === 'source' ? snapped : pw.origin;
          const tgt = snapped.side === 'target' ? snapped : pw.origin;
          setPendingWireSync(null);
          finalizeWireConnection(src, tgt, { clientX: e.clientX, clientY: e.clientY });
          return;
        }
        setPendingWireSync(null);
      }

      setSelectedEdgeId(null);
      setShowExportMenu(false);

      // Ctrl/Cmd+Click (or Shift+Click) toggles membership in multi-selection without dragging
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        const next = new Set(selectedItemsRef.current);
        if (next.has(itemKey)) next.delete(itemKey);
        else next.add(itemKey);
        setSelectedItemsSync(next);
        return;
      }

      // If clicking an already-selected item inside a multi-selection, allow dragging the whole group together
      const wasAlreadySelected = selectedItemsRef.current.has(itemKey);
      let movingSet: Set<string>;
      if (wasAlreadySelected) {
        movingSet = new Set(selectedItemsRef.current);
      } else {
        movingSet = new Set([itemKey]);
        setSelectedItemsSync(movingSet);
      }

      const curGraph = graphRef.current;
      const curPinPos = buildResolvedPinPositions(curGraph, defaultOutXRef.current);
      const origNodes: Record<string, SchematicPosition> = {};
      const origInPins: Record<string, SchematicPosition> = {};
      const origOutPins: Record<string, SchematicPosition> = {};

      for (const k of movingSet) {
        if (k.startsWith('node:')) {
          const id = k.slice(5);
          const n = curGraph.nodes.find((x) => x.id === id);
          if (n) origNodes[id] = { x: n.x, y: n.y };
        } else if (k.startsWith('in:')) {
          const pin = k.slice(3);
          if (curPinPos.in[pin]) origInPins[pin] = { ...curPinPos.in[pin] };
        } else if (k.startsWith('out:')) {
          const pin = k.slice(4);
          if (curPinPos.out[pin]) origOutPins[pin] = { ...curPinPos.out[pin] };
        }
      }

      const pt = clientToCanvas(e.clientX, e.clientY);
      interactionRef.current = {
        kind: 'groupDrag',
        anchorKey: itemKey,
        wasAlreadySelected,
        hasMoved: false,
        preDragGraph: snapshotCurrentGraph(curGraph),
        startWorldX: pt.x,
        startWorldY: pt.y,
        anchorStartX: anchorPos.x,
        anchorStartY: anchorPos.y,
        origNodes,
        origInPins,
        origOutPins,
      };
      setIsGroupDragging(true);
    };

    const handlePortPointerDown = (
      e: React.PointerEvent<SVGElement>,
      port: PortDescriptor
    ) => {
      e.stopPropagation();
      canvasWrapRef.current?.focus({ preventScroll: true });
      if (e.button === 2) {
        if (pendingWireRef.current) {
          e.preventDefault();
          setPendingWireSync(null);
        }
        return;
      }
      if (e.button !== 0) return;
      e.preventDefault();

      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal(null);

      const active = pendingWireRef.current;
      if (active) {
        if (active.origin.key === port.key) {
          setPendingWireSync(null);
          return;
        }
        if (active.origin.side !== port.side) {
          const src = port.side === 'source' ? port : active.origin;
          const tgt = port.side === 'target' ? port : active.origin;
          setPendingWireSync(null);
          finalizeWireConnection(src, tgt, { clientX: e.clientX, clientY: e.clientY });
          return;
        }
      }

      setSelectedItemsSync(new Set());
      setSelectedEdgeId(null);
      setPendingWireSync({
        phase: 'drag',
        origin: port,
        startClientX: e.clientX,
        startClientY: e.clientY,
        movedBeyondThreshold: false,
        curX: port.x,
        curY: port.y,
        hoveredTarget: null,
      });
    };

    const handleTieOff = (nodeId: string, pin: string, value: 'true' | 'false') => {
      const curGraph = graphRef.current;
      const existingSame = curGraph.edges.find(
        (e) =>
          e.source.kind === 'const' &&
          e.source.value === value &&
          e.target.kind === 'partPin' &&
          e.target.nodeId === nodeId &&
          e.target.pin === pin &&
          !e.target.slice
      );
      const filtered = curGraph.edges.filter(
        (e) =>
          !(
            e.target.kind === 'partPin' &&
            e.target.nodeId === nodeId &&
            e.target.pin === pin &&
            !e.target.slice
          )
      );
      if (existingSame) {
        commitGraph({ ...curGraph, edges: filtered });
        return;
      }
      const nextEdge: SchematicEdge = {
        id: `e_const_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        source: { kind: 'const', value },
        target: { kind: 'partPin', nodeId, pin },
      };
      commitGraph({ ...curGraph, edges: [...filtered, nextEdge] });
    };

    const handleCommitSlicePrompt = () => {
      if (!slicePrompt) return;
      const s = Number(slicePrompt.startBit.trim());
      const e = Number(slicePrompt.endBit.trim());
      if (
        !Number.isInteger(s) ||
        !Number.isInteger(e) ||
        s < 0 ||
        e < s ||
        e >= slicePrompt.wideWidth
      ) {
        showToast(`Slice must satisfy 0 <= start <= end < ${slicePrompt.wideWidth}.`);
        return;
      }
      const span = e - s + 1;
      if (span !== slicePrompt.narrowWidth) {
        showToast(
          `Slice width is ${span} bit(s), but the target requires ${slicePrompt.narrowWidth} bit(s).`
        );
        return;
      }
      const slice: BusSlice = { start: s, end: e };
      const nextSource =
        slicePrompt.sliceOn === 'source' && slicePrompt.source.kind !== 'const'
          ? { ...slicePrompt.source, slice }
          : slicePrompt.source;
      const nextTarget =
        slicePrompt.sliceOn === 'target' && slicePrompt.target.kind !== 'const'
          ? { ...slicePrompt.target, slice }
          : slicePrompt.target;
      setSlicePrompt(null);
      addConnectionEdge(nextSource, nextTarget);
    };

    const handleCommitLiveBusInput = () => {
      if (!liveBusPrompt || !liveSim) return;
      const parsed = parseHdlIntLiteral(liveBusPrompt.draft);
      if (!parsed.ok) {
        showToast(parsed.error);
        return;
      }
      liveSim.setInput(liveBusPrompt.pinName, parsed.value);
      setLiveBusPrompt(null);
    };

    const handleRenameWire = (edgeId: string) => {
      const name = wireRenameDraft.trim();
      setEditingWireEdgeId(null);
      if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        showToast('Wire name must be a valid HDL identifier (letters, digits, underscore).');
        return;
      }
      const curGraph = graphRef.current;
      const edge = curGraph.edges.find((e) => e.id === edgeId);
      if (!edge || edge.source.kind !== 'partPin') return;
      const srcNodeId = edge.source.nodeId;
      const srcPin = edge.source.pin;
      const srcSliceStr = formatSlice(edge.source.slice);

      const nextEdges = curGraph.edges.map((e) => {
        if (
          e.source.kind === 'partPin' &&
          e.target.kind === 'partPin' &&
          e.source.nodeId === srcNodeId &&
          e.source.pin === srcPin &&
          formatSlice(e.source.slice) === srcSliceStr
        ) {
          return { ...e, wireName: name };
        }
        return e;
      });
      commitGraph({ ...curGraph, edges: nextEdges });
    };

    const handleZoomByStep = (delta: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      const { panX, panY, zoom: curZoom } = transformRef.current;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((curZoom + delta).toFixed(2))));
      if (Math.abs(nextZoom - curZoom) < 1e-5) return;
      if (rect && rect.width > 0 && rect.height > 0) {
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const wx = (cx - panX) / curZoom;
        const wy = (cy - panY) / curZoom;
        updateTransform(cx - wx * nextZoom, cy - wy * nextZoom, nextZoom);
      } else {
        updateTransform(panX, panY, nextZoom);
      }
    };

    const handleAutoLayout = () => {
      pushUndoSnapshot(snapshotCurrentGraph(graphRef.current));
      if (layoutSaveTimerRef.current !== null) {
        window.clearTimeout(layoutSaveTimerRef.current);
        layoutSaveTimerRef.current = null;
      }
      if (layoutStorageKeyRef.current) {
        clearStoredSchematicLayout(layoutStorageKeyRef.current);
      }
      const laid = autoLayoutSchematic(graphRef.current, customChipsRef.current);
      const posMap: Record<string, SchematicPosition> = {};
      for (const n of laid.nodes) posMap[n.id] = { x: n.x, y: n.y };
      const pinPosMap = extractGraphPinPositions(laid);
      graphRef.current = laid;
      onPositionsChangeRef.current?.(posMap, pinPosMap);
      if (onVisualMoveRef.current) {
        onVisualMoveRef.current(laid, posMap, pinPosMap);
      } else {
        onGraphEditRef.current(laid, schematicToHdl(laid, customChipsRef.current));
      }
      updateTransform(0, 0, 1);
    };

    const computeContentBounds = () => {
      const curGraph = graphRef.current;
      const curDefaultOutX = getDefaultOutColumnX(curGraph, customSpecs);

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      const includeBox = (x: number, y: number, w: number, h: number) => {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + w > maxX) maxX = x + w;
        if (y + h > maxY) maxY = y + h;
      };

      const inWingPad = showLiveOverlay ? 86 : 12;
      const outWingPad = showLiveOverlay ? 130 : 12;

      curGraph.inputs.forEach((pin, idx) => {
        const pos = resolveInPinPos(curGraph, pin.name, idx);
        const dims = getTerminalDimensions(pin);
        includeBox(pos.x - inWingPad, pos.y, dims.width + inWingPad + 12, dims.height);
      });
      curGraph.outputs.forEach((pin, idx) => {
        const pos = resolveOutPinPos(curGraph, pin.name, idx, curDefaultOutX);
        const dims = getTerminalDimensions(pin);
        includeBox(pos.x - 12, pos.y, dims.width + outWingPad + 12, dims.height);
      });
      for (const n of curGraph.nodes) {
        const dims = getNodeDimensions(resolveSchematicChipSpec(n.partName, customSpecs));
        includeBox(n.x - 12, n.y, dims.width + 24, dims.height);
      }
      for (const edge of curGraph.edges) {
        if (edge.source.kind === 'const') continue;
        const p1 = getPinPortPos(edge.source, curGraph, curDefaultOutX, customSpecs);
        const p2 = getPinPortPos(edge.target, curGraph, curDefaultOutX, customSpecs);
        if (!p1 || !p2) continue;
        const { midX, midY } = buildWirePath(p1.x, p1.y, p2.x, p2.y);
        includeBox(midX - 48, midY - 14, 96, 28);
      }

      if (!Number.isFinite(minX)) {
        return { minX: 0, minY: 0, maxX: 480, maxY: 260 };
      }
      return { minX, minY, maxX, maxY };
    };

    const buildStandaloneExportSvg = (): { svg: string; width: number; height: number } | null => {
      const sceneEl = sceneGroupRef.current;
      if (!sceneEl) return null;

      const { minX, minY, maxX, maxY } = computeContentBounds();
      const pad = 40;
      const headerBand = 28;
      const vbX = Math.floor(minX - pad);
      const vbY = Math.floor(minY - pad - headerBand);
      const vbW = Math.max(240, Math.ceil(maxX - minX + pad * 2));
      const vbH = Math.max(160, Math.ceil(maxY - minY + pad * 2 + headerBand));

      const cloned = sceneEl.cloneNode(true) as SVGGElement;
      cloned.removeAttribute('transform');
      cloned.querySelectorAll('[data-export-ignore="1"]').forEach((el) => el.remove());
      // Ensure exported wires are crisp and never stuck dimmed by transient hover focus
      cloned.querySelectorAll('[data-wire-group="1"]').forEach((el) => {
        el.removeAttribute('opacity');
        el.removeAttribute('style');
      });

      const serializer = new XMLSerializer();
      const sceneMarkup = serializer.serializeToString(cloned);
      const safeTitle = graphRef.current.chipName
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

      const svg = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">`,
        `<defs>`,
        `<pattern id="export-grid-16" width="16" height="16" patternUnits="userSpaceOnUse">`,
        `<circle cx="0.75" cy="0.75" r="0.9" fill="#1e293b"/>`,
        `</pattern>`,
        `<filter id="hacklab-wire-glow" x="-20%" y="-20%" width="140%" height="140%">`,
        `<feGaussianBlur stdDeviation="2.2" result="blur"/>`,
        `<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>`,
        `</filter>`,
        `</defs>`,
        `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#0f172a"/>`,
        `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="url(#export-grid-16)"/>`,
        `<text x="${vbX + 18}" y="${vbY + 24}" fill="#94a3b8" font-size="14" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">CHIP ${safeTitle}</text>`,
        sceneMarkup,
        `</svg>`,
      ].join('');

      return { svg, width: vbW, height: vbH };
    };

    const getExportBaseFilename = () => {
      const clean = (graphRef.current.chipName || 'chip').replace(/[^A-Za-z0-9_-]/g, '_');
      return `${clean}-schematic`;
    };

    const handleExportSvg = () => {
      setShowExportMenu(false);
      const built = buildStandaloneExportSvg();
      if (!built) {
        showToast('Could not export schematic SVG.');
        return;
      }
      const blob = new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${getExportBaseFilename()}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Exported ${getExportBaseFilename()}.svg`);
    };

    const handleExportPng = () => {
      setShowExportMenu(false);
      const built = buildStandaloneExportSvg();
      if (!built) {
        showToast('Could not export schematic PNG.');
        return;
      }
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(8192, built.width * scale);
      canvas.height = Math.min(8192, built.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        showToast('Canvas 2D context unavailable for PNG export.');
        return;
      }

      const img = new Image();
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(built.svg)}`;
      img.onload = () => {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const filename = `${getExportBaseFilename()}.png`;
        const triggerDataUrl = () => {
          const a = document.createElement('a');
          a.href = canvas.toDataURL('image/png');
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          showToast(`Exported ${filename}`);
        };
        if (canvas.toBlob) {
          canvas.toBlob((blob) => {
            if (!blob) {
              triggerDataUrl();
              return;
            }
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            showToast(`Exported ${filename}`);
          }, 'image/png');
        } else {
          triggerDataUrl();
        }
      };
      img.onerror = () => {
        showToast('Failed to rasterize SVG to PNG.');
      };
      img.src = dataUrl;
    };

    const handleFitView = () => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const { minX, minY, maxX, maxY } = computeContentBounds();

      const margin = 36;
      const contentW = Math.max(120, maxX - minX + margin * 2);
      const contentH = Math.max(100, maxY - minY + margin * 2);
      const rawZoom = Math.min(rect.width / contentW, rect.height / contentH);
      const nextZoom = Number(Math.min(1.25, Math.max(MIN_ZOOM, rawZoom)).toFixed(2));
      const nextPanX = (rect.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom;
      const nextPanY = (rect.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom;
      updateTransform(Math.round(nextPanX), Math.round(nextPanY), nextZoom);
    };

    const openAddPinModal = (kind: 'in' | 'out') => {
      setPendingWireSync(null);
      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal({ mode: 'add', kind });
      setPinNameDraft('');
      setPinWidthDraft('1');
    };

    const openEditPinModal = (kind: 'in' | 'out', pin: PinDef) => {
      setPendingWireSync(null);
      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal({ mode: 'edit', kind, originalName: pin.name });
      setPinNameDraft(pin.name);
      setPinWidthDraft(String(pin.width));
    };

    const handleCommitPinModal = () => {
      if (!pinModal) return;
      const curGraph = graphRef.current;
      const name = pinNameDraft.trim();
      const width = Number(pinWidthDraft);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === 'true' || name === 'false') {
        showToast('Enter a valid HDL pin identifier.');
        return;
      }
      if (!Number.isInteger(width) || width < 1 || width > 16) {
        showToast('Bus width must be between 1 and 16.');
        return;
      }

      const orig = pinModal.mode === 'edit' ? pinModal.originalName : undefined;
      const nameTaken =
        curGraph.inputs.some((p) => p.name === name && !(pinModal.kind === 'in' && p.name === orig)) ||
        curGraph.outputs.some((p) => p.name === name && !(pinModal.kind === 'out' && p.name === orig));
      if (nameTaken) {
        showToast(`Pin '${name}' already exists.`);
        return;
      }

      const curPins = buildResolvedPinPositions(curGraph, defaultOutXRef.current);

      if (pinModal.mode === 'add') {
        const pin: PinDef = { name, width };
        if (pinModal.kind === 'in') {
          const existingCoords = curGraph.inputs.map((p, i) => resolveInPinPos(curGraph, p.name, i));
          const nextPos: SchematicPosition =
            existingCoords.length > 0
              ? {
                  x: existingCoords[existingCoords.length - 1].x,
                  y: snapCoord(
                    Math.max(...existingCoords.map((c) => c.y)) + TERMINAL_HEIGHT + TERMINAL_ROW_GAP
                  ),
                }
              : { x: snapCoord(TERMINAL_IN_X), y: snapCoord(TERMINAL_TOP_Y) };
          setPinModal(null);
          commitGraph({
            ...curGraph,
            inputs: [...curGraph.inputs, pin],
            inPositions: { ...curPins.in, [name]: nextPos },
            outPositions: curPins.out,
          });
        } else {
          const existingCoords = curGraph.outputs.map((p, i) =>
            resolveOutPinPos(curGraph, p.name, i, defaultOutXRef.current)
          );
          const nextPos: SchematicPosition =
            existingCoords.length > 0
              ? {
                  x: existingCoords[existingCoords.length - 1].x,
                  y: snapCoord(
                    Math.max(...existingCoords.map((c) => c.y)) + TERMINAL_HEIGHT + TERMINAL_ROW_GAP
                  ),
                }
              : { x: snapCoord(defaultOutXRef.current), y: snapCoord(TERMINAL_TOP_Y) };
          setPinModal(null);
          commitGraph({
            ...curGraph,
            outputs: [...curGraph.outputs, pin],
            inPositions: curPins.in,
            outPositions: { ...curPins.out, [name]: nextPos },
          });
        }
        return;
      }

      if (!orig) return;
      const nextInputs =
        pinModal.kind === 'in'
          ? curGraph.inputs.map((p) => (p.name === orig ? { name, width } : p))
          : curGraph.inputs;
      const nextOutputs =
        pinModal.kind === 'out'
          ? curGraph.outputs.map((p) => (p.name === orig ? { name, width } : p))
          : curGraph.outputs;

      const nextInPos = { ...curPins.in };
      const nextOutPos = { ...curPins.out };
      if (pinModal.kind === 'in' && name !== orig) {
        if (nextInPos[orig]) {
          nextInPos[name] = nextInPos[orig];
          delete nextInPos[orig];
        }
      } else if (pinModal.kind === 'out' && name !== orig) {
        if (nextOutPos[orig]) {
          nextOutPos[name] = nextOutPos[orig];
          delete nextOutPos[orig];
        }
      }

      const nextEdges = curGraph.edges.map((e) => {
        let source = e.source;
        let target = e.target;
        if (pinModal.kind === 'in' && source.kind === 'chipIn' && source.pin === orig) {
          source = { ...source, pin: name };
        }
        if (pinModal.kind === 'out' && target.kind === 'chipOut' && target.pin === orig) {
          target = { ...target, pin: name };
        }
        return source === e.source && target === e.target ? e : { ...e, source, target };
      });

      setPinModal(null);
      commitGraph({
        ...curGraph,
        inputs: nextInputs,
        outputs: nextOutputs,
        edges: nextEdges,
        inPositions: nextInPos,
        outPositions: nextOutPos,
      });
    };

    const handleRemoveHeaderPin = (kind: 'in' | 'out', name: string) => {
      const curGraph = graphRef.current;
      const curPins = buildResolvedPinPositions(curGraph, defaultOutXRef.current);
      const nextInPos = { ...curPins.in };
      const nextOutPos = { ...curPins.out };
      if (kind === 'in') delete nextInPos[name];
      else delete nextOutPos[name];

      const nextGraph: SchematicGraph = {
        ...curGraph,
        inputs: kind === 'in' ? curGraph.inputs.filter((p) => p.name !== name) : curGraph.inputs,
        outputs: kind === 'out' ? curGraph.outputs.filter((p) => p.name !== name) : curGraph.outputs,
        edges: curGraph.edges.filter((e) => {
          if (kind === 'in' && e.source.kind === 'chipIn' && e.source.pin === name) return false;
          if (kind === 'out' && e.target.kind === 'chipOut' && e.target.pin === name) return false;
          return true;
        }),
        inPositions: nextInPos,
        outPositions: nextOutPos,
      };
      setPendingWireSync(null);
      setSlicePrompt(null);
      setLiveBusPrompt(null);
      setEditingWireEdgeId(null);
      setPinModal(null);
      setSelectedEdgeId(null);
      commitGraph(nextGraph);
    };

    const handleCanvasDrop = (e: React.DragEvent<SVGSVGElement>) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('text/x-hacklab-part')) return;
      e.preventDefault();
      e.stopPropagation();
      const partName = e.dataTransfer.getData('text/x-hacklab-part');
      if (!partName) return;
      const pt = clientToCanvas(e.clientX, e.clientY);
      placeNode(partName, { x: pt.x - 90, y: pt.y - 36 });
    };

    const hitRadiusWorld = Math.min(34, Math.max(PORT_HIT_RADIUS, PORT_HIT_RADIUS / zoom));
    const renderPortTarget = (
      port: PortDescriptor,
      localCx: number,
      localCy: number,
      dotColor: string
    ) => {
      const isOrigin = pendingWire?.origin.key === port.key;
      const isSnapTarget = pendingWire?.hoveredTarget?.key === port.key;
      const isHovered = isSnapTarget || hoveredPortKey === port.key;
      const isCandidate = Boolean(
        pendingWire &&
          pendingWire.origin.key !== port.key &&
          isPortCompatible(pendingWire.origin, port)
      );
      const isConnected = connectedPortKeys.has(port.key);
      const radius = isHovered ? PORT_HOVER_RADIUS : PORT_BASE_RADIUS;
      const activeColor = isSnapTarget ? '#34d399' : dotColor;

      return (
        <g>
          {/* Crisp outer glow ring on hover or while snap-targeted during wiring */}
          {isHovered && (
            <circle
              data-export-ignore="1"
              cx={localCx}
              cy={localCy}
              r={radius + 4.5}
              fill={isSnapTarget ? 'rgba(52, 211, 153, 0.26)' : 'rgba(56, 189, 248, 0.18)'}
              stroke={isSnapTarget ? '#34d399' : activeColor}
              strokeWidth={2}
              pointerEvents="none"
            />
          )}
          {isCandidate && !isHovered && (
            <circle
              data-export-ignore="1"
              cx={localCx}
              cy={localCy}
              r={PORT_BASE_RADIUS + 4}
              fill="rgba(52, 211, 153, 0.1)"
              stroke="rgba(52, 211, 153, 0.7)"
              strokeWidth={1.4}
              strokeDasharray="3 2"
              pointerEvents="none"
            />
          )}
          {isOrigin && (
            <circle
              data-export-ignore="1"
              cx={localCx}
              cy={localCy}
              r={PORT_BASE_RADIUS + 4}
              fill="rgba(56, 189, 248, 0.22)"
              stroke="#38bdf8"
              strokeWidth={1.8}
              pointerEvents="none"
            />
          )}
          {isConnected ? (
            <>
              {/* Connected port: solidly filled colored circle with dark contrast ring */}
              <circle
                cx={localCx}
                cy={localCy}
                r={radius}
                fill={activeColor}
                stroke="#020617"
                strokeWidth={2}
                pointerEvents="none"
              />
              <circle
                cx={localCx}
                cy={localCy}
                r={2.8}
                fill="#020617"
                fillOpacity={0.35}
                pointerEvents="none"
              />
            </>
          ) : (
            <>
              {/* Unconnected port: darker hollow center with crisp colored ring */}
              <circle
                cx={localCx}
                cy={localCy}
                r={radius + 1.4}
                fill="none"
                stroke="#020617"
                strokeWidth={1.6}
                pointerEvents="none"
              />
              <circle
                cx={localCx}
                cy={localCy}
                r={radius}
                fill="#091122"
                stroke={activeColor}
                strokeWidth={2.2}
                pointerEvents="none"
              />
            </>
          )}
          {/* Generous transparent zoom-compensated hit target */}
          <circle
            data-export-ignore="1"
            cx={localCx}
            cy={localCy}
            r={hitRadiusWorld}
            fill="transparent"
            className="cursor-crosshair"
            onPointerEnter={() => setHoveredPortKey(port.key)}
            onPointerLeave={() =>
              setHoveredPortKey((prev) => (prev === port.key ? null : prev))
            }
            onPointerDown={(e) => handlePortPointerDown(e, port)}
          />
        </g>
      );
    };

    const query = search.trim().toLowerCase();
    const customPartNames = useMemo(
      () => (allowedParts ? [] : Object.keys(customChips ?? {})),
      [allowedParts, customChips]
    );
    const constrainedAllowed = useMemo(() => {
      if (!allowedParts) return null;
      return allowedParts.filter((n) => n.toLowerCase().includes(query));
    }, [allowedParts, query]);

    const previewWirePath = useMemo(() => {
      if (!pendingWire) return null;
      if (pendingWire.origin.side === 'source') {
        return buildWirePath(
          pendingWire.origin.x,
          pendingWire.origin.y,
          pendingWire.curX,
          pendingWire.curY
        ).d;
      }
      return buildWirePath(
        pendingWire.curX,
        pendingWire.curY,
        pendingWire.origin.x,
        pendingWire.origin.y
      ).d;
    }, [pendingWire]);

    return (
      <div ref={rootWrapRef} className="flex h-full min-h-0 flex-col bg-slate-950 select-none">
        {/* Schematic Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/75 px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {editableHeader ? (
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">CHIP</span>
                <input
                  type="text"
                  value={graph.chipName}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^A-Za-z0-9_]/g, '');
                    commitGraph({ ...graphRef.current, chipName: val || 'Chip' });
                  }}
                  className="w-24 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono-code font-semibold text-emerald-300 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => openAddPinModal('in')}
                  title="Add Chip IN terminal"
                  className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-300 hover:bg-sky-500/20"
                >
                  <Plus className="h-3 w-3" /> IN
                </button>
                <button
                  type="button"
                  onClick={() => openAddPinModal('out')}
                  title="Add Chip OUT terminal"
                  className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-300 hover:bg-emerald-500/20"
                >
                  <Plus className="h-3 w-3" /> OUT
                </button>
              </div>
            ) : (
              <span className="font-mono-code font-semibold text-emerald-300">
                CHIP {graph.chipName}
              </span>
            )}

            <div className="mx-0.5 h-4 w-px bg-slate-800" />

            {/* Pan | Select Mode Pill */}
            <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[10px] font-medium">
              <button
                type="button"
                onClick={() => setCursorMode('pan')}
                title="Pan mode (Shift+Drag still draws marquee box)"
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition ${
                  cursorMode === 'pan'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Hand className="h-3 w-3" /> Pan
              </button>
              <button
                type="button"
                onClick={() => setCursorMode('select')}
                title="Marquee Select mode (drag box to select multiple items)"
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition ${
                  cursorMode === 'select'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <BoxSelect className="h-3 w-3" /> Select
              </button>
            </div>

            {/* Snap-to-Grid (16px) Toggle */}
            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              title="Toggle 16px Snap-to-Grid"
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-medium transition ${
                snapEnabled
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Magnet className="h-3 w-3" /> Snap
            </button>

            {/* Signal Path / Fan-Out Focus Toggle */}
            <button
              type="button"
              onClick={() => setSignalFocusEnabled((v) => !v)}
              title="Highlight full signal net on wire hover/selection and dim unrelated wires"
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-medium transition ${
                signalFocusEnabled
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Focus className="h-3 w-3" /> Focus
            </button>

            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo (Ctrl+Z)"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedGateCount === 0}
              onClick={() => handleCopySelection()}
              title="Copy selected gates (Ctrl+C)"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasClipboard}
              onClick={() => handlePasteClipboard()}
              title="Paste copied gates (Ctrl+V)"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleAutoLayout}
              title="Auto-Layout IN, gates, and OUT columns"
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
            >
              <LayoutGrid className="h-3 w-3 text-sky-400" /> Layout
            </button>
            <button
              type="button"
              onClick={() => handleZoomByStep(0.15)}
              title="Zoom In"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[34px] text-center font-mono-code text-[10px] text-slate-400">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleZoomByStep(-0.15)}
              title="Zoom Out"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitView}
              title="Fit View"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            {/* Export SVG / PNG Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                title="Export schematic as SVG or PNG"
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-medium transition ${
                  showExportMenu
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <Download className="h-3 w-3 text-emerald-400" /> Export
              </button>
              {showExportMenu && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute top-full left-0 z-40 mt-1 w-40 rounded-lg border border-slate-700 bg-slate-900 p-1 text-[11px] shadow-2xl"
                >
                  <button
                    type="button"
                    onClick={handleExportSvg}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-400" />
                    Export SVG (.svg)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPng}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
                    Export PNG (2×)
                  </button>
                </div>
              )}
            </div>
            {deletableCount > 0 && (
              <button
                type="button"
                onClick={handleDeleteSelection}
                title="Delete selected (Del)"
                className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-rose-200 hover:bg-rose-500/25"
              >
                <Trash2 className="h-3 w-3" /> Delete ({deletableCount})
              </button>
            )}
          </div>

          {/* Live Compilation & Gate Cost Badge */}
          <div className="flex items-center gap-2 font-mono-code">
            {compileStatus.ok ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {compileStatus.gateCost} gates · depth {compileStatus.criticalDepth}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                <AlertCircle className="h-3 w-3" />
                {compileStatus.errorCount} issue{compileStatus.errorCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
        </div>

        {/* Live Simulation & Step-Through-Tests Bar */}
        {liveSim && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/90 px-3 py-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {liveSim.compiled ? (
                <button
                  type="button"
                  onClick={() => setLiveSimEnabled((v) => !v)}
                  title="Toggle live signal probing on wires & terminals"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold transition ${
                    liveSimEnabled
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity className="h-3 w-3" />
                  Live Sim
                </button>
              ) : (
                <span
                  title={liveSim.diagnostics[0]?.message ?? 'Fix HDL errors to enable live simulation'}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-200"
                >
                  <AlertCircle className="h-3 w-3" />
                  Incomplete HDL
                </span>
              )}

              <span className="rounded bg-slate-900 px-2 py-0.5 font-mono-code text-emerald-300">
                t = {liveSim.snapshot?.timeLabel ?? '0'}
              </span>

              <button
                type="button"
                disabled={!liveSim.compiled}
                onClick={liveSim.eval}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Zap className="h-3 w-3 text-amber-400" /> Eval
              </button>
              <button
                type="button"
                disabled={!liveSim.compiled}
                onClick={liveSim.tick}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Clock className="h-3 w-3 text-sky-400" /> Tick
              </button>
              <button
                type="button"
                disabled={!liveSim.compiled}
                onClick={liveSim.tock}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Clock className="h-3 w-3 text-violet-400" /> Tock
              </button>
              <button
                type="button"
                disabled={!liveSim.compiled}
                onClick={liveSim.tickTock}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                <Play className="h-3 w-3" /> Cycle
              </button>
              <button
                type="button"
                disabled={!liveSim.compiled}
                onClick={liveSim.reset}
                title="Reset live simulator to t=0"
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700 disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
            </div>

            {/* Step-Through-Tests Controls */}
            {liveSim.testSteps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={
                    !liveSim.compiled ||
                    liveSim.currentStepIndex >= liveSim.testSteps.length - 1
                  }
                  onClick={() => {
                    setLiveSimEnabled(true);
                    liveSim.stepNextTest();
                  }}
                  className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  <StepForward className="h-3 w-3" />
                  Step {Math.max(0, liveSim.currentStepIndex + 1)}/{liveSim.testSteps.length}
                </button>
                {liveSim.isPlaying ? (
                  <button
                    type="button"
                    onClick={liveSim.pauseTestStepper}
                    className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-500"
                  >
                    <Pause className="h-3 w-3" /> Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!liveSim.compiled}
                    onClick={() => {
                      setLiveSimEnabled(true);
                      liveSim.playTestStepper();
                    }}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <Play className="h-3 w-3" /> Play
                  </button>
                )}
                <button
                  type="button"
                  disabled={!liveSim.compiled || liveSim.currentStepIndex < 0}
                  onClick={liveSim.resetTestStepper}
                  title="Reset test stepper"
                  className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
                {liveSim.enableJumpToFail && (
                  <button
                    type="button"
                    disabled={!liveSim.compiled}
                    onClick={() => {
                      setLiveSimEnabled(true);
                      const res = liveSim.jumpToFirstFail();
                      if (res && !res.foundFail) {
                        showToast(`All ${res.totalSteps} step${res.totalSteps === 1 ? '' : 's'} passed.`);
                      }
                    }}
                    title="Reset and jump straight to the first failing test step"
                    className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
                  >
                    <SkipForward className="h-3 w-3" /> Jump to Fail
                  </button>
                )}

                {liveSim.currentStepIndex >= 0 && liveSim.lastStepStatus !== 'idle' && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono-code text-[10px] font-semibold ${
                      liveSim.lastStepStatus === 'pass'
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                    }`}
                  >
                    {liveSim.lastStepLabel && (
                      <span className="max-w-[110px] truncate font-sans font-normal text-slate-200">
                        {liveSim.lastStepLabel}
                      </span>
                    )}
                    <span>{liveSim.lastStepStatus === 'pass' ? 'PASS' : 'FAIL'}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Body: Left Palette + Main Interactive Canvas */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* Gate Palette Sidebar */}
          <div className="flex w-40 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60">
            <div className="border-b border-slate-800 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1.5 left-2 h-3 w-3 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search parts..."
                  className="w-full rounded border border-slate-800 bg-slate-950 py-1 pr-2 pl-6 text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-2 text-[11px]">
              {constrainedAllowed ? (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    Allowed Parts
                  </div>
                  {constrainedAllowed.map((name) => {
                    const spec = STANDARD_CHIPS[name];
                    const used = partCounts[name] ?? 0;
                    const limit = maxPartInstances?.[name];
                    const atLimit = limit !== undefined && used >= limit;
                    return (
                      <button
                        key={name}
                        type="button"
                        disabled={atLimit}
                        draggable={!atLimit}
                        onDragStart={(e) => e.dataTransfer.setData('text/x-hacklab-part', name)}
                        onClick={() => placeNode(name)}
                        title={formatChipSignature(spec)}
                        className="flex w-full items-center justify-between rounded border border-slate-800 bg-slate-950/80 px-2 py-1 text-left font-mono-code text-sky-300 hover:border-emerald-500/60 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span className="truncate">{name}</span>
                        {limit !== undefined && (
                          <span className="ml-1 text-[10px] text-amber-300">
                            {used}/{limit}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  {PALETTE_GROUPS.map((grp) => {
                    const items = grp.chips.filter(
                      (c) =>
                        STANDARD_CHIP_NAMES.includes(c) &&
                        c.toLowerCase().includes(query)
                    );
                    if (items.length === 0) return null;
                    return (
                      <div key={grp.title} className="space-y-1">
                        <div className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                          {grp.title}
                        </div>
                        {items.map((name) => {
                          const spec = STANDARD_CHIPS[name];
                          return (
                            <button
                              key={name}
                              type="button"
                              draggable
                              onDragStart={(e) => e.dataTransfer.setData('text/x-hacklab-part', name)}
                              onClick={() => placeNode(name)}
                              title={formatChipSignature(spec)}
                              className="flex w-full items-center justify-between rounded border border-slate-800 bg-slate-950/80 px-2 py-1 text-left font-mono-code text-sky-300 hover:border-emerald-500/60 hover:bg-slate-800"
                            >
                              <span className="truncate">{name}</span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                  {customPartNames.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                        Custom
                      </div>
                      {customPartNames
                        .filter((c) => c.toLowerCase().includes(query))
                        .map((name) => (
                          <button
                            key={name}
                            type="button"
                            draggable
                            onDragStart={(e) => e.dataTransfer.setData('text/x-hacklab-part', name)}
                            onClick={() => placeNode(name)}
                            className="flex w-full items-center justify-between rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-left font-mono-code text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <span className="truncate">{name}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Interactive SVG Canvas */}
          <div
            ref={canvasWrapRef}
            tabIndex={0}
            className="relative min-w-0 flex-1 overflow-hidden outline-none select-none"
            style={{ touchAction: 'none' }}
          >
            <svg
              ref={svgRef}
              className={`h-full w-full select-none ${
                pendingWire || cursorMode === 'select'
                  ? 'cursor-crosshair'
                  : isPanning || isGroupDragging
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
              }`}
              style={{ touchAction: 'none' }}
              onContextMenu={(e) => {
                if (pendingWireRef.current) {
                  e.preventDefault();
                  setPendingWireSync(null);
                }
              }}
              onPointerDown={(e) => {
                canvasWrapRef.current?.focus({ preventScroll: true });

                if (e.button === 2) {
                  if (pendingWireRef.current) {
                    e.preventDefault();
                    setPendingWireSync(null);
                  }
                  return;
                }
                if (e.button !== 0 && e.button !== 1) return;

                if (e.button === 0 && pendingWireRef.current) {
                  e.preventDefault();
                  const pw = pendingWireRef.current;
                  const pt = clientToCanvas(e.clientX, e.clientY);
                  const snapped =
                    pw.hoveredTarget ??
                    findNearestPort(pw.origin, pt.x, pt.y, transformRef.current.zoom, false);
                  if (snapped && snapped.key !== pw.origin.key && snapped.side !== pw.origin.side) {
                    const src = snapped.side === 'source' ? snapped : pw.origin;
                    const tgt = snapped.side === 'target' ? snapped : pw.origin;
                    setPendingWireSync(null);
                    finalizeWireConnection(src, tgt, { clientX: e.clientX, clientY: e.clientY });
                  } else {
                    setPendingWireSync(null);
                  }
                  return;
                }

                const isBackground =
                  e.target === svgRef.current || (e.target as SVGElement).dataset.bg === '1';
                if (!isBackground && e.button !== 1) return;

                setSlicePrompt(null);
                setLiveBusPrompt(null);
                setEditingWireEdgeId(null);
                setPinModal(null);
                setShowExportMenu(false);

                e.preventDefault();

                // Marquee box selection on empty background when Shift held OR Select cursor mode active
                if (e.button === 0 && (cursorMode === 'select' || e.shiftKey)) {
                  const pt = clientToCanvas(e.clientX, e.clientY);
                  const base = e.shiftKey ? new Set(selectedItemsRef.current) : new Set<string>();
                  if (!e.shiftKey) {
                    setSelectedItemsSync(new Set());
                    setSelectedEdgeId(null);
                  }
                  interactionRef.current = {
                    kind: 'marquee',
                    startWorldX: pt.x,
                    startWorldY: pt.y,
                    additive: e.shiftKey,
                    baseSelection: base,
                  };
                  setMarqueeBox({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
                  return;
                }

                if (e.button === 0) {
                  setSelectedItemsSync(new Set());
                  setSelectedEdgeId(null);
                }
                interactionRef.current = {
                  kind: 'pan',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origPanX: transformRef.current.panX,
                  origPanY: transformRef.current.panY,
                };
                setIsPanning(true);
              }}
              onDragOver={(e) => {
                const types = Array.from(e.dataTransfer?.types ?? []);
                if (types.includes('text/x-hacklab-part')) {
                  e.preventDefault();
                }
              }}
              onDrop={handleCanvasDrop}
            >
              <defs>
                {/* Pan- & Zoom-Synchronized 16px Dot Grid */}
                <pattern
                  id="hacklab-grid-16"
                  width={GRID_STEP}
                  height={GRID_STEP}
                  patternUnits="userSpaceOnUse"
                  patternTransform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
                >
                  <circle
                    cx={0.75}
                    cy={0.75}
                    r={snapEnabled ? 1 : 0.7}
                    fill={snapEnabled ? '#26354d' : '#1a2436'}
                  />
                </pattern>
                <filter id="hacklab-wire-glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="2.2" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <rect width="100%" height="100%" fill="url(#hacklab-grid-16)" data-bg="1" />

              <g ref={sceneGroupRef} transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Wires (Bezier Edges with Live Probing, Fan-Out Focus & Propagation Flash) */}
                {graph.edges.map((edge) => {
                  if (edge.source.kind === 'const') return null;
                  const p1 = getPinPortPos(edge.source, graph, defaultOutX, customSpecs);
                  const p2 = getPinPortPos(edge.target, graph, defaultOutX, customSpecs);
                  if (!p1 || !p2) return null;

                  const { d, midX, midY } = buildWirePath(p1.x, p1.y, p2.x, p2.y);
                  const isSelected = selectedEdgeId === edge.id;
                  const src = edge.source;
                  const liveSig = showLiveOverlay ? edgeSignals[edge.id] : undefined;
                  const isRecentlyChanged = showLiveOverlay && recentlyChangedEdges.has(edge.id);

                  const edgeNetKey = getEdgeSignalNetKey(edge);
                  const isNetHighlighted =
                    activeFocusNetKey !== null && edgeNetKey === activeFocusNetKey;
                  const isNetDimmed = activeFocusNetKey !== null && !isNetHighlighted;

                  const isBus = (() => {
                    if (liveSig) return liveSig.width > 1;
                    if (src.kind === 'chipIn') {
                      const p = graph.inputs.find((x) => x.name === src.pin);
                      const w = src.slice
                        ? src.slice.end - src.slice.start + 1
                        : (p?.width ?? 1);
                      return w > 1;
                    }
                    if (src.kind === 'partPin') {
                      const n = graph.nodes.find((x) => x.id === src.nodeId);
                      const s = n ? resolveSchematicChipSpec(n.partName, customSpecs) : null;
                      const p = s?.outputs.find((x) => x.name === src.pin);
                      const w = src.slice
                        ? src.slice.end - src.slice.start + 1
                        : (p?.width ?? 1);
                      return w > 1;
                    }
                    return false;
                  })();

                  let stroke: string;
                  let strokeWidth: number;
                  let useGlow = false;

                  if (isSelected) {
                    stroke = '#f43f5e';
                    strokeWidth = isBus ? 5.4 : 4;
                    useGlow = true;
                  } else if (liveSig) {
                    if (liveSig.width === 1) {
                      stroke = liveSig.isHigh ? '#10b981' : '#475569';
                      strokeWidth = liveSig.isHigh ? 3.8 : 3;
                      useGlow = liveSig.isHigh;
                    } else {
                      stroke = liveSig.isHigh ? '#38bdf8' : '#475569';
                      strokeWidth = liveSig.isHigh ? 5.2 : 4.4;
                      useGlow = liveSig.isHigh;
                    }
                  } else {
                    stroke = isBus
                      ? '#f59e0b'
                      : edge.target.kind === 'chipOut'
                        ? '#34d399'
                        : '#38bdf8';
                    strokeWidth = isBus ? 4.4 : 3;
                  }

                  if (isNetHighlighted) {
                    strokeWidth = isBus
                      ? Math.max(strokeWidth + 0.9, 5.4)
                      : Math.max(strokeWidth + 0.9, 4);
                    useGlow = true;
                    if (liveSig && !liveSig.isHigh && !isSelected) {
                      stroke = '#94a3b8';
                    }
                  }

                  const wireName = edgeWireNames[edge.id];
                  const sliceLabel =
                    formatSlice(src.slice) ||
                    (edge.target.kind !== 'const' ? formatSlice(edge.target.slice) : '');
                  const liveValStr = liveSig
                    ? formatCompactSignal(liveSig.value, liveSig.width, numberFormat)
                    : null;

                  // Never render wire-name text on cables; show ONLY Live Sim multi-bit values
                  const pillText: string | null =
                    showLiveOverlay && liveSig && liveSig.width > 1 && liveValStr !== null
                      ? liveValStr
                      : null;

                  // Keep wire name / slice / live value available on demand via native SVG hover tooltip
                  const wireTooltip = [
                    wireName ? `${wireName}${sliceLabel}` : sliceLabel || null,
                    liveValStr !== null ? `= ${liveValStr}` : null,
                  ]
                    .filter(Boolean)
                    .join(' ');

                  const pillHalfW = pillText ? Math.max(20, pillText.length * 3.8 + 10) : 0;

                  return (
                    <g
                      key={edge.id}
                      data-wire-group="1"
                      opacity={isNetDimmed ? 0.25 : 1}
                      style={{ transition: 'opacity 140ms ease' }}
                      className="cursor-pointer"
                    >
                      {wireTooltip && <title data-export-ignore="1">{wireTooltip}</title>}
                      <path
                        data-export-ignore="1"
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
                        onPointerEnter={() => setHoveredEdgeId(edge.id)}
                        onPointerLeave={() =>
                          setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))
                        }
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          canvasWrapRef.current?.focus({ preventScroll: true });
                          if (e.button !== 0) return;
                          if (pendingWireRef.current) setPendingWireSync(null);
                          setSlicePrompt(null);
                          setLiveBusPrompt(null);
                          setEditingWireEdgeId(null);
                          setPinModal(null);
                          setShowExportMenu(false);
                          setSelectedEdgeId(edge.id);
                          setSelectedItemsSync(new Set());
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (wireName) {
                            setEditingWireEdgeId(edge.id);
                            setWireRenameDraft(wireName);
                          }
                        }}
                      />
                      {/* Brief signal propagation flash halo */}
                      {isRecentlyChanged && (
                        <path
                          data-export-ignore="1"
                          d={d}
                          fill="none"
                          stroke={liveSig?.isHigh ? '#34d399' : '#fbbf24'}
                          strokeOpacity={0.45}
                          strokeWidth={strokeWidth + 4.5}
                          strokeLinecap="round"
                          pointerEvents="none"
                        />
                      )}
                      <path
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        strokeLinecap="round"
                        filter={useGlow ? 'url(#hacklab-wire-glow)' : undefined}
                        pointerEvents="none"
                      />
                      {pillText && (
                        <g
                          transform={`translate(${midX}, ${midY})`}
                          onPointerEnter={() => setHoveredEdgeId(edge.id)}
                          onPointerLeave={() =>
                            setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))
                          }
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            canvasWrapRef.current?.focus({ preventScroll: true });
                            if (e.button !== 0) return;
                            if (pendingWireRef.current) setPendingWireSync(null);
                            setSlicePrompt(null);
                            setLiveBusPrompt(null);
                            setPinModal(null);
                            setShowExportMenu(false);
                            setSelectedEdgeId(edge.id);
                            setSelectedItemsSync(new Set());
                          }}
                        >
                          <rect
                            x={-pillHalfW}
                            y={-10.5}
                            width={pillHalfW * 2}
                            height={21}
                            rx={10.5}
                            fill="#0f172a"
                            stroke={
                              isSelected
                                ? '#f43f5e'
                                : isRecentlyChanged
                                  ? '#fbbf24'
                                  : liveSig?.isHigh
                                    ? '#38bdf8'
                                    : '#334155'
                            }
                            strokeWidth={isRecentlyChanged ? 1.5 : 1.2}
                          />
                          <text
                            textAnchor="middle"
                            y={4}
                            fill={
                              isSelected
                                ? '#fda4af'
                                : liveSig?.isHigh
                                  ? '#7dd3fc'
                                  : '#cbd5e1'
                            }
                            fontSize={11.5}
                            fontWeight={600}
                            fontFamily="ui-monospace, monospace"
                            pointerEvents="none"
                          >
                            {pillText}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Individually Draggable Chip IN Terminals + Interactive Live Value Toggle */}
                {graph.inputs.map((pin, idx) => {
                  const pos = resolveInPinPos(graph, pin.name, idx);
                  const dims = getTerminalDimensions(pin);
                  const port = portByKey.get(`chipIn:${pin.name}`);
                  const itemKey = `in:${pin.name}`;
                  const isItemSelected = selectedItems.has(itemKey);
                  const isOrigin = Boolean(port && pendingWire?.origin.key === port.key);
                  const isHovered = Boolean(port && pendingWire?.hoveredTarget?.key === port.key);
                  const strokeColor =
                    isOrigin || isHovered || isItemSelected
                      ? '#34d399'
                      : pin.width > 1
                        ? '#d97706'
                        : '#0284c7';

                  const liveInEntry = showLiveOverlay
                    ? liveSim?.snapshot?.inputs[pin.name]
                    : undefined;
                  const liveInVal = liveInEntry?.value ?? 0;
                  const liveInText = liveInEntry
                    ? formatCompactSignal(liveInVal, pin.width, numberFormat)
                    : null;
                  const livePillW =
                    liveInText !== null
                      ? pin.width === 1
                        ? 34
                        : Math.max(54, Math.ceil(liveInText.length * 8.4 + 20))
                      : 0;

                  return (
                    <g
                      key={`in-term-${pin.name}`}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      className={isGroupDragging && isItemSelected ? 'cursor-grabbing' : 'cursor-grab'}
                      onPointerDown={(e) => beginItemPointerDown(e, itemKey, pos)}
                      onDoubleClick={(e) => {
                        if (!editableHeader) return;
                        e.stopPropagation();
                        openEditPinModal('in', pin);
                      }}
                    >
                      {/* Interactive Live Value Pill docked cleanly on left outer wing */}
                      {liveInEntry && liveInText !== null && liveSim && (
                        <g
                          transform={`translate(${-livePillW - 7}, 5)`}
                          className="group cursor-pointer"
                          onPointerDown={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (pin.width === 1) {
                              liveSim.setInput(pin.name, liveInVal ? 0 : 1);
                            } else {
                              const { anchorX, anchorY } = computeClampedPopoverPos(
                                { clientX: e.clientX, clientY: e.clientY },
                                260,
                                120
                              );
                              setLiveBusPrompt({
                                pinName: pin.name,
                                width: pin.width,
                                draft: formatBusValue(liveInVal, pin.width, numberFormat),
                                anchorX,
                                anchorY,
                              });
                            }
                          }}
                        >
                          <rect
                            data-export-ignore="1"
                            x={-3}
                            y={-3}
                            width={livePillW + 6}
                            height={36}
                            rx={9}
                            fill="transparent"
                          />
                          <rect
                            width={livePillW}
                            height={30}
                            rx={7}
                            fill={
                              pin.width === 1
                                ? liveInVal
                                  ? '#065f46'
                                  : '#1e293b'
                                : liveInVal !== 0
                                  ? '#0c4a6e'
                                  : '#1e293b'
                            }
                            stroke={
                              pin.width === 1
                                ? liveInVal
                                  ? '#34d399'
                                  : '#64748b'
                                : liveInVal !== 0
                                  ? '#38bdf8'
                                  : '#64748b'
                            }
                            strokeWidth={1.8}
                            className="transition group-hover:brightness-125"
                          />
                          <text
                            x={livePillW / 2}
                            y={20}
                            textAnchor="middle"
                            fill={
                              pin.width === 1
                                ? liveInVal
                                  ? '#ecfdf5'
                                  : '#e2e8f0'
                                : liveInVal !== 0
                                  ? '#e0f2fe'
                                  : '#e2e8f0'
                            }
                            fontSize={13.5}
                            fontWeight={700}
                            fontFamily="ui-monospace, monospace"
                            pointerEvents="none"
                          >
                            {liveInText}
                          </text>
                        </g>
                      )}

                      <rect
                        width={dims.width}
                        height={dims.height}
                        rx={8}
                        fill="#0f172a"
                        stroke={strokeColor}
                        strokeWidth={isOrigin || isHovered || isItemSelected ? 2.2 : 1.5}
                      />
                      {/* Subtle drag-grip dots on left */}
                      <g fill="#475569" pointerEvents="none">
                        <circle cx={6} cy={14} r={1.2} />
                        <circle cx={6} cy={20} r={1.2} />
                        <circle cx={6} cy={26} r={1.2} />
                        <circle cx={10} cy={14} r={1.2} />
                        <circle cx={10} cy={20} r={1.2} />
                        <circle cx={10} cy={26} r={1.2} />
                      </g>
                      {/* IN Badge */}
                      <rect
                        x={15}
                        y={10}
                        width={26}
                        height={20}
                        rx={4}
                        fill="#0c4a6e"
                        pointerEvents="none"
                      />
                      <text
                        x={28}
                        y={23.5}
                        textAnchor="middle"
                        fill="#38bdf8"
                        fontSize={10.5}
                        fontWeight={700}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        IN
                      </text>
                      {/* Pin Label */}
                      <text
                        x={48}
                        y={25}
                        fill="#f1f5f9"
                        fontSize={15}
                        fontWeight={600}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        {pin.name}
                        {pin.width > 1 ? `[${pin.width}]` : ''}
                      </text>
                      {port &&
                        renderPortTarget(
                          port,
                          dims.width,
                          dims.height / 2,
                          liveInEntry
                            ? liveInVal !== 0
                              ? pin.width === 1
                                ? '#10b981'
                                : '#38bdf8'
                              : '#475569'
                            : pin.width > 1
                              ? '#f59e0b'
                              : '#38bdf8'
                        )}
                      {editableHeader && (
                        <g
                          data-export-ignore="1"
                          onPointerDown={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          <rect
                            x={dims.width - 50}
                            y={11}
                            width={17}
                            height={18}
                            rx={3}
                            fill="#1e293b"
                            className="cursor-pointer hover:fill-slate-700"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditPinModal('in', pin);
                            }}
                          />
                          <text
                            x={dims.width - 41.5}
                            y={23.5}
                            textAnchor="middle"
                            fill="#94a3b8"
                            fontSize={10.5}
                            pointerEvents="none"
                          >
                            ✎
                          </text>
                          <rect
                            x={dims.width - 31}
                            y={11}
                            width={16}
                            height={18}
                            rx={3}
                            fill="#1e293b"
                            className="cursor-pointer hover:fill-rose-900/70"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('in', pin.name);
                            }}
                          />
                          <text
                            x={dims.width - 23}
                            y={24}
                            textAnchor="middle"
                            fill="#94a3b8"
                            fontSize={12}
                            pointerEvents="none"
                          >
                            ×
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Individually Draggable Chip OUT Terminals + Live Value & Test Check Badge */}
                {graph.outputs.map((pin, idx) => {
                  const pos = resolveOutPinPos(graph, pin.name, idx, defaultOutX);
                  const dims = getTerminalDimensions(pin);
                  const port = portByKey.get(`chipOut:${pin.name}`);
                  const itemKey = `out:${pin.name}`;
                  const isItemSelected = selectedItems.has(itemKey);
                  const isOrigin = Boolean(port && pendingWire?.origin.key === port.key);
                  const isHovered = Boolean(port && pendingWire?.hoveredTarget?.key === port.key);

                  const liveOutEntry = showLiveOverlay
                    ? liveSim?.snapshot?.outputs[pin.name]
                    : undefined;
                  const liveOutVal = liveOutEntry?.value ?? 0;
                  const check = showLiveOverlay ? liveSim?.outputChecks[pin.name] : undefined;

                  const strokeColor =
                    check && !check.pass
                      ? '#f43f5e'
                      : isOrigin || isHovered || isItemSelected
                        ? '#34d399'
                        : pin.width > 1
                          ? '#d97706'
                          : '#059669';

                  const liveOutText = liveOutEntry
                    ? formatCompactSignal(liveOutVal, pin.width, numberFormat)
                    : null;
                  const expText =
                    check && !check.pass && check.expected !== '*'
                      ? `exp ${formatCompactSignal(check.expected, pin.width, numberFormat)}`
                      : null;
                  const outPillText = expText ? `${liveOutText} (${expText})` : liveOutText;
                  const outPillW =
                    outPillText !== null
                      ? pin.width === 1 && !expText
                        ? 34
                        : Math.max(54, Math.ceil(outPillText.length * 8.2 + 20))
                      : 0;

                  return (
                    <g
                      key={`out-term-${pin.name}`}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      className={isGroupDragging && isItemSelected ? 'cursor-grabbing' : 'cursor-grab'}
                      onPointerDown={(e) => beginItemPointerDown(e, itemKey, pos)}
                      onDoubleClick={(e) => {
                        if (!editableHeader) return;
                        e.stopPropagation();
                        openEditPinModal('out', pin);
                      }}
                    >
                      <rect
                        width={dims.width}
                        height={dims.height}
                        rx={8}
                        fill="#0f172a"
                        stroke={strokeColor}
                        strokeWidth={isOrigin || isHovered || isItemSelected || Boolean(check) ? 2.2 : 1.5}
                      />
                      <text
                        x={16}
                        y={25}
                        fill="#f1f5f9"
                        fontSize={15}
                        fontWeight={600}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        {pin.name}
                        {pin.width > 1 ? `[${pin.width}]` : ''}
                      </text>
                      <rect
                        x={dims.width - 48}
                        y={10}
                        width={31}
                        height={20}
                        rx={4}
                        fill="#064e3b"
                        pointerEvents="none"
                      />
                      <text
                        x={dims.width - 32.5}
                        y={23.5}
                        textAnchor="middle"
                        fill="#34d399"
                        fontSize={10.5}
                        fontWeight={700}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        OUT
                      </text>
                      <g fill="#475569" pointerEvents="none">
                        <circle cx={dims.width - 11} cy={14} r={1.2} />
                        <circle cx={dims.width - 11} cy={20} r={1.2} />
                        <circle cx={dims.width - 11} cy={26} r={1.2} />
                        <circle cx={dims.width - 7} cy={14} r={1.2} />
                        <circle cx={dims.width - 7} cy={20} r={1.2} />
                        <circle cx={dims.width - 7} cy={26} r={1.2} />
                      </g>
                      {port &&
                        renderPortTarget(
                          port,
                          0,
                          dims.height / 2,
                          liveOutEntry
                            ? liveOutVal !== 0
                              ? pin.width === 1
                                ? '#10b981'
                                : '#38bdf8'
                              : '#475569'
                            : pin.width > 1
                              ? '#f59e0b'
                              : '#34d399'
                        )}
                      {editableHeader && (
                        <g
                          data-export-ignore="1"
                          onPointerDown={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          <rect
                            x={dims.width - 86}
                            y={11}
                            width={17}
                            height={18}
                            rx={3}
                            fill="#1e293b"
                            className="cursor-pointer hover:fill-slate-700"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditPinModal('out', pin);
                            }}
                          />
                          <text
                            x={dims.width - 77.5}
                            y={23.5}
                            textAnchor="middle"
                            fill="#94a3b8"
                            fontSize={10.5}
                            pointerEvents="none"
                          >
                            ✎
                          </text>
                          <rect
                            x={dims.width - 67}
                            y={11}
                            width={16}
                            height={18}
                            rx={3}
                            fill="#1e293b"
                            className="cursor-pointer hover:fill-rose-900/70"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('out', pin.name);
                            }}
                          />
                          <text
                            x={dims.width - 59}
                            y={24}
                            textAnchor="middle"
                            fill="#94a3b8"
                            fontSize={12}
                            pointerEvents="none"
                          >
                            ×
                          </text>
                        </g>
                      )}

                      {/* Live Output Value Pill docked cleanly on right outer wing */}
                      {liveOutEntry && outPillText !== null && (
                        <g transform={`translate(${dims.width + 7}, 5)`} pointerEvents="none">
                          <rect
                            width={outPillW}
                            height={30}
                            rx={7}
                            fill={
                              check
                                ? check.pass
                                  ? '#065f46'
                                  : '#881337'
                                : liveOutVal !== 0
                                  ? pin.width === 1
                                    ? '#065f46'
                                    : '#0c4a6e'
                                  : '#1e293b'
                            }
                            stroke={
                              check
                                ? check.pass
                                  ? '#34d399'
                                  : '#fb7185'
                                : liveOutVal !== 0
                                  ? pin.width === 1
                                    ? '#10b981'
                                    : '#38bdf8'
                                  : '#64748b'
                            }
                            strokeWidth={check ? 2 : 1.8}
                          />
                          <text
                            x={outPillW / 2}
                            y={20}
                            textAnchor="middle"
                            fill={
                              check
                                ? check.pass
                                  ? '#ecfdf5'
                                  : '#ffe4e6'
                                : liveOutVal !== 0
                                  ? '#ecfdf5'
                                  : '#e2e8f0'
                            }
                            fontSize={13.5}
                            fontWeight={700}
                            fontFamily="ui-monospace, monospace"
                          >
                            {outPillText}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Gate Nodes */}
                {graph.nodes.map((node: SchematicNode) => {
                  const spec = resolveSchematicChipSpec(node.partName, customSpecs);
                  const dims = getNodeDimensions(spec);
                  const itemKey = `node:${node.id}`;
                  const isSelected = selectedItems.has(itemKey);

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      className={isGroupDragging && isSelected ? 'cursor-grabbing' : 'cursor-grab'}
                      onPointerDown={(e) =>
                        beginItemPointerDown(e, itemKey, { x: node.x, y: node.y })
                      }
                    >
                      <rect
                        width={dims.width}
                        height={dims.height}
                        rx={8}
                        fill="#0f172a"
                        stroke={isSelected ? '#34d399' : spec?.clocked ? '#a78bfa' : '#334155'}
                        strokeWidth={isSelected ? 2.4 : 1.5}
                      />
                      {/* Header Bar */}
                      <rect
                        width={dims.width}
                        height={34}
                        rx={7}
                        fill={spec?.clocked ? '#2e1065' : '#1e293b'}
                      />
                      <text
                        x={14}
                        y={22.5}
                        fill="#f8fafc"
                        fontSize={15}
                        fontWeight={700}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        {node.partName}
                      </text>
                      {spec?.clocked && (
                        <text
                          x={dims.width - 14}
                          y={21.5}
                          textAnchor="end"
                          fill="#c4b5fd"
                          fontSize={11}
                          fontWeight={700}
                          fontFamily="ui-monospace, monospace"
                          pointerEvents="none"
                        >
                          CLK
                        </text>
                      )}

                      {/* Input Pins */}
                      {(spec?.inputs ?? []).map((pin, idx) => {
                        const py = getPartPinY(idx);
                        const port = portByKey.get(`partIn:${node.id}:${pin.name}`);
                        const constEdge = graph.edges.find(
                          (e) =>
                            e.source.kind === 'const' &&
                            e.target.kind === 'partPin' &&
                            e.target.nodeId === node.id &&
                            e.target.pin === pin.name
                        );
                        const constVal =
                          constEdge && constEdge.source.kind === 'const'
                            ? constEdge.source.value
                            : null;
                        const labelText = `${pin.name}${pin.width > 1 ? `[${pin.width}]` : ''}`;
                        const outPinAtRow = spec?.outputs[idx];
                        const outLabelW = outPinAtRow
                          ? (outPinAtRow.name.length + (outPinAtRow.width > 1 ? 4 : 0)) * 8.6 + 24
                          : 18;
                        const tieOffX = Math.max(
                          56,
                          Math.min(
                            dims.width - outLabelW - 56,
                            Math.round(16 + labelText.length * 8.6 + 8)
                          )
                        );
                        return (
                          <g key={`in-${pin.name}`}>
                            <text
                              x={16}
                              y={py + 5}
                              fill={constVal ? '#fde68a' : '#f1f5f9'}
                              fontSize={14}
                              fontWeight={500}
                              fontFamily="ui-monospace, monospace"
                              pointerEvents="none"
                            >
                              {labelText}
                            </text>
                            {/* Generous 24×22 clickable 0 / 1 tie-off pills with expanded transparent hit targets */}
                            <g
                              transform={`translate(${tieOffX}, ${py - 11})`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                            >
                              <g
                                className="group cursor-pointer"
                                onPointerDown={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTieOff(node.id, pin.name, 'false');
                                }}
                              >
                                <rect
                                  data-export-ignore="1"
                                  x={-2}
                                  y={-2}
                                  width={28}
                                  height={26}
                                  rx={6}
                                  fill="transparent"
                                />
                                <rect
                                  x={0}
                                  y={0}
                                  width={24}
                                  height={22}
                                  rx={5}
                                  fill={constVal === 'false' ? '#b45309' : '#1e293b'}
                                  stroke={constVal === 'false' ? '#fbbf24' : '#475569'}
                                  strokeWidth={constVal === 'false' ? 1.8 : 1.2}
                                  className="transition group-hover:fill-slate-700 group-hover:stroke-amber-400"
                                />
                                <text
                                  x={12}
                                  y={15.5}
                                  textAnchor="middle"
                                  fill={constVal === 'false' ? '#ffffff' : '#cbd5e1'}
                                  fontSize={12.5}
                                  fontWeight={700}
                                  fontFamily="ui-monospace, monospace"
                                  pointerEvents="none"
                                >
                                  0
                                </text>
                              </g>
                              <g
                                transform="translate(28, 0)"
                                className="group cursor-pointer"
                                onPointerDown={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTieOff(node.id, pin.name, 'true');
                                }}
                              >
                                <rect
                                  data-export-ignore="1"
                                  x={-2}
                                  y={-2}
                                  width={28}
                                  height={26}
                                  rx={6}
                                  fill="transparent"
                                />
                                <rect
                                  x={0}
                                  y={0}
                                  width={24}
                                  height={22}
                                  rx={5}
                                  fill={constVal === 'true' ? '#047857' : '#1e293b'}
                                  stroke={constVal === 'true' ? '#34d399' : '#475569'}
                                  strokeWidth={constVal === 'true' ? 1.8 : 1.2}
                                  className="transition group-hover:fill-slate-700 group-hover:stroke-emerald-400"
                                />
                                <text
                                  x={12}
                                  y={15.5}
                                  textAnchor="middle"
                                  fill={constVal === 'true' ? '#ffffff' : '#cbd5e1'}
                                  fontSize={12.5}
                                  fontWeight={700}
                                  fontFamily="ui-monospace, monospace"
                                  pointerEvents="none"
                                >
                                  1
                                </text>
                              </g>
                            </g>
                            {port &&
                              renderPortTarget(
                                port,
                                0,
                                py,
                                constVal ? '#fbbf24' : pin.width > 1 ? '#f59e0b' : '#38bdf8'
                              )}
                          </g>
                        );
                      })}

                      {/* Output Pins */}
                      {(spec?.outputs ?? []).map((pin, idx) => {
                        const py = getPartPinY(idx);
                        const port = portByKey.get(`partOut:${node.id}:${pin.name}`);
                        const livePartOut = showLiveOverlay
                          ? liveSim?.snapshot?.partOutputs?.[node.id]?.[pin.name]
                          : undefined;
                        return (
                          <g key={`out-${pin.name}`}>
                            <text
                              x={dims.width - 16}
                              y={py + 5}
                              textAnchor="end"
                              fill="#d1fae5"
                              fontSize={14}
                              fontWeight={500}
                              fontFamily="ui-monospace, monospace"
                              pointerEvents="none"
                            >
                              {pin.name}
                              {pin.width > 1 ? `[${pin.width}]` : ''}
                            </text>
                            {port &&
                              renderPortTarget(
                                port,
                                dims.width,
                                py,
                                livePartOut
                                  ? livePartOut.value !== 0
                                    ? pin.width === 1
                                      ? '#10b981'
                                      : '#38bdf8'
                                    : '#475569'
                                  : pin.width > 1
                                    ? '#f59e0b'
                                    : '#34d399'
                              )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}

                {/* Translucent Marquee Box Selection Overlay */}
                {marqueeBox && (
                  <rect
                    data-export-ignore="1"
                    x={Math.min(marqueeBox.x1, marqueeBox.x2)}
                    y={Math.min(marqueeBox.y1, marqueeBox.y2)}
                    width={Math.abs(marqueeBox.x2 - marqueeBox.x1)}
                    height={Math.abs(marqueeBox.y2 - marqueeBox.y1)}
                    fill="rgba(16, 185, 129, 0.14)"
                    stroke="#34d399"
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${5 / zoom} ${3 / zoom}`}
                    pointerEvents="none"
                  />
                )}

                {/* Active Pending Wire Preview */}
                {pendingWire && previewWirePath && (
                  <g data-export-ignore="1" pointerEvents="none">
                    <path
                      d={previewWirePath}
                      fill="none"
                      stroke={pendingWire.hoveredTarget ? '#34d399' : '#38bdf8'}
                      strokeWidth={pendingWire.hoveredTarget ? 3.8 : 3}
                      strokeDasharray={pendingWire.hoveredTarget ? undefined : '7 5'}
                      strokeLinecap="round"
                    />
                    <circle
                      cx={pendingWire.curX}
                      cy={pendingWire.curY}
                      r={pendingWire.hoveredTarget ? 5.5 : 4}
                      fill={pendingWire.hoveredTarget ? '#34d399' : '#38bdf8'}
                    />
                  </g>
                )}
              </g>
            </svg>

            {/* Helpful Canvas Hint Bar */}
            <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-slate-900/85 px-2.5 py-1 text-[10px] text-slate-400">
              Drag/click ports to wire · Ctrl/Shift+Click to multi-select · Ctrl+C/V to copy-paste · Hover wire to trace net · Scroll to zoom
            </div>

            {/* Inline Toast */}
            {toast && (
              <div className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-amber-500/50 bg-slate-900/95 px-3.5 py-2 text-xs text-amber-200 shadow-xl">
                {toast}
              </div>
            )}

            {/* Inline Multi-Bit Live Bus Input Popover */}
            {liveBusPrompt && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                style={{ left: liveBusPrompt.anchorX, top: liveBusPrompt.anchorY }}
                className="absolute z-30 w-64 max-w-[calc(100%-24px)] space-y-2 rounded-xl border border-sky-500/50 bg-slate-900 p-3 text-xs shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-code font-semibold text-sky-300">
                    Set {liveBusPrompt.pinName}[{liveBusPrompt.width}]
                  </span>
                  <button
                    type="button"
                    onClick={() => setLiveBusPrompt(null)}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  autoFocus
                  value={liveBusPrompt.draft}
                  onChange={(e) =>
                    setLiveBusPrompt((p) => (p ? { ...p, draft: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitLiveBusInput();
                    if (e.key === 'Escape') setLiveBusPrompt(null);
                  }}
                  placeholder="dec, 0x..., or 0b..."
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLiveBusPrompt(null)}
                    className="rounded border border-slate-700 px-2 py-1 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitLiveBusInput}
                    className="rounded bg-sky-600 px-2.5 py-1 font-semibold text-white hover:bg-sky-500"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}

            {/* Inline Wire Rename Popover */}
            {editingWireEdgeId && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-12 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs shadow-2xl"
              >
                <span className="text-slate-400">Rename wire:</span>
                <input
                  type="text"
                  autoFocus
                  value={wireRenameDraft}
                  onChange={(e) => setWireRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameWire(editingWireEdgeId);
                    if (e.key === 'Escape') setEditingWireEdgeId(null);
                  }}
                  className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleRenameWire(editingWireEdgeId)}
                  className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingWireEdgeId(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Inline Bus Slice Picker Popover */}
            {slicePrompt && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                style={{ left: slicePrompt.anchorX, top: slicePrompt.anchorY }}
                className="absolute z-30 w-80 max-w-[calc(100%-24px)] space-y-2.5 rounded-xl border border-amber-500/40 bg-slate-900 p-3.5 text-xs shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-amber-300">Select Bus Slice</span>
                  <button
                    type="button"
                    onClick={() => setSlicePrompt(null)}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-300">
                  Connecting {slicePrompt.sourceWidth}-bit source to {slicePrompt.targetWidth}-bit
                  target. Choose a {slicePrompt.narrowWidth}-bit slice on the{' '}
                  {slicePrompt.wideWidth}-bit {slicePrompt.sliceOn} pin (0..
                  {slicePrompt.wideWidth - 1}):
                </p>
                <div className="flex items-center gap-2 font-mono-code">
                  <label className="text-slate-400">Start:</label>
                  <input
                    type="number"
                    autoFocus
                    min={0}
                    max={slicePrompt.wideWidth - 1}
                    value={slicePrompt.startBit}
                    onChange={(e) => {
                      const s = Number(e.target.value);
                      setSlicePrompt((prev) =>
                        prev
                          ? {
                              ...prev,
                              startBit: e.target.value,
                              endBit: Number.isInteger(s)
                                ? String(Math.min(prev.wideWidth - 1, s + prev.narrowWidth - 1))
                                : prev.endBit,
                            }
                          : null
                      );
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitSlicePrompt();
                      if (e.key === 'Escape') setSlicePrompt(null);
                    }}
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  />
                  <label className="text-slate-400">End:</label>
                  <input
                    type="number"
                    min={0}
                    max={slicePrompt.wideWidth - 1}
                    value={slicePrompt.endBit}
                    onChange={(e) =>
                      setSlicePrompt((prev) => (prev ? { ...prev, endBit: e.target.value } : null))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitSlicePrompt();
                      if (e.key === 'Escape') setSlicePrompt(null);
                    }}
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  />
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSlicePrompt(null)}
                    className="rounded border border-slate-700 px-2.5 py-1 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitSlicePrompt}
                    className="rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500"
                  >
                    Connect Slice
                  </button>
                </div>
              </div>
            )}

            {/* Inline Add / Edit IN or OUT Pin Popover (Vanilla Workbench Only) */}
            {pinModal && editableHeader && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-12 left-1/2 z-30 w-76 max-w-[calc(100%-24px)] -translate-x-1/2 space-y-2.5 rounded-xl border border-slate-700 bg-slate-900 p-3.5 text-xs shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-100">
                    {pinModal.mode === 'add' ? 'Add' : 'Edit'}{' '}
                    {pinModal.kind === 'in' ? 'IN' : 'OUT'} Terminal
                  </span>
                  <button
                    type="button"
                    onClick={() => setPinModal(null)}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    placeholder="Pin name"
                    value={pinNameDraft}
                    onChange={(e) => setPinNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitPinModal();
                      if (e.key === 'Escape') setPinModal(null);
                    }}
                    className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={pinWidthDraft}
                    onChange={(e) => setPinWidthDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitPinModal();
                      if (e.key === 'Escape') setPinModal(null);
                    }}
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                    title="Bus width (1..16)"
                  />
                </div>
                <div className="flex items-center justify-between gap-1.5">
                  {pinModal.mode === 'edit' && pinModal.originalName ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveHeaderPin(pinModal.kind, pinModal.originalName!)}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-rose-200 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPinModal(null)}
                      className="rounded border border-slate-700 px-2.5 py-1 text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleCommitPinModal}
                      className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500"
                    >
                      {pinModal.mode === 'add' ? (
                        <>
                          <Plus className="h-3 w-3" /> Add
                        </>
                      ) : (
                        'Save'
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
