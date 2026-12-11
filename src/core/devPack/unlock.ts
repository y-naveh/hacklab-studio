import { PackGroup, StoryTrack } from './schema';
import { StoredLevelProgress } from './storage';

export interface UnlockableLevel {
  id: string;
  number: number;
  groupId: string;
  badge: string;
  sectionLabel?: string;
  unlockedByDefault?: boolean;
  track?: StoryTrack;
}

export interface UnlockStatus {
  unlocked: boolean;
  reason?: string;
}

/**
 * Dynamic progressive unlock engine driven strictly by pack groups & levels.
 * - When progressiveLock === false (default Free Play): every level is unlocked.
 * - When progressiveLock === true:
 *   - First group is unlocked; subsequent group unlocks once the previous group meets
 *     its unlock threshold (all Core levels if unlockRequireCore, plus unlockMinRatio).
 *   - Within an unlocked group, the first level is unlocked and solving level i unlocks i+1.
 */
export function isGroupUnlocked(
  groupId: string,
  groups: PackGroup[],
  levels: UnlockableLevel[],
  progress: Record<string, StoredLevelProgress>,
  progressiveLock: boolean
): UnlockStatus {
  if (!progressiveLock) return { unlocked: true };
  const idx = groups.findIndex((g) => g.id === groupId);
  if (idx <= 0) return { unlocked: true };
  if (groups[idx]?.unlockedByDefault || groups[idx]?.track === 'translate') return { unlocked: true };

  for (let i = 0; i < idx; i++) {
    const prevGroup = groups[i];
    if (prevGroup.unlockedByDefault || prevGroup.track === 'translate') continue;
    const prevLevels = levels.filter((l) => l.groupId === prevGroup.id);
    if (prevLevels.length === 0) continue;

    if (prevGroup.unlockRequireCore) {
      const coreLevels = prevLevels.filter(
        (l) => l.badge.toLowerCase() === 'core' || l.sectionLabel?.toLowerCase() === 'core'
      );
      const otherLevels = prevLevels.filter((l) => !coreLevels.includes(l));
      const allCoreSolved = coreLevels.every((l) => progress[l.id]?.solved);
      const minRatio = prevGroup.unlockMinRatio ?? 0.6;
      const neededOther = Math.ceil(otherLevels.length * minRatio);
      const solvedOther = otherLevels.filter((l) => progress[l.id]?.solved).length;

      if (!allCoreSolved || solvedOther < neededOther) {
        const missingCore = coreLevels.filter((l) => !progress[l.id]?.solved).length;
        const parts: string[] = [];
        if (missingCore > 0) parts.push(`${missingCore} Core`);
        if (solvedOther < neededOther) {
          parts.push(`${neededOther - solvedOther} more challenge(s)`);
        }
        return {
          unlocked: false,
          reason: `Complete ${parts.join(' and ')} in ${prevGroup.title}`,
        };
      }
    } else {
      const minRatio = prevGroup.unlockMinRatio ?? 0.7;
      const needed = Math.ceil(prevLevels.length * minRatio);
      const solvedCount = prevLevels.filter((l) => progress[l.id]?.solved).length;
      if (solvedCount < needed) {
        return {
          unlocked: false,
          reason: `Solve ${needed - solvedCount} more in ${prevGroup.title} (${solvedCount}/${needed})`,
        };
      }
    }
  }

  return { unlocked: true };
}

export function isPackLevelUnlocked(
  level: UnlockableLevel,
  groups: PackGroup[],
  levels: UnlockableLevel[],
  progress: Record<string, StoredLevelProgress>,
  progressiveLock: boolean
): UnlockStatus {
  if (!progressiveLock) return { unlocked: true };
  if (level.unlockedByDefault || level.track === 'translate') return { unlocked: true };

  const parentGroup = groups.find((g) => g.id === level.groupId);
  if (parentGroup?.unlockedByDefault || parentGroup?.track === 'translate') return { unlocked: true };

  const grpStatus = isGroupUnlocked(level.groupId, groups, levels, progress, progressiveLock);
  if (!grpStatus.unlocked) return grpStatus;

  const groupLevels = levels
    .filter((l) => l.groupId === level.groupId)
    .sort((a, b) => a.number - b.number);
  const idx = groupLevels.findIndex((l) => l.id === level.id);
  if (idx <= 0) return { unlocked: true };

  const prev = groupLevels[idx - 1];
  if (progress[prev.id]?.solved) return { unlocked: true };
  return {
    unlocked: false,
    reason: `Solve #${String(prev.number).padStart(2, '0')} first`,
  };
}
