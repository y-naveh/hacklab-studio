import { Archive, CheckCircle2, Lock, Search, Unlock, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildGroupExportZip, triggerBlobDownload } from '../../core/devPack/exportZip';
import {
  getLevelTrack,
  HackLabDevPack,
  PackGroup,
  SerializedAsmLevel,
  SerializedHdlLevel,
  StoryTrack,
} from '../../core/devPack/schema';
import { StoredLevelProgress } from '../../core/devPack/storage';
import { isGroupUnlocked, isPackLevelUnlocked } from '../../core/devPack/unlock';
import { MedalBadge } from '../shared/MedalBadge';

interface StoryLevelSelectProps {
  domain: 'hdl' | 'asm';
  pack: HackLabDevPack;
  progress: Record<string, StoredLevelProgress>;
  progressiveLock: boolean;
  onToggleProgressiveLock: (next: boolean) => void;
  onSelectLevel: (levelId: string) => void;
  track?: StoryTrack;
}

const ACCENT_MAP: Record<string, { border: string; badge: string; bar: string; heading: string }> = {
  emerald: {
    border: 'border-emerald-500/35 hover:border-emerald-400/70',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    bar: 'bg-emerald-500',
    heading: 'text-emerald-300',
  },
  cyan: {
    border: 'border-cyan-500/35 hover:border-cyan-400/70',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
    bar: 'bg-cyan-500',
    heading: 'text-cyan-300',
  },
  sky: {
    border: 'border-sky-500/35 hover:border-sky-400/70',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
    bar: 'bg-sky-500',
    heading: 'text-sky-300',
  },
  blue: {
    border: 'border-blue-500/35 hover:border-blue-400/70',
    badge: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
    bar: 'bg-blue-500',
    heading: 'text-blue-300',
  },
  amber: {
    border: 'border-amber-500/35 hover:border-amber-400/70',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    bar: 'bg-amber-500',
    heading: 'text-amber-300',
  },
  violet: {
    border: 'border-violet-500/35 hover:border-violet-400/70',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
    bar: 'bg-violet-500',
    heading: 'text-violet-300',
  },
  purple: {
    border: 'border-purple-500/35 hover:border-purple-400/70',
    badge: 'bg-purple-500/15 text-purple-300 border-purple-500/40',
    bar: 'bg-purple-500',
    heading: 'text-purple-300',
  },
  rose: {
    border: 'border-rose-500/35 hover:border-rose-400/70',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    bar: 'bg-rose-500',
    heading: 'text-rose-300',
  },
  slate: {
    border: 'border-slate-500/35 hover:border-slate-300/70',
    badge: 'bg-slate-400/15 text-slate-200 border-slate-400/40',
    bar: 'bg-slate-300',
    heading: 'text-slate-200',
  },
};

export function StoryLevelSelect({
  domain,
  pack,
  progress,
  progressiveLock,
  onToggleProgressiveLock,
  onSelectLevel,
  track = 'writing',
}: StoryLevelSelectProps) {
  const [exportingGroupId, setExportingGroupId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const section = domain === 'hdl' ? pack.hdl : pack.asm;
  const allGroups: PackGroup[] = section?.groups ?? [];
  const allLevels: Array<SerializedHdlLevel | SerializedAsmLevel> = section?.levels ?? [];

  const trackLevels = useMemo(
    () => allLevels.filter((l) => getLevelTrack(l, allGroups) === track),
    [allLevels, allGroups, track]
  );

  const trackGroups = useMemo(() => {
    const groupIdsWithLevels = new Set(trackLevels.map((l) => l.groupId));
    return allGroups.filter((g) => groupIdsWithLevels.has(g.id));
  }, [allGroups, trackLevels]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleLevels = useMemo(() => {
    if (!normalizedQuery) return trackLevels;
    return trackLevels.filter((lvl) => {
      const hay = [
        String(lvl.number),
        `#${String(lvl.number).padStart(2, '0')}`,
        lvl.title,
        lvl.badge,
        lvl.description,
        'chipName' in lvl ? lvl.chipName : '',
        'summary' in lvl && lvl.summary ? lvl.summary : '',
        'subtitle' in lvl && lvl.subtitle ? lvl.subtitle : '',
        'tags' in lvl && lvl.tags ? lvl.tags.join(' ') : '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [trackLevels, normalizedQuery]);

  if (!section || trackLevels.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-slate-400">
        {track === 'translate' ? (
          <span>
            The loaded pack does not include {domain.toUpperCase()} code translation levels yet.
            Import an updated <code className="mx-1 font-mono-code text-slate-200">.dev</code> pack
            in Settings to add them.
          </span>
        ) : (
          <span>
            The loaded pack does not include {domain.toUpperCase()} levels. Import an additional{' '}
            <code className="mx-1 font-mono-code text-slate-200">.dev</code> pack in Settings to add
            them.
          </span>
        )}
      </div>
    );
  }

  const totalSolved = trackLevels.filter((l) => progress[l.id]?.solved).length;
  const solvedPct = Math.round((totalSolved / Math.max(1, trackLevels.length)) * 100);
  const effectiveLock = track === 'translate' ? false : progressiveLock;

  const headerTitle =
    track === 'translate'
      ? domain === 'asm'
        ? 'Pseudocode → Hack Assembly Translation'
        : 'Spec & Boolean → HDL Translation'
      : allLevels.length === trackLevels.length
        ? section.tabLabel || `${pack.ui.modeLabel} — ${domain.toUpperCase()}`
        : `${pack.ui.modeLabel} — ${domain.toUpperCase()} Writing (${trackLevels.length} Levels)`;

  const handleGroupExport = async (group: PackGroup) => {
    setExportingGroupId(group.id);
    try {
      const res = await buildGroupExportZip(
        group,
        allLevels,
        progress,
        domain === 'hdl' ? '.hdl' : '.asm'
      );
      triggerBlobDownload(res.blob, res.zipFilename);
      setExportNotice(
        `Exported ${res.zipFilename} (${res.fileCount} files, ${res.solvedCount} solved).`
      );
    } finally {
      setExportingGroupId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-950 p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header Summary */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div>
            <h1 className="text-lg font-bold text-slate-100">{headerTitle}</h1>
            <p className="text-xs text-slate-400">
              {totalSolved} / {trackLevels.length}{' '}
              {track === 'translate' ? 'translation challenges' : 'levels'} solved ({solvedPct}%)
              {track === 'translate' ? ' · All challenges unlocked for direct practice' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search challenges..."
                className="w-44 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-7 pl-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none sm:w-56"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {track !== 'translate' && pack.ui.allowCampaignLockToggle && (
              <button
                type="button"
                onClick={() => onToggleProgressiveLock(!progressiveLock)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  progressiveLock
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                {progressiveLock ? (
                  <>
                    <Lock className="h-3.5 w-3.5" /> Progressive Unlock: ON
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" /> Free Play (All Unlocked)
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {exportNotice && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
            {exportNotice}
          </div>
        )}

        {visibleLevels.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
            No challenges match &ldquo;{searchQuery}&rdquo;.
          </div>
        )}

        {/* Dynamic Pack Groups */}
        {trackGroups.map((group) => {
          const allGroupLevels = trackLevels
            .filter((l) => l.groupId === group.id)
            .sort((a, b) => a.number - b.number);
          const groupLevels = visibleLevels
            .filter((l) => l.groupId === group.id)
            .sort((a, b) => a.number - b.number);
          if (groupLevels.length === 0) return null;

          const groupSolved = allGroupLevels.filter((l) => progress[l.id]?.solved).length;
          const grpUnlock = isGroupUnlocked(
            group.id,
            trackGroups,
            trackLevels,
            progress,
            effectiveLock
          );
          const style = ACCENT_MAP[group.color ?? 'emerald'] ?? ACCENT_MAP.emerald;

          return (
            <section
              key={group.id}
              className="space-y-3 rounded-xl border border-slate-800/90 bg-slate-900/40 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className={`text-sm font-bold ${style.heading}`}>{group.title}</h2>
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono-code text-[11px] text-slate-300">
                      {groupSolved}/{allGroupLevels.length}
                    </span>
                    {!grpUnlock.unlocked && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-400">
                        <Lock className="h-3 w-3" /> {grpUnlock.reason}
                      </span>
                    )}
                  </div>
                  {group.subtitle && (
                    <p className="mt-0.5 text-xs text-slate-400">{group.subtitle}</p>
                  )}
                </div>

                {group.exportZipLabel && group.exportLevelIds && group.exportLevelIds.length > 0 && (
                  <button
                    type="button"
                    disabled={exportingGroupId === group.id}
                    onClick={() => handleGroupExport(group)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-emerald-500/60 hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Archive className="h-3.5 w-3.5 text-emerald-400" />
                    {group.exportZipLabel}
                  </button>
                )}
              </div>

              <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${style.bar}`}
                  style={{
                    width: `${Math.round((groupSolved / Math.max(1, allGroupLevels.length)) * 100)}%`,
                  }}
                />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {groupLevels.map((lvl) => {
                  const prog = progress[lvl.id];
                  const unlock = isPackLevelUnlocked(
                    lvl,
                    trackGroups,
                    trackLevels,
                    progress,
                    effectiveLock
                  );
                  const subtitle =
                    'summary' in lvl && lvl.summary
                      ? lvl.summary
                      : 'subtitle' in lvl && lvl.subtitle
                        ? lvl.subtitle
                        : lvl.description;

                  return (
                    <button
                      key={lvl.id}
                      type="button"
                      disabled={!unlock.unlocked}
                      onClick={() => onSelectLevel(lvl.id)}
                      className={`flex flex-col justify-between rounded-lg border bg-slate-900/80 p-3 text-left transition ${
                        unlock.unlocked
                          ? `${style.border} cursor-pointer hover:bg-slate-900`
                          : 'cursor-not-allowed border-slate-800/70 opacity-55'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono-code text-xs font-bold text-slate-500">
                              #{String(lvl.number).padStart(2, '0')}
                            </span>
                            <span className="truncate text-xs font-semibold text-slate-100">
                              {lvl.title}
                            </span>
                          </div>
                          {!unlock.unlocked ? (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          ) : prog?.solved ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : null}
                        </div>

                        <p className="line-clamp-2 text-[11px] text-slate-400">{subtitle}</p>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${style.badge}`}
                        >
                          {lvl.badge}
                        </span>

                        {prog?.solved ? (
                          <MedalBadge
                            medal={prog.medal}
                            medals={pack.ui.medals}
                            score={prog.bestScore}
                            compact
                          />
                        ) : !unlock.unlocked && unlock.reason ? (
                          <span className="truncate text-[10px] text-slate-500">
                            {unlock.reason}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500">Not solved</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
