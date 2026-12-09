import {
  AlertCircle,
  CheckCircle2,
  LayoutGrid,
  Maximize2,
  Plus,
  Redo2,
  Search,
  Trash2,
  Undo2,
  X,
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
import {
  autoLayoutSchematic,
  buildCustomChipSpecMap,
  formatSlice,
  getNodeDimensions,
  NODE_HEADER_H,
  NODE_PIN_OFFSET_Y,
  NODE_PIN_ROW_H,
  resolveEdgeWireNames,
  resolveSchematicChipSpec,
  SchematicChipSpec,
  SchematicEdge,
  SchematicEndpoint,
  SchematicGraph,
  SchematicNode,
  schematicToHdl,
} from '../../core/hdl/schematic';
import { formatChipSignature, STANDARD_CHIPS } from '../../core/hdl/standardChips';
import { BusSlice, PinDef, STANDARD_CHIP_NAMES, StandardChipName } from '../../core/hdl/types';

export interface HdlSchematicHandle {
  addNode(partName: string): void;
}

interface HdlSchematicEditorProps {
  graph: SchematicGraph;
  onGraphEdit: (nextGraph: SchematicGraph, nextHdl: string) => void;
  onVisualMove?: (nextGraph: SchematicGraph, positions: Record<string, { x: number; y: number }>) => void;
  onPositionsChange?: (positions: Record<string, { x: number; y: number }>) => void;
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

type ActiveInteraction =
  | { kind: 'node'; id: string; offsetX: number; offsetY: number }
  | { kind: 'pan'; startClientX: number; startClientY: number; origPanX: number; origPanY: number }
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

const RAIL_PIN_H = 34;
const RAIL_TOP_Y = 56;
const IN_RAIL_X = 20;
const IN_RAIL_W = 132;
const OUT_RAIL_W = 132;

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;
const WIRE_DRAG_THRESHOLD_PX = 5;
const PORT_SNAP_SCREEN_PX = 18;
const PORT_HIT_RADIUS = 13;

function getRailPinY(idx: number): number {
  return RAIL_TOP_Y + idx * RAIL_PIN_H + 14;
}

function getPartPinY(idx: number): number {
  return NODE_HEADER_H + idx * NODE_PIN_ROW_H + NODE_PIN_OFFSET_Y;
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
  // Visually disallow direct chipIn -> chipOut (HDL requires at least one part)
  if (src.endpoint.kind === 'chipIn' && tgt.endpoint.kind === 'chipOut') return false;
  return true;
}

function getPinPortPos(
  ep: SchematicEndpoint,
  graph: SchematicGraph,
  outRailX: number,
  customSpecs: Record<string, SchematicChipSpec>
): { x: number; y: number } | null {
  if (ep.kind === 'chipIn') {
    const idx = graph.inputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    return { x: IN_RAIL_X + IN_RAIL_W, y: getRailPinY(idx) };
  }
  if (ep.kind === 'chipOut') {
    const idx = graph.outputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    return { x: outRailX, y: getRailPinY(idx) };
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
  // Feedback loop curve (target is left of or aligned with source)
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
    },
    ref
  ) {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const canvasWrapRef = useRef<HTMLDivElement | null>(null);

    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [isPanning, setIsPanning] = useState(false);
    const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);

    const [search, setSearch] = useState('');
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
    const [pendingWire, setPendingWire] = useState<PendingWire | null>(null);
    const [slicePrompt, setSlicePrompt] = useState<SlicePromptState | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    const [editingWireEdgeId, setEditingWireEdgeId] = useState<string | null>(null);
    const [wireRenameDraft, setWireRenameDraft] = useState('');
    const [addPinKind, setAddPinKind] = useState<'in' | 'out' | null>(null);
    const [newPinName, setNewPinName] = useState('');
    const [newPinWidth, setNewPinWidth] = useState('1');

    // Local Undo / Redo stacks for schematic mutations
    const [undoStack, setUndoStack] = useState<SchematicGraph[]>([]);
    const [redoStack, setRedoStack] = useState<SchematicGraph[]>([]);
    const placeStaggerRef = useRef(0);

    // Ref-backed transform & latest mutable callbacks so window pointer/wheel listeners never suffer stale closures
    const transformRef = useRef({ panX: 0, panY: 0, zoom: 1 });
    const interactionRef = useRef<ActiveInteraction>(null);
    const pendingWireRef = useRef<PendingWire | null>(null);
    const graphRef = useRef(graph);
    const customChipsRef = useRef(customChips);
    const onVisualMoveRef = useRef(onVisualMove);
    const onGraphEditRef = useRef(onGraphEdit);
    const onPositionsChangeRef = useRef(onPositionsChange);

    graphRef.current = graph;
    customChipsRef.current = customChips;
    onVisualMoveRef.current = onVisualMove;
    onGraphEditRef.current = onGraphEdit;
    onPositionsChangeRef.current = onPositionsChange;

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
    const edgeWireNames = useMemo(() => resolveEdgeWireNames(graph, customChips), [graph, customChips]);

    const partCounts = useMemo(() => {
      const counts: Record<string, number> = {};
      for (const n of graph.nodes) counts[n.partName] = (counts[n.partName] ?? 0) + 1;
      return counts;
    }, [graph.nodes]);

    const outRailX = useMemo(() => {
      let maxRight = 540;
      for (const n of graph.nodes) {
        const spec = resolveSchematicChipSpec(n.partName, customSpecs);
        const dims = getNodeDimensions(spec);
        if (n.x + dims.width + 110 > maxRight) maxRight = n.x + dims.width + 110;
      }
      return maxRight;
    }, [graph.nodes, customSpecs]);

    // Unified port registry sharing exact coordinates with rendered SVG ports & wires
    const allPorts = useMemo<PortDescriptor[]>(() => {
      const ports: PortDescriptor[] = [];
      graph.inputs.forEach((pin, idx) => {
        ports.push({
          key: `chipIn:${pin.name}`,
          side: 'source',
          endpoint: { kind: 'chipIn', pin: pin.name },
          width: pin.width,
          x: IN_RAIL_X + IN_RAIL_W,
          y: getRailPinY(idx),
        });
      });
      graph.outputs.forEach((pin, idx) => {
        ports.push({
          key: `chipOut:${pin.name}`,
          side: 'target',
          endpoint: { kind: 'chipOut', pin: pin.name },
          width: pin.width,
          x: outRailX,
          y: getRailPinY(idx),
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
    }, [graph, outRailX, customSpecs]);

    const portByKey = useMemo(() => {
      const m = new Map<string, PortDescriptor>();
      for (const p of allPorts) m.set(p.key, p);
      return m;
    }, [allPorts]);

    const allPortsRef = useRef(allPorts);
    allPortsRef.current = allPorts;

    // Clean up stale selection / wiring if graph changes externally (e.g. workspace reset)
    useEffect(() => {
      if (selectedNodeId && !graph.nodes.some((n) => n.id === selectedNodeId)) {
        setSelectedNodeId(null);
      }
      if (selectedEdgeId && !graph.edges.some((e) => e.id === selectedEdgeId)) {
        setSelectedEdgeId(null);
      }
      if (editingWireEdgeId && !graph.edges.some((e) => e.id === editingWireEdgeId)) {
        setEditingWireEdgeId(null);
      }
      if (pendingWireRef.current && !portByKey.has(pendingWireRef.current.origin.key)) {
        setPendingWireSync(null);
      }
    }, [graph, selectedNodeId, selectedEdgeId, editingWireEdgeId, portByKey, setPendingWireSync]);

    const showToast = useCallback((msg: string) => {
      setToast(msg);
      window.setTimeout(() => {
        setToast((prev) => (prev === msg ? null : prev));
      }, 3200);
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

    const commitGraph = useCallback(
      (nextGraph: SchematicGraph, pushHistory = true) => {
        const curGraph = graphRef.current;
        if (pushHistory) {
          setUndoStack((prev) => [...prev.slice(-39), curGraph]);
          setRedoStack([]);
        }
        const posMap: Record<string, { x: number; y: number }> = {};
        for (const n of nextGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
        onPositionsChangeRef.current?.(posMap);
        graphRef.current = nextGraph;
        const hdl = schematicToHdl(nextGraph, customChipsRef.current);
        onGraphEditRef.current(nextGraph, hdl);
      },
      []
    );

    const placeNode = useCallback(
      (partName: string, coords?: { x: number; y: number }) => {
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
        const stagger = (placeStaggerRef.current++ % 6) * 28;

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
            x = Math.max(IN_RAIL_X + IN_RAIL_W + 40, centerWorldX - 75 + stagger);
            y = Math.max(40, centerWorldY - 30 + stagger);
          } else {
            x = 240 + stagger;
            y = 80 + stagger;
          }
        }

        const nextGraph: SchematicGraph = {
          ...curGraph,
          nodes: [...curGraph.nodes, { id, partName, x: Math.round(x), y: Math.round(y) }],
        };
        setSelectedNodeId(id);
        setSelectedEdgeId(null);
        setPendingWireSync(null);
        commitGraph(nextGraph);
      },
      [maxPartInstances, commitGraph, showToast, setPendingWireSync]
    );

    useImperativeHandle(ref, () => ({
      addNode(partName: string) {
        placeNode(partName);
      },
    }));

    const handleUndo = useCallback(() => {
      if (undoStack.length === 0) return;
      const prev = undoStack[undoStack.length - 1];
      setUndoStack((s) => s.slice(0, -1));
      setRedoStack((s) => [...s, graphRef.current]);
      setPendingWireSync(null);
      setSlicePrompt(null);
      setEditingWireEdgeId(null);
      commitGraph(prev, false);
    }, [undoStack, commitGraph, setPendingWireSync]);

    const handleRedo = useCallback(() => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((s) => s.slice(0, -1));
      setUndoStack((s) => [...s, graphRef.current]);
      setPendingWireSync(null);
      setSlicePrompt(null);
      setEditingWireEdgeId(null);
      commitGraph(next, false);
    }, [redoStack, commitGraph, setPendingWireSync]);

    const handleDeleteSelection = useCallback(() => {
      const curGraph = graphRef.current;
      if (selectedNodeId) {
        const nextGraph: SchematicGraph = {
          ...curGraph,
          nodes: curGraph.nodes.filter((n) => n.id !== selectedNodeId),
          edges: curGraph.edges.filter(
            (e) =>
              !(e.source.kind === 'partPin' && e.source.nodeId === selectedNodeId) &&
              !(e.target.kind === 'partPin' && e.target.nodeId === selectedNodeId)
          ),
        };
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setPendingWireSync(null);
        setSlicePrompt(null);
        setEditingWireEdgeId(null);
        commitGraph(nextGraph);
      } else if (selectedEdgeId) {
        const nextGraph: SchematicGraph = {
          ...curGraph,
          edges: curGraph.edges.filter((e) => e.id !== selectedEdgeId),
        };
        setSelectedEdgeId(null);
        if (editingWireEdgeId === selectedEdgeId) setEditingWireEdgeId(null);
        commitGraph(nextGraph);
      }
    }, [selectedNodeId, selectedEdgeId, editingWireEdgeId, commitGraph, setPendingWireSync]);

    // Safe keyboard shortcuts: never intercept typing inside inputs/textareas/selects
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          onRunShortcut?.();
          return;
        }

        if (e.key === 'Escape') {
          if (pendingWireRef.current || slicePrompt || editingWireEdgeId || addPinKind) {
            e.preventDefault();
            setPendingWireSync(null);
            setSlicePrompt(null);
            setEditingWireEdgeId(null);
            setAddPinKind(null);
          }
          return;
        }

        if (isTypingElement(e.target)) return;

        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (selectedNodeId || selectedEdgeId) {
            e.preventDefault();
            handleDeleteSelection();
          }
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      selectedNodeId,
      selectedEdgeId,
      slicePrompt,
      editingWireEdgeId,
      addPinKind,
      handleDeleteSelection,
      handleUndo,
      handleRedo,
      onRunShortcut,
      setPendingWireSync,
    ]);

    // Native non-passive wheel listener for smooth zoom-toward-cursor (mouse wheel & trackpad)
    useEffect(() => {
      const el = canvasWrapRef.current;
      if (!el) return;

      const handleWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0 || rect.height === 0) return;

        let deltaY = e.deltaY;
        if (e.deltaMode === 1) deltaY *= 32; // DOM_DELTA_LINE
        else if (e.deltaMode === 2) deltaY *= 300; // DOM_DELTA_PAGE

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

        // Avoid duplicate identical connections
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

        // Replace existing driver targeting the exact same pin + slice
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
      (clientPos?: { clientX: number; clientY: number }) => {
        const wrapRect = canvasWrapRef.current?.getBoundingClientRect();
        const popW = 328;
        const popH = 200;
        const pad = 12;
        if (!wrapRect) return { anchorX: 16, anchorY: 16 };
        const rawX = clientPos ? clientPos.clientX - wrapRect.left - popW / 2 : (wrapRect.width - popW) / 2;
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
        // HDL wiring guardrail: disallow direct chipIn -> chipOut wires
        if (src.endpoint.kind === 'chipIn' && tgt.endpoint.kind === 'chipOut') {
          showToast('HDL requires at least one part between IN and OUT pins.');
          return;
        }
        if (src.width === tgt.width) {
          addConnectionEdge(src.endpoint, tgt.endpoint);
          return;
        }
        // Width mismatch -> open clamped inline slice picker on the wider pin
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

    // Window-level pointer tracking for node dragging, panning, and unified drag/click wiring
    useEffect(() => {
      const handlePointerMove = (e: PointerEvent) => {
        const active = interactionRef.current;
        if (active?.kind === 'node') {
          const pt = clientToCanvas(e.clientX, e.clientY);
          const nx = Math.round(pt.x - active.offsetX);
          const ny = Math.round(pt.y - active.offsetY);
          const curGraph = graphRef.current;
          const existing = curGraph.nodes.find((n) => n.id === active.id);
          if (!existing || (existing.x === nx && existing.y === ny)) return;

          const nextNodes = curGraph.nodes.map((n) =>
            n.id === active.id ? { ...n, x: nx, y: ny } : n
          );
          const posMap: Record<string, { x: number; y: number }> = {};
          for (const n of nextNodes) posMap[n.id] = { x: n.x, y: n.y };
          const nextGraph: SchematicGraph = { ...curGraph, nodes: nextNodes };
          graphRef.current = nextGraph;
          onPositionsChangeRef.current?.(posMap);
          if (onVisualMoveRef.current) {
            onVisualMoveRef.current(nextGraph, posMap);
          } else {
            onGraphEditRef.current(nextGraph, schematicToHdl(nextGraph, customChipsRef.current));
          }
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
        if (interactionRef.current) {
          interactionRef.current = null;
          setIsPanning(false);
          setDraggingNodeId(null);
        }

        const pw = pendingWireRef.current;
        if (pw && pw.phase === 'drag') {
          const moved =
            pw.movedBeyondThreshold ||
            Math.hypot(e.clientX - pw.startClientX, e.clientY - pw.startClientY) >=
              WIRE_DRAG_THRESHOLD_PX;
          const pt = clientToCanvas(e.clientX, e.clientY);
          // Check opposite-side port at drop position (including chipIn<->chipOut so guardrail toast displays)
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
            // Short click (< 5px movement) -> transition seamlessly into click-to-wire mode
            setPendingWireSync({
              ...pw,
              phase: 'click',
              curX: pt.x,
              curY: pt.y,
              hoveredTarget: null,
            });
          } else {
            // Released drag on empty canvas or incompatible same-side port -> cancel cleanly
            setPendingWireSync(null);
          }
        }
      };

      const handleCancelAll = () => {
        if (interactionRef.current) {
          interactionRef.current = null;
          setIsPanning(false);
          setDraggingNodeId(null);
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
    }, [clientToCanvas, findNearestPort, setPendingWireSync, updateTransform]);

    const handlePortPointerDown = (
      e: React.PointerEvent<SVGElement>,
      port: PortDescriptor
    ) => {
      e.stopPropagation();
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
      setEditingWireEdgeId(null);
      setAddPinKind(null);

      const active = pendingWireRef.current;
      if (active) {
        if (active.origin.key === port.key) {
          // Clicking same origin port cancels active wiring
          setPendingWireSync(null);
          return;
        }
        if (active.origin.side !== port.side) {
          // Complete click-to-wire connection in either direction
          const src = port.side === 'source' ? port : active.origin;
          const tgt = port.side === 'target' ? port : active.origin;
          setPendingWireSync(null);
          finalizeWireConnection(src, tgt, { clientX: e.clientX, clientY: e.clientY });
          return;
        }
        // Clicked a different port on the same side -> re-anchor wiring on this port
      }

      setSelectedNodeId(null);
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
        // Clicking active 0/1 pill again cleanly unties the pin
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

      // Update all fan-out edges sharing the exact same source output slice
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
      const laid = autoLayoutSchematic(graphRef.current, customChipsRef.current);
      const posMap: Record<string, { x: number; y: number }> = {};
      for (const n of laid.nodes) posMap[n.id] = { x: n.x, y: n.y };
      graphRef.current = laid;
      onPositionsChangeRef.current?.(posMap);
      if (onVisualMoveRef.current) {
        onVisualMoveRef.current(laid, posMap);
      } else {
        onGraphEditRef.current(laid, schematicToHdl(laid, customChipsRef.current));
      }
      updateTransform(0, 0, 1);
    };

    const handleFitView = () => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const curGraph = graphRef.current;
      const totalW = outRailX + OUT_RAIL_W + 40;
      let maxH = Math.max(curGraph.inputs.length, curGraph.outputs.length, 2) * RAIL_PIN_H + 100;
      for (const n of curGraph.nodes) {
        const dims = getNodeDimensions(resolveSchematicChipSpec(n.partName, customSpecs));
        if (n.y + dims.height + 50 > maxH) maxH = n.y + dims.height + 50;
      }
      const nextZoom = Math.min(
        1.25,
        Math.max(MIN_ZOOM, Math.min(rect.width / totalW, rect.height / maxH))
      );
      const roundedZoom = Number(nextZoom.toFixed(2));
      const padX = Math.max(10, (rect.width - totalW * roundedZoom) / 2);
      const padY = Math.max(10, (rect.height - maxH * roundedZoom) / 2);
      updateTransform(padX, padY, roundedZoom);
    };

    const handleAddHeaderPin = () => {
      const curGraph = graphRef.current;
      const name = newPinName.trim();
      const width = Number(newPinWidth);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === 'true' || name === 'false') {
        showToast('Enter a valid pin identifier.');
        return;
      }
      if (!Number.isInteger(width) || width < 1 || width > 16) {
        showToast('Bus width must be between 1 and 16.');
        return;
      }
      if (
        curGraph.inputs.some((p) => p.name === name) ||
        curGraph.outputs.some((p) => p.name === name)
      ) {
        showToast(`Pin '${name}' already exists.`);
        return;
      }
      const pin: PinDef = { name, width };
      const nextGraph: SchematicGraph =
        addPinKind === 'in'
          ? { ...curGraph, inputs: [...curGraph.inputs, pin] }
          : { ...curGraph, outputs: [...curGraph.outputs, pin] };
      setAddPinKind(null);
      setNewPinName('');
      setNewPinWidth('1');
      commitGraph(nextGraph);
    };

    const handleRemoveHeaderPin = (kind: 'in' | 'out', name: string) => {
      const curGraph = graphRef.current;
      const nextGraph: SchematicGraph = {
        ...curGraph,
        inputs: kind === 'in' ? curGraph.inputs.filter((p) => p.name !== name) : curGraph.inputs,
        outputs: kind === 'out' ? curGraph.outputs.filter((p) => p.name !== name) : curGraph.outputs,
        edges: curGraph.edges.filter((e) => {
          if (kind === 'in' && e.source.kind === 'chipIn' && e.source.pin === name) return false;
          if (kind === 'out' && e.target.kind === 'chipOut' && e.target.pin === name) return false;
          return true;
        }),
      };
      setPendingWireSync(null);
      setSlicePrompt(null);
      setEditingWireEdgeId(null);
      setSelectedEdgeId(null);
      commitGraph(nextGraph);
    };

    const handleCanvasDrop = (e: React.DragEvent<SVGSVGElement>) => {
      e.preventDefault();
      const partName = e.dataTransfer.getData('text/x-hacklab-part');
      if (!partName) return;
      const pt = clientToCanvas(e.clientX, e.clientY);
      placeNode(partName, { x: pt.x - 75, y: pt.y - 30 });
    };

    // Helper to render consistent, easy-to-grab port dot + highlight rings + generous transparent hit target
    const hitRadiusWorld = Math.min(28, Math.max(PORT_HIT_RADIUS, PORT_HIT_RADIUS / zoom));
    const renderPortTarget = (
      port: PortDescriptor,
      localCx: number,
      localCy: number,
      dotFill: string,
      baseRadius = 5.5
    ) => {
      const isOrigin = pendingWire?.origin.key === port.key;
      const isHovered = pendingWire?.hoveredTarget?.key === port.key;
      const isCandidate = Boolean(
        pendingWire &&
          pendingWire.origin.key !== port.key &&
          isPortCompatible(pendingWire.origin, port)
      );

      return (
        <g>
          {isHovered && (
            <circle
              cx={localCx}
              cy={localCy}
              r={11.5}
              fill="rgba(52, 211, 153, 0.28)"
              stroke="#34d399"
              strokeWidth={2}
              pointerEvents="none"
            />
          )}
          {isCandidate && !isHovered && (
            <circle
              cx={localCx}
              cy={localCy}
              r={9.5}
              fill="rgba(52, 211, 153, 0.1)"
              stroke="rgba(52, 211, 153, 0.65)"
              strokeWidth={1.25}
              strokeDasharray="2.5 2"
              pointerEvents="none"
            />
          )}
          {isOrigin && (
            <circle
              cx={localCx}
              cy={localCy}
              r={9.5}
              fill="rgba(56, 189, 248, 0.22)"
              stroke="#38bdf8"
              strokeWidth={1.75}
              pointerEvents="none"
            />
          )}
          <circle
            cx={localCx}
            cy={localCy}
            r={isHovered ? baseRadius + 1.5 : baseRadius}
            fill={isHovered ? '#34d399' : dotFill}
            stroke="#020617"
            strokeWidth={2}
            pointerEvents="none"
          />
          <circle
            cx={localCx}
            cy={localCy}
            r={hitRadiusWorld}
            fill="transparent"
            className="cursor-crosshair"
            onPointerDown={(e) => handlePortPointerDown(e, port)}
          />
        </g>
      );
    };

    // Palette items filtered by allowedParts + search query
    const query = search.trim().toLowerCase();
    const customPartNames = useMemo(
      () => (allowedParts ? [] : Object.keys(customChips ?? {})),
      [allowedParts, customChips]
    );
    const constrainedAllowed = useMemo(() => {
      if (!allowedParts) return null;
      return allowedParts.filter((n) => n.toLowerCase().includes(query));
    }, [allowedParts, query]);

    // Preview Bezier path oriented cleanly from source -> target regardless of starting end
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
      <div className="flex h-full min-h-0 flex-col bg-slate-950 select-none">
        {/* Schematic Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/75 px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {editableHeader ? (
              <div className="flex items-center gap-1">
                <span className="text-slate-500">CHIP</span>
                <input
                  type="text"
                  value={graph.chipName}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^A-Za-z0-9_]/g, '');
                    commitGraph({ ...graphRef.current, chipName: val || 'Chip' });
                  }}
                  className="w-28 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono-code font-semibold text-emerald-300 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            ) : (
              <span className="font-mono-code font-semibold text-emerald-300">
                CHIP {graph.chipName}
              </span>
            )}

            <div className="mx-1 h-4 w-px bg-slate-800" />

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
              title="Redo (Ctrl+Y)"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleAutoLayout}
              title="Auto-Layout gates left-to-right"
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
            >
              <LayoutGrid className="h-3 w-3 text-sky-400" /> Auto-Layout
            </button>
            <button
              type="button"
              onClick={() => handleZoomByStep(0.15)}
              title="Zoom In"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[36px] text-center font-mono-code text-[10px] text-slate-400">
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
            {(selectedNodeId || selectedEdgeId) && (
              <button
                type="button"
                onClick={handleDeleteSelection}
                title="Delete selected (Del)"
                className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-rose-200 hover:bg-rose-500/25"
              >
                <Trash2 className="h-3 w-3" /> Delete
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
            className="relative min-w-0 flex-1 overflow-hidden select-none"
            style={{ touchAction: 'none' }}
          >
            <svg
              ref={svgRef}
              className={`h-full w-full select-none ${
                pendingWire
                  ? 'cursor-crosshair'
                  : isPanning
                    ? 'cursor-grabbing'
                    : draggingNodeId
                      ? 'cursor-move'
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
                setEditingWireEdgeId(null);
                setAddPinKind(null);

                e.preventDefault();
                if (e.button === 0) {
                  setSelectedNodeId(null);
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
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleCanvasDrop}
            >
              <defs>
                <pattern id="hacklab-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="1" fill="#1e293b" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#hacklab-grid)" data-bg="1" />

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Left IN Rail */}
                <g>
                  <rect
                    x={IN_RAIL_X}
                    y={24}
                    width={IN_RAIL_W}
                    height={Math.max(76, graph.inputs.length * RAIL_PIN_H + 54)}
                    rx={8}
                    fill="#0f172a"
                    stroke="#1e293b"
                    strokeWidth={1.5}
                  />
                  <text
                    x={IN_RAIL_X + 10}
                    y={44}
                    fill="#38bdf8"
                    fontSize={11}
                    fontWeight={700}
                    fontFamily="ui-monospace, monospace"
                    pointerEvents="none"
                  >
                    IN ({graph.inputs.length})
                  </text>
                  {editableHeader && (
                    <g
                      className="cursor-pointer"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingWireSync(null);
                        setSlicePrompt(null);
                        setEditingWireEdgeId(null);
                        setAddPinKind('in');
                        setNewPinName('');
                        setNewPinWidth('1');
                      }}
                    >
                      <rect
                        x={IN_RAIL_X + IN_RAIL_W - 26}
                        y={31}
                        width={18}
                        height={18}
                        rx={4}
                        fill="#1e293b"
                      />
                      <text
                        x={IN_RAIL_X + IN_RAIL_W - 20}
                        y={44}
                        fill="#34d399"
                        fontSize={13}
                        pointerEvents="none"
                      >
                        +
                      </text>
                    </g>
                  )}

                  {graph.inputs.map((pin, idx) => {
                    const cy = getRailPinY(idx);
                    const port = portByKey.get(`chipIn:${pin.name}`);
                    const isStart = Boolean(port && pendingWire?.origin.key === port.key);
                    const isHovered = Boolean(port && pendingWire?.hoveredTarget?.key === port.key);
                    return (
                      <g key={pin.name}>
                        <rect
                          x={IN_RAIL_X + 8}
                          y={cy - 11}
                          width={IN_RAIL_W - 18}
                          height={22}
                          rx={5}
                          fill="#020617"
                          stroke={isStart || isHovered ? '#34d399' : '#334155'}
                          strokeWidth={isStart || isHovered ? 1.5 : 1}
                        />
                        <text
                          x={IN_RAIL_X + 15}
                          y={cy + 4}
                          fill="#e2e8f0"
                          fontSize={11}
                          fontFamily="ui-monospace, monospace"
                          pointerEvents="none"
                        >
                          {pin.name}
                          {pin.width > 1 ? `[${pin.width}]` : ''}
                        </text>
                        {editableHeader && (
                          <text
                            x={IN_RAIL_X + IN_RAIL_W - 24}
                            y={cy + 4}
                            fill="#64748b"
                            fontSize={12}
                            className="cursor-pointer hover:fill-rose-400"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('in', pin.name);
                            }}
                          >
                            ×
                          </text>
                        )}
                        {port &&
                          renderPortTarget(
                            port,
                            IN_RAIL_X + IN_RAIL_W,
                            cy,
                            pin.width > 1 ? '#f59e0b' : '#38bdf8',
                            6
                          )}
                      </g>
                    );
                  })}
                </g>

                {/* Right OUT Rail */}
                <g>
                  <rect
                    x={outRailX}
                    y={24}
                    width={OUT_RAIL_W}
                    height={Math.max(76, graph.outputs.length * RAIL_PIN_H + 54)}
                    rx={8}
                    fill="#0f172a"
                    stroke="#1e293b"
                    strokeWidth={1.5}
                  />
                  <text
                    x={outRailX + 12}
                    y={44}
                    fill="#34d399"
                    fontSize={11}
                    fontWeight={700}
                    fontFamily="ui-monospace, monospace"
                    pointerEvents="none"
                  >
                    OUT ({graph.outputs.length})
                  </text>
                  {editableHeader && (
                    <g
                      className="cursor-pointer"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingWireSync(null);
                        setSlicePrompt(null);
                        setEditingWireEdgeId(null);
                        setAddPinKind('out');
                        setNewPinName('');
                        setNewPinWidth('1');
                      }}
                    >
                      <rect
                        x={outRailX + OUT_RAIL_W - 26}
                        y={31}
                        width={18}
                        height={18}
                        rx={4}
                        fill="#1e293b"
                      />
                      <text
                        x={outRailX + OUT_RAIL_W - 20}
                        y={44}
                        fill="#34d399"
                        fontSize={13}
                        pointerEvents="none"
                      >
                        +
                      </text>
                    </g>
                  )}

                  {graph.outputs.map((pin, idx) => {
                    const cy = getRailPinY(idx);
                    const port = portByKey.get(`chipOut:${pin.name}`);
                    const isStart = Boolean(port && pendingWire?.origin.key === port.key);
                    const isHovered = Boolean(port && pendingWire?.hoveredTarget?.key === port.key);
                    return (
                      <g key={pin.name}>
                        <rect
                          x={outRailX + 10}
                          y={cy - 11}
                          width={OUT_RAIL_W - 18}
                          height={22}
                          rx={5}
                          fill="#020617"
                          stroke={isStart || isHovered ? '#34d399' : '#334155'}
                          strokeWidth={isStart || isHovered ? 1.5 : 1}
                        />
                        <text
                          x={outRailX + 18}
                          y={cy + 4}
                          fill="#e2e8f0"
                          fontSize={11}
                          fontFamily="ui-monospace, monospace"
                          pointerEvents="none"
                        >
                          {pin.name}
                          {pin.width > 1 ? `[${pin.width}]` : ''}
                        </text>
                        {editableHeader && (
                          <text
                            x={outRailX + OUT_RAIL_W - 22}
                            y={cy + 4}
                            fill="#64748b"
                            fontSize={12}
                            className="cursor-pointer hover:fill-rose-400"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('out', pin.name);
                            }}
                          >
                            ×
                          </text>
                        )}
                        {port &&
                          renderPortTarget(
                            port,
                            outRailX,
                            cy,
                            pin.width > 1 ? '#f59e0b' : '#34d399',
                            6
                          )}
                      </g>
                    );
                  })}
                </g>

                {/* Wires (Bezier Edges) */}
                {graph.edges.map((edge) => {
                  if (edge.source.kind === 'const') return null;
                  const p1 = getPinPortPos(edge.source, graph, outRailX, customSpecs);
                  const p2 = getPinPortPos(edge.target, graph, outRailX, customSpecs);
                  if (!p1 || !p2) return null;

                  const { d, midX, midY } = buildWirePath(p1.x, p1.y, p2.x, p2.y);
                  const isSelected = selectedEdgeId === edge.id;
                  const src = edge.source;
                  const isBus = (() => {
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

                  const stroke = isSelected
                    ? '#f43f5e'
                    : isBus
                      ? '#f59e0b'
                      : edge.target.kind === 'chipOut'
                        ? '#34d399'
                        : '#38bdf8';

                  const wireName = edgeWireNames[edge.id];
                  const sliceLabel =
                    formatSlice(src.slice) ||
                    (edge.target.kind !== 'const' ? formatSlice(edge.target.slice) : '');
                  const pillText = wireName
                    ? `${wireName}${sliceLabel}`
                    : sliceLabel || null;

                  return (
                    <g key={edge.id} className="cursor-pointer">
                      {/* Wide invisible hit target */}
                      <path
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (e.button !== 0) return;
                          if (pendingWireRef.current) setPendingWireSync(null);
                          setSlicePrompt(null);
                          setEditingWireEdgeId(null);
                          setAddPinKind(null);
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                        }}
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isSelected ? 3.5 : isBus ? 3 : 2}
                        strokeLinecap="round"
                        pointerEvents="none"
                      />
                      {pillText && (
                        <g
                          transform={`translate(${midX}, ${midY})`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (e.button !== 0) return;
                            if (pendingWireRef.current) setPendingWireSync(null);
                            setSlicePrompt(null);
                            setAddPinKind(null);
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeId(null);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (wireName) {
                              setEditingWireEdgeId(edge.id);
                              setWireRenameDraft(wireName);
                            }
                          }}
                        >
                          <rect
                            x={-(pillText.length * 3.6 + 8)}
                            y={-9}
                            width={pillText.length * 7.2 + 16}
                            height={18}
                            rx={9}
                            fill="#0f172a"
                            stroke={isSelected ? '#f43f5e' : '#334155'}
                            strokeWidth={1}
                          />
                          <text
                            textAnchor="middle"
                            y={3.5}
                            fill={isSelected ? '#fda4af' : '#cbd5e1'}
                            fontSize={10}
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

                {/* Gate Nodes */}
                {graph.nodes.map((node: SchematicNode) => {
                  const spec = resolveSchematicChipSpec(node.partName, customSpecs);
                  const dims = getNodeDimensions(spec);
                  const isSelected = selectedNodeId === node.id;

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      className="cursor-move"
                      onPointerDown={(e) => {
                        e.stopPropagation();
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
                        setEditingWireEdgeId(null);
                        setAddPinKind(null);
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
                            finalizeWireConnection(src, tgt, {
                              clientX: e.clientX,
                              clientY: e.clientY,
                            });
                            return;
                          }
                          setPendingWireSync(null);
                        }

                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                        const pt = clientToCanvas(e.clientX, e.clientY);
                        interactionRef.current = {
                          kind: 'node',
                          id: node.id,
                          offsetX: pt.x - node.x,
                          offsetY: pt.y - node.y,
                        };
                        setDraggingNodeId(node.id);
                      }}
                    >
                      <rect
                        width={dims.width}
                        height={dims.height}
                        rx={8}
                        fill="#0f172a"
                        stroke={isSelected ? '#34d399' : spec?.clocked ? '#a78bfa' : '#334155'}
                        strokeWidth={isSelected ? 2.2 : 1.5}
                      />
                      {/* Header Bar */}
                      <rect
                        width={dims.width}
                        height={26}
                        rx={7}
                        fill={spec?.clocked ? '#2e1065' : '#1e293b'}
                      />
                      <text
                        x={10}
                        y={17}
                        fill="#f1f5f9"
                        fontSize={11.5}
                        fontWeight={700}
                        fontFamily="ui-monospace, monospace"
                        pointerEvents="none"
                      >
                        {node.partName}
                      </text>
                      {spec?.clocked && (
                        <text
                          x={dims.width - 10}
                          y={16}
                          textAnchor="end"
                          fill="#c4b5fd"
                          fontSize={9}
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
                          ? (outPinAtRow.name.length + (outPinAtRow.width > 1 ? 4 : 0)) * 6.5 + 16
                          : 12;
                        const tieOffX = Math.max(
                          46,
                          Math.min(
                            dims.width - outLabelW - 30,
                            Math.round(12 + labelText.length * 6.4 + 4)
                          )
                        );
                        return (
                          <g key={`in-${pin.name}`}>
                            <text
                              x={10}
                              y={py + 4}
                              fill={constVal ? '#fde68a' : '#cbd5e1'}
                              fontSize={10.5}
                              fontFamily="ui-monospace, monospace"
                              pointerEvents="none"
                            >
                              {labelText}
                            </text>
                            {/* Quick 0 / 1 tie-off toggle pills */}
                            <g
                              transform={`translate(${tieOffX}, ${py - 7})`}
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              <rect
                                x={0}
                                y={0}
                                width={12}
                                height={13}
                                rx={3}
                                fill={constVal === 'false' ? '#b45309' : '#1e293b'}
                                className="cursor-pointer hover:fill-slate-700"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTieOff(node.id, pin.name, 'false');
                                }}
                              />
                              <text
                                x={6}
                                y={10}
                                textAnchor="middle"
                                fill={constVal === 'false' ? '#ffffff' : '#94a3b8'}
                                fontSize={8.5}
                                fontWeight={constVal === 'false' ? 700 : 400}
                                pointerEvents="none"
                              >
                                0
                              </text>
                              <rect
                                x={14}
                                y={0}
                                width={12}
                                height={13}
                                rx={3}
                                fill={constVal === 'true' ? '#047857' : '#1e293b'}
                                className="cursor-pointer hover:fill-slate-700"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTieOff(node.id, pin.name, 'true');
                                }}
                              />
                              <text
                                x={20}
                                y={10}
                                textAnchor="middle"
                                fill={constVal === 'true' ? '#ffffff' : '#94a3b8'}
                                fontSize={8.5}
                                fontWeight={constVal === 'true' ? 700 : 400}
                                pointerEvents="none"
                              >
                                1
                              </text>
                            </g>
                            {port &&
                              renderPortTarget(
                                port,
                                0,
                                py,
                                constVal ? '#fbbf24' : pin.width > 1 ? '#f59e0b' : '#38bdf8',
                                5.5
                              )}
                          </g>
                        );
                      })}

                      {/* Output Pins */}
                      {(spec?.outputs ?? []).map((pin, idx) => {
                        const py = getPartPinY(idx);
                        const port = portByKey.get(`partOut:${node.id}:${pin.name}`);
                        return (
                          <g key={`out-${pin.name}`}>
                            <text
                              x={dims.width - 10}
                              y={py + 4}
                              textAnchor="end"
                              fill="#a7f3d0"
                              fontSize={10.5}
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
                                pin.width > 1 ? '#f59e0b' : '#34d399',
                                5.5
                              )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}

                {/* Active Pending Wire Preview (rendered on top of nodes so it is always visible) */}
                {pendingWire && previewWirePath && (
                  <g pointerEvents="none">
                    <path
                      d={previewWirePath}
                      fill="none"
                      stroke={pendingWire.hoveredTarget ? '#34d399' : '#38bdf8'}
                      strokeWidth={pendingWire.hoveredTarget ? 3 : 2.2}
                      strokeDasharray={pendingWire.hoveredTarget ? undefined : '6 4'}
                      strokeLinecap="round"
                    />
                    <circle
                      cx={pendingWire.curX}
                      cy={pendingWire.curY}
                      r={pendingWire.hoveredTarget ? 5 : 3.5}
                      fill={pendingWire.hoveredTarget ? '#34d399' : '#38bdf8'}
                    />
                  </g>
                )}
              </g>
            </svg>

            {/* Helpful Canvas Hint Bar */}
            <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-slate-900/85 px-2.5 py-1 text-[10px] text-slate-400">
              Drag or click ports to wire · Scroll to zoom · Double-click wire label to rename · Esc cancels · Del removes
            </div>

            {/* Inline Toast (Guardrails / Validation) */}
            {toast && (
              <div className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-amber-500/50 bg-slate-900/95 px-3.5 py-2 text-xs text-amber-200 shadow-xl">
                {toast}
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

            {/* Inline Bus Slice Picker Popover (clamped safely inside canvas bounds) */}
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

            {/* Inline Add IN/OUT Pin Popover (Vanilla Workbench Only) */}
            {addPinKind && editableHeader && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-12 left-1/2 z-30 w-72 max-w-[calc(100%-24px)] -translate-x-1/2 space-y-2.5 rounded-xl border border-slate-700 bg-slate-900 p-3.5 text-xs shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-100">
                    Add {addPinKind === 'in' ? 'IN' : 'OUT'} Pin
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddPinKind(null)}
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
                    value={newPinName}
                    onChange={(e) => setNewPinName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddHeaderPin();
                      if (e.key === 'Escape') setAddPinKind(null);
                    }}
                    className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={newPinWidth}
                    onChange={(e) => setNewPinWidth(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddHeaderPin();
                      if (e.key === 'Escape') setAddPinKind(null);
                    }}
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                    title="Bus width (1..16)"
                  />
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddPinKind(null)}
                    className="rounded border border-slate-700 px-2.5 py-1 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddHeaderPin}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500"
                  >
                    <Plus className="h-3 w-3" /> Add
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
