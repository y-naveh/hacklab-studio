import { Download, HardDriveDownload, Package, Settings, Trash2, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  getDrillMode,
  getLevelTrack,
  HackLabDevPack,
} from '../../core/devPack/schema';
import { NumberFormat } from '../../core/hdl/types';

export interface StudioSettings {
  fontSize: number;
  numberFormat: NumberFormat;
  progressiveLock: boolean;
  hdlAutocompleteEnabled: boolean;
  asmAutocompleteEnabled: boolean;
  showJumpToFail: boolean;
}

interface SettingsModalProps {
  settings: StudioSettings;
  onUpdateSettings: (next: StudioSettings) => void;
  loadedPack: HackLabDevPack | null;
  onImportPackFile: (file: File) => Promise<void>;
  onRemovePack: (clearProgress: boolean) => Promise<void>;
  packError: string | null;
  packNotice: string | null;
  savedProgressCount: number;
  onExportProgress: () => Promise<void>;
  onImportProgressFile: (file: File, mode: 'merge' | 'replace') => Promise<void>;
  progressError: string | null;
  progressNotice: string | null;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  onUpdateSettings,
  loadedPack,
  onImportPackFile,
  onRemovePack,
  packError,
  packNotice,
  savedProgressCount,
  onExportProgress,
  onImportProgressFile,
  progressError,
  progressNotice,
  onClose,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const progressInputRef = useRef<HTMLInputElement | null>(null);
  const [clearProgressOnRemove, setClearProgressOnRemove] = useState(false);
  const [progressImportMode, setProgressImportMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      await onImportPackFile(file);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleProgressFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      await onImportProgressFile(file, progressImportMode);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleExportProgressClick = async () => {
    setBusy(true);
    try {
      await onExportProgress();
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      await onRemovePack(clearProgressOnRemove);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-100">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5 text-sm">
          {/* Editor Preferences */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
              Editor Preferences
            </h3>

            <div className="flex items-center justify-between">
              <label className="text-slate-200">Editor Font Size</label>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={11}
                  max={18}
                  value={settings.fontSize}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, fontSize: Number(e.target.value) })
                  }
                  className="accent-emerald-500"
                />
                <span className="w-10 text-right font-mono-code text-xs text-slate-300">
                  {settings.fontSize}px
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <label className="text-slate-200">Default Number Format</label>
              <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
                {(['dec', 'hex', 'bin'] as NumberFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, numberFormat: fmt })}
                    className={`rounded-md px-2.5 py-1 font-mono-code uppercase transition ${
                      settings.numberFormat === fmt
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="text-xs font-medium text-slate-200">HDL Autocomplete</div>
                  <div className="text-[11px] text-slate-400">
                    Suggest chip names, pinouts, and part snippets while typing HDL
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.hdlAutocompleteEnabled}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      hdlAutocompleteEnabled: e.target.checked,
                    })
                  }
                  className="h-4 w-4 shrink-0 accent-emerald-500"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="text-xs font-medium text-slate-200">ASM Autocomplete</div>
                  <div className="text-[11px] text-slate-400">
                    Suggest file <code className="font-mono-code">(LABEL)</code>s &amp; variables after{' '}
                    <code className="font-mono-code">@</code>, and jumps after{' '}
                    <code className="font-mono-code">;</code>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.asmAutocompleteEnabled}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      asmAutocompleteEnabled: e.target.checked,
                    })
                  }
                  className="h-4 w-4 shrink-0 accent-sky-500"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    HDL Jump to Fail &amp; Auto-Pause
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Show the Jump to Fail button in Live Sim / Sandbox and pause playback on failing steps
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showJumpToFail}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      showJumpToFail: e.target.checked,
                    })
                  }
                  className="h-4 w-4 shrink-0 accent-rose-500"
                />
              </label>
            </div>
          </section>

          {/* Local External Pack Import (IndexedDB Only) */}
          <section className="space-y-3 border-t border-slate-800 pt-4">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-slate-400" />
              <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                External Curriculum Pack (.dev)
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Imported packs are stored locally in your browser&apos;s IndexedDB with zero network
              uploads.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".dev,.json"
              onChange={handleFileChange}
              className="hidden"
            />

            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-emerald-500/60 hover:bg-slate-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              Import Pack (.dev)
            </button>

            {packError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {packError}
              </div>
            )}
            {packNotice && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                {packNotice}
              </div>
            )}

            {loadedPack && (() => {
              const hdlGroups = loadedPack.hdl?.groups ?? [];
              const asmGroups = loadedPack.asm?.groups ?? [];
              const hdlLevels = loadedPack.hdl?.levels ?? [];
              const asmLevels = loadedPack.asm?.levels ?? [];
              const hdlDrills = loadedPack.hdlDrills ?? [];
              const asmDrills = loadedPack.asmDrills ?? [];

              const hdlWriting = hdlLevels.filter((l) => getLevelTrack(l, hdlGroups) !== 'translate').length;
              const hdlTranslateCode = hdlLevels.filter((l) => getLevelTrack(l, hdlGroups) === 'translate').length;
              const hdlTraceDrills = hdlDrills.filter((d) => getDrillMode(d) === 'trace').length;
              const hdlQuickDrills = hdlDrills.filter((d) => getDrillMode(d) === 'translate').length;

              const asmWriting = asmLevels.filter((l) => getLevelTrack(l, asmGroups) !== 'translate').length;
              const asmTranslateCode = asmLevels.filter((l) => getLevelTrack(l, asmGroups) === 'translate').length;
              const asmTraceDrills = asmDrills.filter((d) => getDrillMode(d) === 'trace').length;
              const asmQuickDrills = asmDrills.filter((d) => getDrillMode(d) === 'translate').length;

              return (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">{loadedPack.ui.modeLabel}</span>
                  <span className="font-mono-code text-slate-400">{loadedPack.packId}</span>
                </div>
                <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                  <div className="space-y-1 rounded border border-slate-800/90 bg-slate-900/50 px-2.5 py-2">
                    <div className="font-semibold text-emerald-300">HDL Content</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-slate-400">
                      <span>Writing: <strong className="text-slate-200">{hdlWriting}</strong></span>
                      <span>Translate Code: <strong className="text-slate-200">{hdlTranslateCode}</strong></span>
                      <span>Trace Drills: <strong className="text-slate-200">{hdlTraceDrills}</strong></span>
                      <span>Quick Drills: <strong className="text-slate-200">{hdlQuickDrills}</strong></span>
                    </div>
                  </div>
                  <div className="space-y-1 rounded border border-slate-800/90 bg-slate-900/50 px-2.5 py-2">
                    <div className="font-semibold text-sky-300">ASM Content</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-slate-400">
                      <span>Writing: <strong className="text-slate-200">{asmWriting}</strong></span>
                      <span>Translate Code: <strong className="text-slate-200">{asmTranslateCode}</strong></span>
                      <span>Trace Drills: <strong className="text-slate-200">{asmTraceDrills}</strong></span>
                      <span>Quick Drills: <strong className="text-slate-200">{asmQuickDrills}</strong></span>
                    </div>
                  </div>
                </div>

                {loadedPack.ui.allowCampaignLockToggle && (
                  <label className="flex cursor-pointer items-center justify-between rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
                    <span className="text-slate-200">Progressive Unlock Mode</span>
                    <input
                      type="checkbox"
                      checked={settings.progressiveLock}
                      onChange={(e) =>
                        onUpdateSettings({ ...settings, progressiveLock: e.target.checked })
                      }
                      className="h-4 w-4 accent-emerald-500"
                    />
                  </label>
                )}

                <div className="space-y-2 border-t border-slate-800 pt-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
                    <input
                      type="checkbox"
                      checked={clearProgressOnRemove}
                      onChange={(e) => setClearProgressOnRemove(e.target.checked)}
                      className="accent-rose-500"
                    />
                    Also clear saved progress when removing pack
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRemove}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove Loaded Pack
                  </button>
                </div>
              </div>
              );
            })()}
          </section>

          {/* Local Progress Backup & Restore (JSON) */}
          <section className="space-y-3 border-t border-slate-800 pt-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDriveDownload className="h-4 w-4 text-slate-400" />
                <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                  Progress Backup (JSON)
                </h3>
              </div>
              <span className="font-mono-code text-[11px] text-slate-400">
                {savedProgressCount} saved entr{savedProgressCount === 1 ? 'y' : 'ies'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Export or restore your locally stored solutions, medals, and scores as a portable JSON file.
            </p>

            <input
              ref={progressInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleProgressFileChange}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleExportProgressClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:border-sky-500/60 hover:bg-slate-700 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-sky-400" />
                Export Progress (.json)
              </button>

              <div className="flex items-center gap-1.5">
                <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setProgressImportMode('merge')}
                    className={`rounded-md px-2 py-1 font-medium transition ${
                      progressImportMode === 'merge'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Merge
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgressImportMode('replace')}
                    className={`rounded-md px-2 py-1 font-medium transition ${
                      progressImportMode === 'replace'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Replace
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => progressInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:border-emerald-500/60 hover:bg-slate-700 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-emerald-400" />
                  Import Progress (.json)
                </button>
              </div>
            </div>

            {progressError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {progressError}
              </div>
            )}
            {progressNotice && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                {progressNotice}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
