import { Package, Settings, Trash2, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { HackLabDevPack } from '../../core/devPack/schema';
import { NumberFormat } from '../../core/hdl/types';

export interface StudioSettings {
  fontSize: number;
  numberFormat: NumberFormat;
  progressiveLock: boolean;
}

interface SettingsModalProps {
  settings: StudioSettings;
  onUpdateSettings: (next: StudioSettings) => void;
  loadedPack: HackLabDevPack | null;
  onImportPackFile: (file: File) => Promise<void>;
  onRemovePack: (clearProgress: boolean) => Promise<void>;
  packError: string | null;
  packNotice: string | null;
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
  onClose,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [clearProgressOnRemove, setClearProgressOnRemove] = useState(false);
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
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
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

        <div className="space-y-5 p-5 text-sm">
          {/* Editor Preferences */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
              Editor &amp; Display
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

            {loadedPack && (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">{loadedPack.ui.modeLabel}</span>
                  <span className="font-mono-code text-slate-400">{loadedPack.packId}</span>
                </div>
                <div className="flex gap-3 text-xs text-slate-400">
                  <span>HDL Levels: {loadedPack.hdl?.levels.length ?? 0}</span>
                  <span>ASM Levels: {loadedPack.asm?.levels.length ?? 0}</span>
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
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
