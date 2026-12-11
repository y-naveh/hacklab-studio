import {
  ArrowLeftRight,
  BookOpen,
  ClipboardCheck,
  Code2,
  Cpu,
  Layers,
  Settings,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AsmWorkbench } from './components/asm/AsmWorkbench';
import { HdlWorkbench } from './components/hdl/HdlWorkbench';
import { HelpModal } from './components/shared/HelpModal';
import { SettingsModal, StudioSettings } from './components/shared/SettingsModal';
import { DrillWorkspace } from './components/story/DrillWorkspace';
import { StoryAsmWorkspace } from './components/story/StoryAsmWorkspace';
import { StoryHdlWorkspace } from './components/story/StoryHdlWorkspace';
import { StoryLevelSelect } from './components/story/StoryLevelSelect';
import { decodeDevPackBytes } from './core/devPack/codec';
import { triggerTextDownload } from './core/devPack/exportZip';
import {
  getDrillMode,
  getLevelTrack,
  HackLabDevPack,
  StoryTrack,
} from './core/devPack/schema';
import {
  exportProgressBackup,
  importAndMergePack,
  importProgressBackup,
  loadStoredPackState,
  removeLoadedPack,
  saveDrillProgress,
  saveLevelProgress,
  StoredDrillProgress,
  StoredLevelProgress,
} from './core/devPack/storage';

const STORAGE_SETTINGS = 'hacklab.studio.settings';

function loadSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudioSettings>;
      return {
        fontSize: typeof parsed.fontSize === 'number' ? parsed.fontSize : 13,
        numberFormat:
          parsed.numberFormat === 'bin' || parsed.numberFormat === 'hex'
            ? parsed.numberFormat
            : 'dec',
        progressiveLock: Boolean(parsed.progressiveLock),
        hdlAutocompleteEnabled:
          typeof parsed.hdlAutocompleteEnabled === 'boolean'
            ? parsed.hdlAutocompleteEnabled
            : true,
        asmAutocompleteEnabled:
          typeof parsed.asmAutocompleteEnabled === 'boolean'
            ? parsed.asmAutocompleteEnabled
            : true,
        showJumpToFail:
          typeof parsed.showJumpToFail === 'boolean' ? parsed.showJumpToFail : true,
      };
    }
  } catch {
    // ignore malformed localStorage
  }
  return {
    fontSize: 13,
    numberFormat: 'dec',
    progressiveLock: false,
    hdlAutocompleteEnabled: true,
    asmAutocompleteEnabled: true,
    showJumpToFail: true,
  };
}

function resolveAvailableDomain(
  current: 'hdl' | 'asm',
  pack: HackLabDevPack
): 'hdl' | 'asm' {
  const hasHdl = Boolean(
    (pack.hdl && pack.hdl.levels.length > 0) || (pack.hdlDrills && pack.hdlDrills.length > 0)
  );
  const hasAsm = Boolean(
    (pack.asm && pack.asm.levels.length > 0) || (pack.asmDrills && pack.asmDrills.length > 0)
  );
  if (current === 'hdl' && !hasHdl && hasAsm) return 'asm';
  if (current === 'asm' && !hasAsm && hasHdl) return 'hdl';
  return current;
}

function isFileDrag(e: DragEvent | React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

export function App() {
  const [editorDomain, setEditorDomain] = useState<'hdl' | 'asm'>('hdl');
  const [appMode, setAppMode] = useState<'workbench' | 'pack'>('workbench');
  const [settings, setSettings] = useState<StudioSettings>(loadSettings);

  // External .dev pack state (IndexedDB only)
  const [loadedPack, setLoadedPack] = useState<HackLabDevPack | null>(null);
  const [hdlProgress, setHdlProgress] = useState<Record<string, StoredLevelProgress>>({});
  const [asmProgress, setAsmProgress] = useState<Record<string, StoredLevelProgress>>({});
  const [drillProgress, setDrillProgress] = useState<Record<string, StoredDrillProgress>>({});
  const [selectedHdlWritingLevelId, setSelectedHdlWritingLevelId] = useState<string | null>(null);
  const [selectedHdlTranslateLevelId, setSelectedHdlTranslateLevelId] = useState<string | null>(
    null
  );
  const [selectedAsmWritingLevelId, setSelectedAsmWritingLevelId] = useState<string | null>(null);
  const [selectedAsmTranslateLevelId, setSelectedAsmTranslateLevelId] = useState<string | null>(
    null
  );
  const [hdlStoryMode, setHdlStoryMode] = useState<'writing' | 'trace' | 'translate'>('writing');
  const [asmStoryMode, setAsmStoryMode] = useState<'writing' | 'trace' | 'translate'>('writing');
  const [hdlTranslateTab, setHdlTranslateTab] = useState<'code' | 'drills'>('code');
  const [asmTranslateTab, setAsmTranslateTab] = useState<'code' | 'drills'>('code');

  const [showHelp, setShowHelp] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [packNotice, setPackNotice] = useState<string | null>(null);
  const [progressError, setProgressError] = useState<string | null>(null);
  const [progressNotice, setProgressNotice] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  const clearFileDragOverlay = useCallback(() => {
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
  }, []);

  // Ensure the file-drop overlay can never get stuck if a browser drops a dragleave event
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape') {
        clearFileDragOverlay();
      }
    };
    window.addEventListener('drop', clearFileDragOverlay);
    window.addEventListener('dragend', clearFileDragOverlay);
    window.addEventListener('blur', clearFileDragOverlay);
    document.addEventListener('visibilitychange', clearFileDragOverlay);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('drop', clearFileDragOverlay);
      window.removeEventListener('dragend', clearFileDragOverlay);
      window.removeEventListener('blur', clearFileDragOverlay);
      document.removeEventListener('visibilitychange', clearFileDragOverlay);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [clearFileDragOverlay]);

  const [hdlDrops, setHdlDrops] = useState<
    Array<{ kind: 'hdl' | 'hdltest' | 'tst' | 'cmp' | 'hack'; content: string; name: string }>
  >([]);
  const [asmDrops, setAsmDrops] = useState<
    Array<{ kind: 'asm' | 'hacktest' | 'tst' | 'cmp'; content: string; name: string }>
  >([]);
  const [hdlDemoTrigger, setHdlDemoTrigger] = useState(0);
  const [asmDemoTrigger, setAsmDemoTrigger] = useState(0);

  useEffect(() => {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
  }, [settings]);

  // Hydrate any locally stored .dev pack from IndexedDB on mount
  useEffect(() => {
    let active = true;
    loadStoredPackState()
      .then((state) => {
        if (!active) return;
        setLoadedPack(state.pack);
        setHdlProgress(state.hdlProgress);
        setAsmProgress(state.asmProgress);
        setDrillProgress(state.drillProgress);
        if (state.pack) {
          const storedPack = state.pack;
          setAppMode('pack');
          setEditorDomain((prev) => resolveAvailableDomain(prev, storedPack));
        }
      })
      .catch(() => {
        // IndexedDB unavailable; stay in clean vanilla mode
      });
    return () => {
      active = false;
    };
  }, []);

  const handleImportPackBytes = async (bytes: Uint8Array): Promise<boolean> => {
    setPackError(null);
    setPackNotice(null);
    const validated = await decodeDevPackBytes(bytes);
    if (!validated.ok || !validated.pack) {
      setPackError(validated.errors.slice(0, 4).join(' '));
      return false;
    }
    const merged = await importAndMergePack(validated.pack);
    setLoadedPack(merged);
    setAppMode('pack');
    setEditorDomain((prev) => resolveAvailableDomain(prev, merged));
    setShowSettings(false);
    setPackNotice(
      `Loaded "${merged.ui.modeLabel}" (${merged.hdl?.levels.length ?? 0} HDL, ${merged.asm?.levels.length ?? 0} ASM levels) locally in IndexedDB.`
    );
    return true;
  };

  const handleImportPackFile = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await handleImportPackBytes(bytes);
  };

  const handleRemovePack = async (clearProgress: boolean) => {
    await removeLoadedPack(clearProgress);
    setLoadedPack(null);
    setAppMode('workbench');
    setSelectedHdlWritingLevelId(null);
    setSelectedHdlTranslateLevelId(null);
    setSelectedAsmWritingLevelId(null);
    setSelectedAsmTranslateLevelId(null);
    if (clearProgress) {
      setHdlProgress({});
      setAsmProgress({});
      setDrillProgress({});
    }
    setPackNotice(null);
    setPackError(null);
  };

  const handleSaveProgress = async (
    domain: 'hdl' | 'asm',
    levelId: string,
    next: StoredLevelProgress
  ) => {
    await saveLevelProgress(domain, levelId, next);
    if (domain === 'hdl') {
      setHdlProgress((prev) => ({ ...prev, [levelId]: next }));
    } else {
      setAsmProgress((prev) => ({ ...prev, [levelId]: next }));
    }
  };

  const handleSaveDrillProgress = async (drillId: string, next: StoredDrillProgress) => {
    await saveDrillProgress(drillId, next);
    setDrillProgress((prev) => ({ ...prev, [drillId]: next }));
  };

  const handleExportProgress = async () => {
    setProgressError(null);
    setProgressNotice(null);
    try {
      const json = await exportProgressBackup();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `hacklab-progress-${dateStr}.json`;
      triggerTextDownload(json, filename, 'application/json');
      setProgressNotice(`Exported progress backup to ${filename}.`);
    } catch (err) {
      setProgressError(err instanceof Error ? err.message : 'Failed to export progress backup.');
    }
  };

  const handleImportProgressFile = async (file: File, mode: 'merge' | 'replace') => {
    setProgressError(null);
    setProgressNotice(null);
    try {
      const text = await file.text();
      const res = await importProgressBackup(text, mode);
      if (!res.ok || !res.hdlProgress || !res.asmProgress) {
        setProgressError(res.error ?? 'Failed to import progress backup.');
        return;
      }
      setHdlProgress(res.hdlProgress);
      setAsmProgress(res.asmProgress);
      if (res.drillProgress) setDrillProgress(res.drillProgress);
      const totalSaved =
        Object.keys(res.hdlProgress).length +
        Object.keys(res.asmProgress).length +
        Object.keys(res.drillProgress ?? {}).length;
      setProgressNotice(
        `${mode === 'merge' ? 'Merged' : 'Replaced with'} ${res.importedCount ?? 0} backup entr${(res.importedCount ?? 0) === 1 ? 'y' : 'ies'} (${totalSaved} total saved locally).`
      );
    } catch (err) {
      setProgressError(err instanceof Error ? err.message : 'Failed to read progress backup file.');
    }
  };

  const handleGlobalDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    clearFileDragOverlay();
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    // Read .dev files strictly as binary ArrayBuffer (never UTF-8 text!) to preserve gzip+XOR bytes
    const devFiles: File[] = [];
    const textFiles: File[] = [];
    for (const f of files) {
      if (f.name.toLowerCase().endsWith('.dev')) {
        devFiles.push(f);
      } else {
        textFiles.push(f);
      }
    }

    for (const df of devFiles) {
      const bytes = new Uint8Array(await df.arrayBuffer());
      const ok = await handleImportPackBytes(bytes);
      if (!ok) {
        setShowSettings(true);
      }
    }

    if (textFiles.length === 0) return;

    const loaded = await Promise.all(
      textFiles.map(async (f) => ({
        name: f.name,
        lower: f.name.toLowerCase(),
        content: await f.text(),
      }))
    );

    // Detect if a dropped .tst determines the domain for a paired .cmp dropped alongside it
    let pairedScriptDomain: 'hdl' | 'asm' | null = null;
    for (const item of loaded) {
      if (item.lower.endsWith('.tst')) {
        const isHdl = /\bload\s+\S+\.hdl\b/i.test(item.content) || /\beval\b/i.test(item.content);
        const isAsm = /\bload\s+\S+\.asm\b/i.test(item.content) || /\bticktock\b/i.test(item.content);
        if (isHdl && !isAsm) pairedScriptDomain = 'hdl';
        else if (isAsm && !isHdl) pairedScriptDomain = 'asm';
      }
    }

    const nextHdl: Array<{ kind: 'hdl' | 'hdltest' | 'tst' | 'cmp' | 'hack'; content: string; name: string }> = [];
    const nextAsm: Array<{ kind: 'asm' | 'hacktest' | 'tst' | 'cmp'; content: string; name: string }> = [];

    for (const { name, lower, content } of loaded) {
      if (lower.endsWith('.hdl')) {
        setEditorDomain('hdl');
        setAppMode('workbench');
        nextHdl.push({ kind: 'hdl', content, name });
      } else if (lower.endsWith('.asm')) {
        setEditorDomain('asm');
        setAppMode('workbench');
        nextAsm.push({ kind: 'asm', content, name });
      } else if (lower.endsWith('.hdltest')) {
        setEditorDomain('hdl');
        setAppMode('workbench');
        nextHdl.push({ kind: 'hdltest', content, name });
      } else if (lower.endsWith('.hacktest')) {
        setEditorDomain('asm');
        setAppMode('workbench');
        nextAsm.push({ kind: 'hacktest', content, name });
      } else if (lower.endsWith('.hack')) {
        setEditorDomain('hdl');
        setAppMode('workbench');
        nextHdl.push({ kind: 'hack', content, name });
      } else if (lower.endsWith('.json')) {
        try {
          const parsed = JSON.parse(content) as Record<string, unknown>;
          if (parsed.format === 'hacklab-dev-pack') {
            const ok = await handleImportPackBytes(new TextEncoder().encode(content));
            if (!ok) setShowSettings(true);
            continue;
          }
          if (Array.isArray(parsed.steps) || typeof parsed.chipName === 'string') {
            setEditorDomain('hdl');
            setAppMode('workbench');
            nextHdl.push({ kind: 'hdltest', content, name });
          } else {
            setEditorDomain('asm');
            setAppMode('workbench');
            nextAsm.push({ kind: 'hacktest', content, name });
          }
        } catch {
          if (editorDomain === 'hdl') nextHdl.push({ kind: 'hdltest', content, name });
          else nextAsm.push({ kind: 'hacktest', content, name });
        }
      } else if (lower.endsWith('.tst')) {
        const target = pairedScriptDomain ?? editorDomain;
        setEditorDomain(target);
        setAppMode('workbench');
        if (target === 'hdl') nextHdl.push({ kind: 'tst', content, name });
        else nextAsm.push({ kind: 'tst', content, name });
      } else if (lower.endsWith('.cmp')) {
        const target = pairedScriptDomain ?? editorDomain;
        setEditorDomain(target);
        setAppMode('workbench');
        if (target === 'hdl') nextHdl.push({ kind: 'cmp', content, name });
        else nextAsm.push({ kind: 'cmp', content, name });
      }
    }

    if (nextHdl.length > 0) setHdlDrops((prev) => [...prev, ...nextHdl]);
    if (nextAsm.length > 0) setAsmDrops((prev) => [...prev, ...nextAsm]);
  };

  const hdlGroups = useMemo(() => loadedPack?.hdl?.groups ?? [], [loadedPack]);
  const asmGroups = useMemo(() => loadedPack?.asm?.groups ?? [], [loadedPack]);

  const hdlWritingLevels = useMemo(
    () => (loadedPack?.hdl?.levels ?? []).filter((l) => getLevelTrack(l, hdlGroups) !== 'translate'),
    [loadedPack, hdlGroups]
  );
  const hdlTranslateLevels = useMemo(
    () => (loadedPack?.hdl?.levels ?? []).filter((l) => getLevelTrack(l, hdlGroups) === 'translate'),
    [loadedPack, hdlGroups]
  );
  const asmWritingLevels = useMemo(
    () => (loadedPack?.asm?.levels ?? []).filter((l) => getLevelTrack(l, asmGroups) !== 'translate'),
    [loadedPack, asmGroups]
  );
  const asmTranslateLevels = useMemo(
    () => (loadedPack?.asm?.levels ?? []).filter((l) => getLevelTrack(l, asmGroups) === 'translate'),
    [loadedPack, asmGroups]
  );

  const hdlTraceDrills = useMemo(
    () => (loadedPack?.hdlDrills ?? []).filter((d) => getDrillMode(d) === 'trace'),
    [loadedPack]
  );
  const hdlTranslateDrills = useMemo(
    () => (loadedPack?.hdlDrills ?? []).filter((d) => getDrillMode(d) === 'translate'),
    [loadedPack]
  );
  const asmTraceDrills = useMemo(
    () => (loadedPack?.asmDrills ?? []).filter((d) => getDrillMode(d) === 'trace'),
    [loadedPack]
  );
  const asmTranslateDrills = useMemo(
    () => (loadedPack?.asmDrills ?? []).filter((d) => getDrillMode(d) === 'translate'),
    [loadedPack]
  );

  const effectiveHdlTranslateTab: 'code' | 'drills' =
    hdlTranslateLevels.length === 0 && hdlTranslateDrills.length > 0
      ? 'drills'
      : hdlTranslateDrills.length === 0 && hdlTranslateLevels.length > 0
        ? 'code'
        : hdlTranslateTab;

  const effectiveAsmTranslateTab: 'code' | 'drills' =
    asmTranslateLevels.length === 0 && asmTranslateDrills.length > 0
      ? 'drills'
      : asmTranslateDrills.length === 0 && asmTranslateLevels.length > 0
        ? 'code'
        : asmTranslateTab;

  const activeHdlWritingLevel =
    hdlWritingLevels.find((l) => l.id === selectedHdlWritingLevelId) ?? null;
  const activeHdlTranslateLevel =
    hdlTranslateLevels.find((l) => l.id === selectedHdlTranslateLevelId) ?? null;
  const activeAsmWritingLevel =
    asmWritingLevels.find((l) => l.id === selectedAsmWritingLevelId) ?? null;
  const activeAsmTranslateLevel =
    asmTranslateLevels.find((l) => l.id === selectedAsmTranslateLevelId) ?? null;

  const navigatePackLevel = (domain: 'hdl' | 'asm', track: StoryTrack, delta: -1 | 1) => {
    const levels =
      domain === 'hdl'
        ? track === 'translate'
          ? hdlTranslateLevels
          : hdlWritingLevels
        : track === 'translate'
          ? asmTranslateLevels
          : asmWritingLevels;
    if (levels.length === 0) return;
    const currentId =
      domain === 'hdl'
        ? track === 'translate'
          ? selectedHdlTranslateLevelId
          : selectedHdlWritingLevelId
        : track === 'translate'
          ? selectedAsmTranslateLevelId
          : selectedAsmWritingLevelId;
    const idx = levels.findIndex((l) => l.id === currentId);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < levels.length) {
      const nextId = levels[nextIdx].id;
      if (domain === 'hdl') {
        if (track === 'translate') setSelectedHdlTranslateLevelId(nextId);
        else setSelectedHdlWritingLevelId(nextId);
      } else {
        if (track === 'translate') setSelectedAsmTranslateLevelId(nextId);
        else setSelectedAsmWritingLevelId(nextId);
      }
    }
  };

  const openLinkedLevel = (domain: 'hdl' | 'asm', levelId: string) => {
    if (domain === 'hdl') {
      const target = loadedPack?.hdl?.levels.find((l) => l.id === levelId);
      if (!target) return;
      if (getLevelTrack(target, hdlGroups) === 'translate') {
        setSelectedHdlTranslateLevelId(levelId);
        setHdlTranslateTab('code');
        setHdlStoryMode('translate');
      } else {
        setSelectedHdlWritingLevelId(levelId);
        setHdlStoryMode('writing');
      }
    } else {
      const target = loadedPack?.asm?.levels.find((l) => l.id === levelId);
      if (!target) return;
      if (getLevelTrack(target, asmGroups) === 'translate') {
        setSelectedAsmTranslateLevelId(levelId);
        setAsmTranslateTab('code');
        setAsmStoryMode('translate');
      } else {
        setSelectedAsmWritingLevelId(levelId);
        setAsmStoryMode('writing');
      }
    }
  };

  const hdlTranslateTotal = hdlTranslateLevels.length + hdlTranslateDrills.length;
  const hdlTranslateSolved =
    hdlTranslateLevels.filter((l) => hdlProgress[l.id]?.solved).length +
    hdlTranslateDrills.filter((d) => drillProgress[d.id]?.solved).length;

  const asmTranslateTotal = asmTranslateLevels.length + asmTranslateDrills.length;
  const asmTranslateSolved =
    asmTranslateLevels.filter((l) => asmProgress[l.id]?.solved).length +
    asmTranslateDrills.filter((d) => drillProgress[d.id]?.solved).length;

  const brandTitle =
    appMode === 'pack' && loadedPack?.ui.appTitleOverride
      ? loadedPack.ui.appTitleOverride
      : 'HackLab Studio';

  return (
    <div
      className="flex h-screen flex-col bg-slate-950 text-slate-100"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDraggingFiles(true);
      }}
      onDragOver={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        if (!isDraggingFiles) setIsDraggingFiles(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (e.relatedTarget === null || dragDepthRef.current === 0 || e.currentTarget === e.target) {
          clearFileDragOverlay();
        }
      }}
      onDrop={handleGlobalDrop}
    >
      {/* Top Navigation Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-sky-500 text-slate-950 shadow-sm">
              <Terminal className="h-4 w-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-sm leading-tight font-bold tracking-tight text-slate-100">
                {brandTitle}
              </div>
              <div className="text-[10px] text-slate-400">Unified HDL &amp; 16-Bit ASM IDE</div>
            </div>
          </div>

          {/* Primary Editor Switch: ALWAYS visible (HDL <-> ASM) */}
          <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setEditorDomain('hdl')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                editorDomain === 'hdl'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              HDL
            </button>
            <button
              type="button"
              onClick={() => setEditorDomain('asm')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                editorDomain === 'asm'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              ASM
            </button>
          </div>

          {/* Secondary Mode Switch: HIDDEN when no pack is loaded; reveals ONLY after importing a .dev pack */}
          {loadedPack && (
            <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setAppMode('workbench')}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  appMode === 'workbench'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Workbench
              </button>
              <button
                type="button"
                onClick={() => setAppMode('pack')}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  appMode === 'pack'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {loadedPack.ui.modeLabel}
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowHelp(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
            Cheatsheet
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Settings className="h-3.5 w-3.5 text-slate-300" />
            Settings
          </button>
        </div>
      </header>

      {/* Story Mode 3-Way Sub-Navigation: Writing | Trace | Translate (both HDL & ASM) */}
      {appMode === 'pack' && loadedPack && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-1.5 text-xs">
          {editorDomain === 'hdl' ? (
            <>
              <div className="flex rounded-lg border border-slate-700/90 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setHdlStoryMode('writing')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    hdlStoryMode === 'writing'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Writing
                </button>
                <button
                  type="button"
                  onClick={() => setHdlStoryMode('trace')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    hdlStoryMode === 'trace'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Trace
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono-code text-[10px] ${
                      hdlStoryMode === 'trace'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {hdlTraceDrills.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setHdlStoryMode('translate')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    hdlStoryMode === 'translate'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Translate
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono-code text-[10px] ${
                      hdlStoryMode === 'translate'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {hdlTranslateTotal}
                  </span>
                </button>
              </div>
              <div className="font-mono-code text-[11px] text-slate-400">
                {hdlStoryMode === 'trace'
                  ? `${hdlTraceDrills.filter((d) => drillProgress[d.id]?.solved).length}/${hdlTraceDrills.length} HDL trace drills solved`
                  : hdlStoryMode === 'translate'
                    ? `${hdlTranslateSolved}/${hdlTranslateTotal} HDL translation tasks solved`
                    : `${hdlWritingLevels.filter((l) => hdlProgress[l.id]?.solved).length}/${hdlWritingLevels.length} HDL writing levels solved`}
              </div>
            </>
          ) : (
            <>
              <div className="flex rounded-lg border border-slate-700/90 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setAsmStoryMode('writing')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    asmStoryMode === 'writing'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Writing
                </button>
                <button
                  type="button"
                  onClick={() => setAsmStoryMode('trace')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    asmStoryMode === 'trace'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Trace
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono-code text-[10px] ${
                      asmStoryMode === 'trace'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {asmTraceDrills.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAsmStoryMode('translate')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    asmStoryMode === 'translate'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Translate
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono-code text-[10px] ${
                      asmStoryMode === 'translate'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {asmTranslateTotal}
                  </span>
                </button>
              </div>
              <div className="font-mono-code text-[11px] text-slate-400">
                {asmStoryMode === 'trace'
                  ? `${asmTraceDrills.filter((d) => drillProgress[d.id]?.solved).length}/${asmTraceDrills.length} ASM trace drills solved`
                  : asmStoryMode === 'translate'
                    ? `${asmTranslateSolved}/${asmTranslateTotal} ASM translation tasks solved`
                    : `${asmWritingLevels.filter((l) => asmProgress[l.id]?.solved).length}/${asmWritingLevels.length} ASM writing levels solved`}
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Workspace */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {appMode === 'workbench' || !loadedPack ? (
          editorDomain === 'hdl' ? (
            <HdlWorkbench
              fontSize={settings.fontSize}
              numberFormat={settings.numberFormat}
              autocompleteEnabled={settings.hdlAutocompleteEnabled}
              showJumpToFail={settings.showJumpToFail}
              onChangeNumberFormat={(fmt) => setSettings((s) => ({ ...s, numberFormat: fmt }))}
              externalDrops={hdlDrops}
              onConsumeExternalDrops={() => setHdlDrops([])}
              demoTrigger={hdlDemoTrigger}
            />
          ) : (
            <AsmWorkbench
              fontSize={settings.fontSize}
              numberFormat={settings.numberFormat}
              autocompleteEnabled={settings.asmAutocompleteEnabled}
              onChangeNumberFormat={(fmt) => setSettings((s) => ({ ...s, numberFormat: fmt }))}
              externalDrops={asmDrops}
              onConsumeExternalDrops={() => setAsmDrops([])}
              demoTrigger={asmDemoTrigger}
            />
          )
        ) : editorDomain === 'hdl' ? (
          hdlStoryMode === 'trace' ? (
            <DrillWorkspace
              domain="hdl"
              mode="trace"
              pack={loadedPack}
              drills={hdlTraceDrills}
              drillProgress={drillProgress}
              onSaveDrillProgress={handleSaveDrillProgress}
              onOpenWritingLevel={(levelId) => openLinkedLevel('hdl', levelId)}
            />
          ) : hdlStoryMode === 'translate' ? (
            <div className="flex h-full min-h-0 flex-col">
              {hdlTranslateLevels.length > 0 && hdlTranslateDrills.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/40 px-4 py-1.5 text-xs">
                  <div className="flex rounded-md border border-slate-700/80 bg-slate-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => setHdlTranslateTab('code')}
                      className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                        effectiveHdlTranslateTab === 'code'
                          ? 'bg-emerald-600/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Code2 className="h-3 w-3" />
                      Code Translation ({hdlTranslateLevels.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHdlTranslateTab('drills')}
                      className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                        effectiveHdlTranslateTab === 'drills'
                          ? 'bg-emerald-600/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <ClipboardCheck className="h-3 w-3" />
                      Reverse &amp; Quick Drills ({hdlTranslateDrills.length})
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {effectiveHdlTranslateTab === 'code'
                      ? 'Build full HDL / Schematic solutions from specs & Boolean formulas'
                      : 'Practice HDL → Boolean formulas, bus slices, and equivalent implementations'}
                  </span>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-hidden">
                {effectiveHdlTranslateTab === 'code' && hdlTranslateLevels.length > 0 ? (
                  activeHdlTranslateLevel ? (
                    <StoryHdlWorkspace
                      pack={loadedPack}
                      level={activeHdlTranslateLevel}
                      progress={hdlProgress[activeHdlTranslateLevel.id]}
                      fontSize={settings.fontSize}
                      numberFormat={settings.numberFormat}
                      autocompleteEnabled={settings.hdlAutocompleteEnabled}
                      showJumpToFail={settings.showJumpToFail}
                      onChangeNumberFormat={(fmt) =>
                        setSettings((s) => ({ ...s, numberFormat: fmt }))
                      }
                      onSaveProgress={(id, next) => handleSaveProgress('hdl', id, next)}
                      onBack={() => setSelectedHdlTranslateLevelId(null)}
                      onNavigateLevel={(d) => navigatePackLevel('hdl', 'translate', d)}
                    />
                  ) : (
                    <StoryLevelSelect
                      domain="hdl"
                      track="translate"
                      pack={loadedPack}
                      progress={hdlProgress}
                      progressiveLock={false}
                      onToggleProgressiveLock={(v) =>
                        setSettings((s) => ({ ...s, progressiveLock: v }))
                      }
                      onSelectLevel={(id) => setSelectedHdlTranslateLevelId(id)}
                    />
                  )
                ) : (
                  <DrillWorkspace
                    domain="hdl"
                    mode="translate"
                    pack={loadedPack}
                    drills={hdlTranslateDrills}
                    drillProgress={drillProgress}
                    onSaveDrillProgress={handleSaveDrillProgress}
                    onOpenWritingLevel={(levelId) => openLinkedLevel('hdl', levelId)}
                  />
                )}
              </div>
            </div>
          ) : activeHdlWritingLevel ? (
            <StoryHdlWorkspace
              pack={loadedPack}
              level={activeHdlWritingLevel}
              progress={hdlProgress[activeHdlWritingLevel.id]}
              fontSize={settings.fontSize}
              numberFormat={settings.numberFormat}
              autocompleteEnabled={settings.hdlAutocompleteEnabled}
              showJumpToFail={settings.showJumpToFail}
              onChangeNumberFormat={(fmt) => setSettings((s) => ({ ...s, numberFormat: fmt }))}
              onSaveProgress={(id, next) => handleSaveProgress('hdl', id, next)}
              onBack={() => setSelectedHdlWritingLevelId(null)}
              onNavigateLevel={(d) => navigatePackLevel('hdl', 'writing', d)}
            />
          ) : (
            <StoryLevelSelect
              domain="hdl"
              track="writing"
              pack={loadedPack}
              progress={hdlProgress}
              progressiveLock={settings.progressiveLock}
              onToggleProgressiveLock={(v) => setSettings((s) => ({ ...s, progressiveLock: v }))}
              onSelectLevel={(id) => setSelectedHdlWritingLevelId(id)}
            />
          )
        ) : asmStoryMode === 'trace' ? (
          <DrillWorkspace
            domain="asm"
            mode="trace"
            pack={loadedPack}
            drills={asmTraceDrills}
            drillProgress={drillProgress}
            onSaveDrillProgress={handleSaveDrillProgress}
            onOpenWritingLevel={(levelId) => openLinkedLevel('asm', levelId)}
          />
        ) : asmStoryMode === 'translate' ? (
          <div className="flex h-full min-h-0 flex-col">
            {asmTranslateLevels.length > 0 && asmTranslateDrills.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/40 px-4 py-1.5 text-xs">
                <div className="flex rounded-md border border-slate-700/80 bg-slate-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => setAsmTranslateTab('code')}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                      effectiveAsmTranslateTab === 'code'
                        ? 'bg-sky-600/90 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Code2 className="h-3 w-3" />
                    Pseudocode → ASM ({asmTranslateLevels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAsmTranslateTab('drills')}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                      effectiveAsmTranslateTab === 'drills'
                        ? 'bg-sky-600/90 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ClipboardCheck className="h-3 w-3" />
                    Reverse &amp; Quick Drills ({asmTranslateDrills.length})
                  </button>
                </div>
                <span className="text-[11px] text-slate-400">
                  {effectiveAsmTranslateTab === 'code'
                    ? 'Translate full pseudocode algorithms into tested Hack Assembly'
                    : 'Practice ASM → pseudocode recognition, fill-in-the-blank instructions, and pointer idioms'}
                </span>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-hidden">
              {effectiveAsmTranslateTab === 'code' && asmTranslateLevels.length > 0 ? (
                activeAsmTranslateLevel ? (
                  <StoryAsmWorkspace
                    pack={loadedPack}
                    level={activeAsmTranslateLevel}
                    progress={asmProgress[activeAsmTranslateLevel.id]}
                    fontSize={settings.fontSize}
                    numberFormat={settings.numberFormat}
                    autocompleteEnabled={settings.asmAutocompleteEnabled}
                    onChangeNumberFormat={(fmt) =>
                      setSettings((s) => ({ ...s, numberFormat: fmt }))
                    }
                    onSaveProgress={(id, next) => handleSaveProgress('asm', id, next)}
                    onBack={() => setSelectedAsmTranslateLevelId(null)}
                    onNavigateLevel={(d) => navigatePackLevel('asm', 'translate', d)}
                  />
                ) : (
                  <StoryLevelSelect
                    domain="asm"
                    track="translate"
                    pack={loadedPack}
                    progress={asmProgress}
                    progressiveLock={false}
                    onToggleProgressiveLock={(v) =>
                      setSettings((s) => ({ ...s, progressiveLock: v }))
                    }
                    onSelectLevel={(id) => setSelectedAsmTranslateLevelId(id)}
                  />
                )
              ) : (
                <DrillWorkspace
                  domain="asm"
                  mode="translate"
                  pack={loadedPack}
                  drills={asmTranslateDrills}
                  drillProgress={drillProgress}
                  onSaveDrillProgress={handleSaveDrillProgress}
                  onOpenWritingLevel={(levelId) => openLinkedLevel('asm', levelId)}
                />
              )}
            </div>
          </div>
        ) : activeAsmWritingLevel ? (
          <StoryAsmWorkspace
            pack={loadedPack}
            level={activeAsmWritingLevel}
            progress={asmProgress[activeAsmWritingLevel.id]}
            fontSize={settings.fontSize}
            numberFormat={settings.numberFormat}
            autocompleteEnabled={settings.asmAutocompleteEnabled}
            onChangeNumberFormat={(fmt) => setSettings((s) => ({ ...s, numberFormat: fmt }))}
            onSaveProgress={(id, next) => handleSaveProgress('asm', id, next)}
            onBack={() => setSelectedAsmWritingLevelId(null)}
            onNavigateLevel={(d) => navigatePackLevel('asm', 'writing', d)}
          />
        ) : (
          <StoryLevelSelect
            domain="asm"
            track="writing"
            pack={loadedPack}
            progress={asmProgress}
            progressiveLock={settings.progressiveLock}
            onToggleProgressiveLock={(v) => setSettings((s) => ({ ...s, progressiveLock: v }))}
            onSelectLevel={(id) => setSelectedAsmWritingLevelId(id)}
          />
        )}

        {/* Drag-and-Drop Overlay (files only; click or Esc dismisses immediately) */}
        {isDraggingFiles && (
          <div
            onClick={clearFileDragOverlay}
            className="absolute inset-0 z-40 flex cursor-pointer items-center justify-center border-2 border-dashed border-emerald-400 bg-slate-950/85 backdrop-blur-xs"
          >
            <div className="pointer-events-none rounded-xl border border-emerald-500/40 bg-slate-900 px-6 py-4 text-center shadow-2xl">
              <div className="text-sm font-bold text-emerald-300">Drop Files to Load</div>
              <div className="mt-1 text-xs text-slate-400">
                Supports .hdl, .asm, .tst, .cmp, .hacktest, .hdltest, .json, and .hack
              </div>
              <div className="mt-2 text-[10px] text-slate-500">
                Click anywhere or press Esc to dismiss
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Neutral Footer Disclaimer */}
      <footer className="border-t border-slate-800/90 bg-slate-950 px-4 py-1.5 text-center text-[11px] text-slate-500">
        Independent open-source educational hardware description &amp; 16-bit assembly simulator and automated test runner.
      </footer>

      {showHelp && (
        <HelpModal
          initialTab={editorDomain}
          onClose={() => setShowHelp(false)}
          onLoadVanillaHdlDemo={() => {
            setEditorDomain('hdl');
            setAppMode('workbench');
            setHdlDemoTrigger((t) => t + 1);
          }}
          onLoadVanillaAsmDemo={() => {
            setEditorDomain('asm');
            setAppMode('workbench');
            setAsmDemoTrigger((t) => t + 1);
          }}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          onUpdateSettings={setSettings}
          loadedPack={loadedPack}
          onImportPackFile={handleImportPackFile}
          onRemovePack={handleRemovePack}
          packError={packError}
          packNotice={packNotice}
          savedProgressCount={
            Object.keys(hdlProgress).length +
            Object.keys(asmProgress).length +
            Object.keys(drillProgress).length
          }
          onExportProgress={handleExportProgress}
          onImportProgressFile={handleImportProgressFile}
          progressError={progressError}
          progressNotice={progressNotice}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}

export default App;
