import { Award } from 'lucide-react';
import { PackMedalDef, PackMedalResult } from '../../core/devPack/schema';

interface MedalBadgeProps {
  medal: PackMedalResult;
  medals?: PackMedalDef[];
  score?: number;
  compact?: boolean;
}

const MEDAL_STYLES: Record<PackMedalResult, string> = {
  none: 'border-slate-700 bg-slate-800/60 text-slate-400',
  bronze: 'border-amber-700/60 bg-amber-900/30 text-amber-300',
  silver: 'border-slate-400/50 bg-slate-500/20 text-slate-200',
  gold: 'border-yellow-400/60 bg-yellow-500/20 text-yellow-200',
  master: 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200 shadow-sm shadow-emerald-500/20',
};

export function MedalBadge({ medal, medals, score, compact = false }: MedalBadgeProps) {
  const label =
    medal === 'none'
      ? 'Unranked'
      : medals?.find((m) => m.id === medal)?.label ??
        medal.charAt(0).toUpperCase() + medal.slice(1);

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border font-medium ${MEDAL_STYLES[medal]} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs'
      }`}
    >
      <Award className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      <span>{label}</span>
      {score !== undefined && score > 0 && <span className="opacity-80">({score})</span>}
    </span>
  );
}
