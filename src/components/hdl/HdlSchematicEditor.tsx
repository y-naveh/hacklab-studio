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

interface PendingWire {
  side: 'source' | 'target';
  endpoint: SchematicEndpoint;
  fullWidth: number;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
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
}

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

function getPinPortPos(
  ep: SchematicEndpoint,
  graph: SchematicGraph,
  outRailX: number,
  customSpecs: Record<string, SchematicChipSpec>
): { x: number; y: number } | null {
  if (ep.kind === 'chipIn') {
    const idx = graph.inputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    return { x: IN_RAIL_X + IN_RAIL_W, y: RAIL_TOP_Y + idx * RAIL_PIN_H + 14 };
  }
  if (ep.kind === 'chipOut') {
    const idx = graph.outputs.findIndex((p) => p.name === ep.pin);
    if (idx === -1) return null;
    return { x: outRailX, y: RAIL_TOP_Y + idx * RAIL_PIN_H + 14 };
  }
  if (ep.kind === 'partPin') {
    const node = graph.nodes.find((n) => n.id === ep.nodeId);
    if (!node) return null;
    const spec = resolveSchematicChipSpec(node.partName, customSpecs);
    if (!spec) return null;
    const dims = getNodeDimensions(spec);
    const inIdx = spec.inputs.findIndex((p) => p.name === ep.pin);
    if (inIdx !== -1) {
      return { x: node.x, y: node.y + 30 + inIdx * 24 + 12 };
    }
    const outIdx = spec.outputs.findIndex((p) => p.name === ep.pin);
    if (outIdx !== -1) {
      return { x: node.x + dims.width, y: node.y + 30 + outIdx * 24 + 12 };
    }
  }
  return null;
}

function buildWirePath(x1: number, y1: number, x2: number, y2: number): { d: string; midX: number; midY: number } {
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
    const containerRef = useRef<HTMLDivElement | null>(null);

    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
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
    const [draggingNode, setDraggingNode] = useState<{
      id: string;
      offsetX: number;
      offsetY: number;
    } | null>(null);
    const [panning, setPanning] = useState<{
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
    } | null>(null);

    // Local Undo / Redo stacks for schematic mutations
    const [undoStack, setUndoStack] = useState<SchematicGraph[]>([]);
    const [redoStack, setRedoStack] = useState<SchematicGraph[]>([]);
    const placeStaggerRef = useRef(0);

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

    const showToast = useCallback((msg: string) => {
      setToast(msg);
      window.setTimeout(() => {
        setToast((prev) => (prev === msg ? null : prev));
      }, 3200);
    }, []);

    const commitGraph = useCallback(
      (nextGraph: SchematicGraph, pushHistory = true) => {
        if (pushHistory) {
          setUndoStack((prev) => [...prev.slice(-39), graph]);
          setRedoStack([]);
        }
        const posMap: Record<string, { x: number; y: number }> = {};
        for (const n of nextGraph.nodes) posMap[n.id] = { x: n.x, y: n.y };
        onPositionsChange?.(posMap);
        const hdl = schematicToHdl(nextGraph, customChips);
        onGraphEdit(nextGraph, hdl);
      },
      [graph, customChips, onGraphEdit, onPositionsChange]
    );

    const placeNode = useCallback(
      (partName: string, coords?: { x: number; y: number }) => {
        if (maxPartInstances && partName in maxPartInstances) {
          const limit = maxPartInstances[partName as StandardChipName];
          const used = partCounts[partName] ?? 0;
          if (limit !== undefined && used >= limit) {
            showToast(`Limit reached for ${partName} (max ${limit}).`);
            return;
          }
        }
        const existingNums = new Set(graph.nodes.map((n) => n.id));
        let idx = 1;
        while (existingNums.has(`${partName}_${idx}`)) idx++;
        const id = `${partName}_${idx}`;
        const stagger = (placeStaggerRef.current++ % 6) * 28;
        const x = coords ? coords.x : 240 + stagger;
        const y = coords ? coords.y : 80 + stagger;

        const nextGraph: SchematicGraph = {
          ...graph,
          nodes: [...graph.nodes, { id, partName, x: Math.round(x), y: Math.round(y) }],
        };
        setSelectedNodeId(id);
        setSelectedEdgeId(null);
        commitGraph(nextGraph);
      },
      [graph, maxPartInstances, partCounts, commitGraph, showToast]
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
      setRedoStack((s) => [...s, graph]);
      commitGraph(prev, false);
    }, [undoStack, graph, commitGraph]);

    const handleRedo = useCallback(() => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((s) => s.slice(0, -1));
      setUndoStack((s) => [...s, graph]);
      commitGraph(next, false);
    }, [redoStack, graph, commitGraph]);

    const handleDeleteSelection = useCallback(() => {
      if (selectedNodeId) {
        const nextGraph: SchematicGraph = {
          ...graph,
          nodes: graph.nodes.filter((n) => n.id !== selectedNodeId),
          edges: graph.edges.filter(
            (e) =>
              !(e.source.kind === 'partPin' && e.source.nodeId === selectedNodeId) &&
              !(e.target.kind === 'partPin' && e.target.nodeId === selectedNodeId)
          ),
        };
        setSelectedNodeId(null);
        commitGraph(nextGraph);
      } else if (selectedEdgeId) {
        const nextGraph: SchematicGraph = {
          ...graph,
          edges: graph.edges.filter((e) => e.id !== selectedEdgeId),
        };
        setSelectedEdgeId(null);
        commitGraph(nextGraph);
      }
    }, [selectedNodeId, selectedEdgeId, graph, commitGraph]);

    // Keyboard shortcuts: Delete/Backspace, Undo/Redo, Ctrl/Cmd+Enter to run tests, Esc to cancel wire
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          onRunShortcut?.();
          return;
        }
        if (isTyping) return;

        if (e.key === 'Escape') {
          setPendingWire(null);
          setSlicePrompt(null);
          setEditingWireEdgeId(null);
          return;
        }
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
    }, [selectedNodeId, selectedEdgeId, handleDeleteSelection, handleUndo, handleRedo, onRunShortcut]);

    const clientToCanvas = (clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    };

    const addConnectionEdge = useCallback(
      (source: SchematicEndpoint, target: SchematicEndpoint) => {
        const newEdge: SchematicEdge = {
          id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          source,
          target,
        };
        // Replace existing exact same unsliced target pin driver if no slice is set
        const filtered = graph.edges.filter((e) => {
          if (target.kind === 'partPin' && e.target.kind === 'partPin') {
            if (e.target.nodeId === target.nodeId && e.target.pin === target.pin) {
              if (!target.slice && !e.target.slice) return false;
            }
          }
          if (target.kind === 'chipOut' && e.target.kind === 'chipOut') {
            if (e.target.pin === target.pin && !target.slice && !e.target.slice) return false;
          }
          return true;
        });
        commitGraph({ ...graph, edges: [...filtered, newEdge] });
      },
      [graph, commitGraph]
    );

    const finalizeWireConnection = useCallback(
      (
        src: SchematicEndpoint,
        srcWidth: number,
        tgt: SchematicEndpoint,
        tgtWidth: number
      ) => {
        // HDL wiring guardrail: disallow direct chipIn -> chipOut wires
        if (src.kind === 'chipIn' && tgt.kind === 'chipOut') {
          showToast('HDL requires at least one part between IN and OUT pins.');
          return;
        }
        if (srcWidth === tgtWidth) {
          addConnectionEdge(src, tgt);
          return;
        }
        // Width mismatch -> open inline slice picker on the wider pin
        const sliceOn = srcWidth > tgtWidth ? 'source' : 'target';
        const wideWidth = Math.max(srcWidth, tgtWidth);
        const narrowWidth = Math.min(srcWidth, tgtWidth);
        setSlicePrompt({
          source: src,
          target: tgt,
          sourceWidth: srcWidth,
          targetWidth: tgtWidth,
          sliceOn,
          wideWidth,
          narrowWidth,
          startBit: '0',
          endBit: String(narrowWidth - 1),
        });
      },
      [addConnectionEdge, showToast]
    );

    const handlePortClick = (
      side: 'source' | 'target',
      endpoint: SchematicEndpoint,
      fullWidth: number,
      pos: { x: number; y: number }
    ) => {
      if (!pendingWire) {
        setPendingWire({
          side,
          endpoint,
          fullWidth,
          startX: pos.x,
          startY: pos.y,
          curX: pos.x,
          curY: pos.y,
        });
        return;
      }

      if (pendingWire.side === side) {
        // Switch starting port or cancel if clicked same port
        setPendingWire(null);
        return;
      }

      const src = side === 'source' ? endpoint : pendingWire.endpoint;
      const srcW = side === 'source' ? fullWidth : pendingWire.fullWidth;
      const tgt = side === 'target' ? endpoint : pendingWire.endpoint;
      const tgtW = side === 'target' ? fullWidth : pendingWire.fullWidth;
      setPendingWire(null);
      finalizeWireConnection(src, srcW, tgt, tgtW);
    };

    const handleTieOff = (nodeId: string, pin: string, value: 'true' | 'false') => {
      const target: SchematicEndpoint = { kind: 'partPin', nodeId, pin };
      const filtered = graph.edges.filter(
        (e) =>
          !(
            e.target.kind === 'partPin' &&
            e.target.nodeId === nodeId &&
            e.target.pin === pin &&
            !e.target.slice
          )
      );
      const nextEdge: SchematicEdge = {
        id: `e_const_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        source: { kind: 'const', value },
        target,
      };
      commitGraph({ ...graph, edges: [...filtered, nextEdge] });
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
      const edge = graph.edges.find((e) => e.id === edgeId);
      if (!edge || edge.source.kind !== 'partPin') return;
      const srcNodeId = edge.source.nodeId;
      const srcPin = edge.source.pin;
      const srcSliceStr = formatSlice(edge.source.slice);

      // Update all fan-out edges sharing the exact same source output slice
      const nextEdges = graph.edges.map((e) => {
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
      commitGraph({ ...graph, edges: nextEdges });
    };

    const handleAutoLayout = () => {
      const laid = autoLayoutSchematic(graph, customChips);
      const posMap: Record<string, { x: number; y: number }> = {};
      for (const n of laid.nodes) posMap[n.id] = { x: n.x, y: n.y };
      onPositionsChange?.(posMap);
      if (onVisualMove) {
        onVisualMove(laid, posMap);
      } else {
        onGraphEdit(laid, schematicToHdl(laid, customChips));
      }
      setPan({ x: 0, y: 0 });
      setZoom(1);
    };

    const handleFitView = () => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const totalW = outRailX + OUT_RAIL_W + 40;
      let maxH = Math.max(graph.inputs.length, graph.outputs.length, 2) * RAIL_PIN_H + 100;
      for (const n of graph.nodes) {
        const dims = getNodeDimensions(resolveSchematicChipSpec(n.partName, customSpecs));
        if (n.y + dims.height + 50 > maxH) maxH = n.y + dims.height + 50;
      }
      const nextZoom = Math.min(1.15, Math.max(0.45, Math.min(rect.width / totalW, rect.height / maxH)));
      setZoom(Number(nextZoom.toFixed(2)));
      setPan({ x: 10, y: 10 });
    };

    const handleAddHeaderPin = () => {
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
        graph.inputs.some((p) => p.name === name) ||
        graph.outputs.some((p) => p.name === name)
      ) {
        showToast(`Pin '${name}' already exists.`);
        return;
      }
      const pin: PinDef = { name, width };
      const nextGraph: SchematicGraph =
        addPinKind === 'in'
          ? { ...graph, inputs: [...graph.inputs, pin] }
          : { ...graph, outputs: [...graph.outputs, pin] };
      setAddPinKind(null);
      setNewPinName('');
      setNewPinWidth('1');
      commitGraph(nextGraph);
    };

    const handleRemoveHeaderPin = (kind: 'in' | 'out', name: string) => {
      const nextGraph: SchematicGraph = {
        ...graph,
        inputs: kind === 'in' ? graph.inputs.filter((p) => p.name !== name) : graph.inputs,
        outputs: kind === 'out' ? graph.outputs.filter((p) => p.name !== name) : graph.outputs,
        edges: graph.edges.filter((e) => {
          if (kind === 'in' && e.source.kind === 'chipIn' && e.source.pin === name) return false;
          if (kind === 'out' && e.target.kind === 'chipOut' && e.target.pin === name) return false;
          return true;
        }),
      };
      commitGraph(nextGraph);
    };

    const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
      if (draggingNode) {
        const pt = clientToCanvas(e.clientX, e.clientY);
        const nx = Math.round(pt.x - draggingNode.offsetX);
        const ny = Math.round(pt.y - draggingNode.offsetY);
        const nextNodes = graph.nodes.map((n) =>
          n.id === draggingNode.id ? { ...n, x: nx, y: ny } : n
        );
        const posMap: Record<string, { x: number; y: number }> = {};
        for (const n of nextNodes) posMap[n.id] = { x: n.x, y: n.y };
        onPositionsChange?.(posMap);
        const nextGraph = { ...graph, nodes: nextNodes };
        if (onVisualMove) {
          onVisualMove(nextGraph, posMap);
        } else {
          onGraphEdit(nextGraph, schematicToHdl(nextGraph, customChips));
        }
        return;
      }
      if (panning) {
        setPan({
          x: panning.origX + (e.clientX - panning.startClientX),
          y: panning.origY + (e.clientY - panning.startClientY),
        });
        return;
      }
      if (pendingWire) {
        const pt = clientToCanvas(e.clientX, e.clientY);
        setPendingWire((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
      }
    };

    const handleMouseUp = () => {
      if (draggingNode) setDraggingNode(null);
      if (panning) setPanning(null);
    };

    const handleCanvasDrop = (e: React.DragEvent<SVGSVGElement>) => {
      e.preventDefault();
      const partName = e.dataTransfer.getData('text/x-hacklab-part');
      if (!partName) return;
      const pt = clientToCanvas(e.clientX, e.clientY);
      placeNode(partName, { x: pt.x - 75, y: pt.y - 30 });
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

    return (
      <div ref={containerRef} className="flex h-full min-h-0 flex-col bg-slate-950 select-none">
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
                    commitGraph({ ...graph, chipName: val || 'Chip' });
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
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
              title="Zoom In"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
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
          <div className="relative min-w-0 flex-1 overflow-hidden">
            <svg
              ref={svgRef}
              className="h-full w-full cursor-grab active:cursor-grabbing"
              onMouseDown={(e) => {
                if (e.target === svgRef.current || (e.target as SVGElement).dataset.bg === '1') {
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                  setPendingWire(null);
                  setPanning({
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origX: pan.x,
                    origY: pan.y,
                  });
                }
              }}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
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
                  >
                    IN ({graph.inputs.length})
                  </text>
                  {editableHeader && (
                    <g
                      className="cursor-pointer"
                      onClick={() => {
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
                      <text x={IN_RAIL_X + IN_RAIL_W - 20} y={44} fill="#34d399" fontSize={13}>
                        +
                      </text>
                    </g>
                  )}

                  {graph.inputs.map((pin, idx) => {
                    const cy = RAIL_TOP_Y + idx * RAIL_PIN_H + 14;
                    const ep: SchematicEndpoint = { kind: 'chipIn', pin: pin.name };
                    const isStart =
                      pendingWire?.endpoint.kind === 'chipIn' &&
                      pendingWire.endpoint.pin === pin.name;
                    return (
                      <g key={pin.name}>
                        <rect
                          x={IN_RAIL_X + 8}
                          y={cy - 11}
                          width={IN_RAIL_W - 18}
                          height={22}
                          rx={5}
                          fill="#020617"
                          stroke={isStart ? '#34d399' : '#334155'}
                          strokeWidth={1}
                        />
                        <text
                          x={IN_RAIL_X + 15}
                          y={cy + 4}
                          fill="#e2e8f0"
                          fontSize={11}
                          fontFamily="ui-monospace, monospace"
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
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('in', pin.name);
                            }}
                          >
                            ×
                          </text>
                        )}
                        <circle
                          cx={IN_RAIL_X + IN_RAIL_W}
                          cy={cy}
                          r={6}
                          fill={pin.width > 1 ? '#f59e0b' : '#38bdf8'}
                          stroke="#020617"
                          strokeWidth={2}
                          className="cursor-crosshair"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePortClick('source', ep, pin.width, {
                              x: IN_RAIL_X + IN_RAIL_W,
                              y: cy,
                            });
                          }}
                        />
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
                  >
                    OUT ({graph.outputs.length})
                  </text>
                  {editableHeader && (
                    <g
                      className="cursor-pointer"
                      onClick={() => {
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
                      <text x={outRailX + OUT_RAIL_W - 20} y={44} fill="#34d399" fontSize={13}>
                        +
                      </text>
                    </g>
                  )}

                  {graph.outputs.map((pin, idx) => {
                    const cy = RAIL_TOP_Y + idx * RAIL_PIN_H + 14;
                    const ep: SchematicEndpoint = { kind: 'chipOut', pin: pin.name };
                    const isStart =
                      pendingWire?.endpoint.kind === 'chipOut' &&
                      pendingWire.endpoint.pin === pin.name;
                    return (
                      <g key={pin.name}>
                        <rect
                          x={outRailX + 10}
                          y={cy - 11}
                          width={OUT_RAIL_W - 18}
                          height={22}
                          rx={5}
                          fill="#020617"
                          stroke={isStart ? '#34d399' : '#334155'}
                          strokeWidth={1}
                        />
                        <text
                          x={outRailX + 18}
                          y={cy + 4}
                          fill="#e2e8f0"
                          fontSize={11}
                          fontFamily="ui-monospace, monospace"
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
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveHeaderPin('out', pin.name);
                            }}
                          >
                            ×
                          </text>
                        )}
                        <circle
                          cx={outRailX}
                          cy={cy}
                          r={6}
                          fill={pin.width > 1 ? '#f59e0b' : '#34d399'}
                          stroke="#020617"
                          strokeWidth={2}
                          className="cursor-crosshair"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePortClick('target', ep, pin.width, { x: outRailX, y: cy });
                          }}
                        />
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
                        onClick={(e) => {
                          e.stopPropagation();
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
                          onClick={(e) => {
                            e.stopPropagation();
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
                          >
                            {pillText}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Active Pending Wire Preview */}
                {pendingWire && (
                  <path
                    d={
                      buildWirePath(
                        pendingWire.startX,
                        pendingWire.startY,
                        pendingWire.curX,
                        pendingWire.curY
                      ).d
                    }
                    fill="none"
                    stroke="#34d399"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    pointerEvents="none"
                  />
                )}

                {/* Gate Nodes */}
                {graph.nodes.map((node: SchematicNode) => {
                  const spec = resolveSchematicChipSpec(node.partName, customSpecs);
                  const dims = getNodeDimensions(spec);
                  const isSelected = selectedNodeId === node.id;

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                        const pt = clientToCanvas(e.clientX, e.clientY);
                        setDraggingNode({
                          id: node.id,
                          offsetX: pt.x - node.x,
                          offsetY: pt.y - node.y,
                        });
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
                        >
                          CLK
                        </text>
                      )}

                      {/* Input Pins */}
                      {(spec?.inputs ?? []).map((pin, idx) => {
                        const py = 30 + idx * 24 + 12;
                        const ep: SchematicEndpoint = {
                          kind: 'partPin',
                          nodeId: node.id,
                          pin: pin.name,
                        };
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
                        return (
                          <g key={`in-${pin.name}`}>
                            <circle
                              cx={0}
                              cy={py}
                              r={5.5}
                              fill={constVal ? '#fbbf24' : pin.width > 1 ? '#f59e0b' : '#38bdf8'}
                              stroke="#020617"
                              strokeWidth={2}
                              className="cursor-crosshair"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePortClick('target', ep, pin.width, {
                                  x: node.x,
                                  y: node.y + py,
                                });
                              }}
                            />
                            <text
                              x={10}
                              y={py + 4}
                              fill="#cbd5e1"
                              fontSize={10.5}
                              fontFamily="ui-monospace, monospace"
                            >
                              {pin.name}
                              {pin.width > 1 ? `[${pin.width}]` : ''}
                              {constVal ? `=${constVal === 'true' ? '1' : '0'}` : ''}
                            </text>
                            {/* Quick 0 / 1 tie-off pills */}
                            <g
                              transform={`translate(${Math.min(dims.width / 2 - 4, 62)}, ${py - 7})`}
                              onMouseDown={(e) => e.stopPropagation()}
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
                                fill="#94a3b8"
                                fontSize={8.5}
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
                                fill="#94a3b8"
                                fontSize={8.5}
                                pointerEvents="none"
                              >
                                1
                              </text>
                            </g>
                          </g>
                        );
                      })}

                      {/* Output Pins */}
                      {(spec?.outputs ?? []).map((pin, idx) => {
                        const py = 30 + idx * 24 + 12;
                        const ep: SchematicEndpoint = {
                          kind: 'partPin',
                          nodeId: node.id,
                          pin: pin.name,
                        };
                        return (
                          <g key={`out-${pin.name}`}>
                            <text
                              x={dims.width - 10}
                              y={py + 4}
                              textAnchor="end"
                              fill="#a7f3d0"
                              fontSize={10.5}
                              fontFamily="ui-monospace, monospace"
                            >
                              {pin.name}
                              {pin.width > 1 ? `[${pin.width}]` : ''}
                            </text>
                            <circle
                              cx={dims.width}
                              cy={py}
                              r={5.5}
                              fill={pin.width > 1 ? '#f59e0b' : '#34d399'}
                              stroke="#020617"
                              strokeWidth={2}
                              className="cursor-crosshair"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePortClick('source', ep, pin.width, {
                                  x: node.x + dims.width,
                                  y: node.y + py,
                                });
                              }}
                            />
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Helpful Canvas Hint Bar */}
            <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-slate-900/85 px-2.5 py-1 text-[10px] text-slate-400">
              Click output port → input port to wire · Double-click wire label to rename · Del to remove
            </div>

            {/* Inline Toast (Guardrails / Validation) */}
            {toast && (
              <div className="absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-amber-500/50 bg-slate-900/95 px-3.5 py-2 text-xs text-amber-200 shadow-xl">
                {toast}
              </div>
            )}

            {/* Inline Wire Rename Popover */}
            {editingWireEdgeId && (
              <div className="absolute top-12 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs shadow-2xl">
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
              <div className="absolute top-12 left-1/2 z-30 w-80 -translate-x-1/2 space-y-2.5 rounded-xl border border-amber-500/40 bg-slate-900 p-3.5 text-xs shadow-2xl">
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
              <div className="absolute top-12 left-1/2 z-30 w-72 -translate-x-1/2 space-y-2.5 rounded-xl border border-slate-700 bg-slate-900 p-3.5 text-xs shadow-2xl">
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
                    }}
                    className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono-code text-slate-100"
                  />
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={newPinWidth}
                    onChange={(e) => setNewPinWidth(e.target.value)}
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
