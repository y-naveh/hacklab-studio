import { RamMap, ScreenExpectation, TestStep } from '../asm/testParser';
import { isStandardChipName } from '../hdl/standardChips';
import { HdlTestStep, PinDef, RomPreset, StandardChipName } from '../hdl/types';

export type PackMedalId = 'bronze' | 'silver' | 'gold' | 'master';
export type PackMedalResult = 'none' | PackMedalId;

export interface PackMedalDef {
  id: PackMedalId;
  label: string;
  minScore: number;
}

export interface PackUiConfig {
  modeLabel: string;
  appTitleOverride?: string;
  medals: PackMedalDef[];
  allowCampaignLockToggle?: boolean;
  correctnessBase?: number;
}

export interface PackGroup {
  id: string;
  title: string;
  subtitle?: string;
  color?: string;
  exportZipLabel?: string;
  exportLevelIds?: string[];
  /** Optional ratio (0..1) of solved levels in this group required to unlock the next group when progressive lock is enabled. */
  unlockMinRatio?: number;
  /** Optional flag requiring all levels matching coreBadge to be solved to unlock next group. */
  unlockRequireCore?: boolean;
}

export interface SerializedHdlLevel {
  id: string;
  number: number;
  groupId: string;
  sectionLabel: string;
  badge: string;
  chipName: string;
  title: string;
  summary?: string;
  description: string;
  contractNotes?: string[];
  hints: string[];
  starterCode: string;
  inputs: PinDef[];
  outputs: PinDef[];
  allowedParts: StandardChipName[];
  maxPartInstances?: Partial<Record<StandardChipName, number>>;
  clocked?: boolean;
  hasHardwareView?: boolean;
  romPresets?: RomPreset[];
  exportFilename?: string;
  targets: {
    parGates: number;
    optimalGates: number;
    parDepth: number;
    optimalDepth: number;
  };
  tests: HdlTestStep[];
  embeddedTst?: string;
  embeddedCmp?: string;
}

export interface SerializedAsmTestCase {
  name: string;
  description?: string;
  in: RamMap;
  expect: RamMap;
  expectScreen?: ScreenExpectation;
  ramLabels?: Record<number, string>;
  maxCycles?: number;
  runCycles?: number;
  steps?: TestStep[];
}

export interface SerializedAsmLevel {
  id: string;
  number: number;
  groupId: string;
  badge: string;
  title: string;
  subtitle?: string;
  tags?: string[];
  description: string;
  contract?: {
    inputs: string[];
    outputs: string[];
    notes?: string[];
  };
  examples?: Array<{ input: string; output: string }>;
  hints: string[];
  csBackground?: string;
  starterCode: string;
  mode?: 'standard' | 'interactive';
  hasScreen?: boolean;
  hasKeyboard?: boolean;
  defaultRamJump?: number;
  exportFilename?: string;
  targets: {
    parSize: number;
    optimalSize: number;
    parCycles: number;
    optimalCycles: number;
    maxCycles: number;
    correctnessBase?: number;
  };
  tests: SerializedAsmTestCase[];
  embeddedTst?: string;
  embeddedCmp?: string;
}

export interface HackLabDevPack {
  format: 'hacklab-dev-pack';
  version: 1;
  packId: string;
  ui: PackUiConfig;
  hdl?: {
    tabLabel?: string;
    groups: PackGroup[];
    levels: SerializedHdlLevel[];
  };
  asm?: {
    tabLabel?: string;
    groups: PackGroup[];
    levels: SerializedAsmLevel[];
  };
}

export interface PackValidationResult {
  ok: boolean;
  pack?: HackLabDevPack;
  errors: string[];
}

const VALID_MEDAL_IDS = new Set<string>(['bronze', 'silver', 'gold', 'master']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isPositiveNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function validateGroups(raw: unknown, prefix: string, errors: string[]): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push(`${prefix}.groups must be a non-empty array.`);
    return ids;
  }
  for (let i = 0; i < raw.length; i++) {
    const g = raw[i];
    if (!isRecord(g)) {
      errors.push(`${prefix}.groups[${i}] must be an object.`);
      continue;
    }
    if (!isNonEmptyString(g.id)) {
      errors.push(`${prefix}.groups[${i}].id must be a non-empty string.`);
    } else if (ids.has(g.id)) {
      errors.push(`${prefix}.groups[${i}].id '${g.id}' is duplicated.`);
    } else {
      ids.add(g.id);
    }
    if (!isNonEmptyString(g.title)) {
      errors.push(`${prefix}.groups[${i}].title must be a non-empty string.`);
    }
    if (g.exportLevelIds !== undefined && !Array.isArray(g.exportLevelIds)) {
      errors.push(`${prefix}.groups[${i}].exportLevelIds must be an array of level IDs.`);
    }
  }
  return ids;
}

export function validateDevPack(raw: unknown): PackValidationResult {
  const errors: string[] = [];

  if (!isRecord(raw)) {
    return { ok: false, errors: ['Pack root must be a JSON object.'] };
  }

  if (raw.format !== 'hacklab-dev-pack') {
    errors.push(`Unsupported pack format '${String(raw.format)}' (expected "hacklab-dev-pack").`);
  }
  if (raw.version !== 1) {
    errors.push(`Unsupported pack version '${String(raw.version)}' (expected 1).`);
  }
  if (!isNonEmptyString(raw.packId)) {
    errors.push('"packId" must be a non-empty string.');
  }

  // Validate UI metadata
  if (!isRecord(raw.ui)) {
    errors.push('"ui" object is required.');
  } else {
    if (!isNonEmptyString(raw.ui.modeLabel)) {
      errors.push('"ui.modeLabel" must be a non-empty string.');
    }
    if (!Array.isArray(raw.ui.medals) || raw.ui.medals.length === 0) {
      errors.push('"ui.medals" must be a non-empty array.');
    } else {
      for (let i = 0; i < raw.ui.medals.length; i++) {
        const m = raw.ui.medals[i];
        if (!isRecord(m)) {
          errors.push(`ui.medals[${i}] must be an object.`);
          continue;
        }
        if (typeof m.id !== 'string' || !VALID_MEDAL_IDS.has(m.id)) {
          errors.push(`ui.medals[${i}].id must be one of bronze, silver, gold, master.`);
        }
        if (!isNonEmptyString(m.label)) {
          errors.push(`ui.medals[${i}].label must be a non-empty string.`);
        }
        if (typeof m.minScore !== 'number' || m.minScore < 0 || m.minScore > 100) {
          errors.push(`ui.medals[${i}].minScore must be a number in 0..100.`);
        }
      }
    }
  }

  if (raw.hdl === undefined && raw.asm === undefined) {
    errors.push('Pack must contain at least one of "hdl" or "asm" sections.');
  }

  // Validate HDL section
  if (raw.hdl !== undefined) {
    if (!isRecord(raw.hdl)) {
      errors.push('"hdl" section must be an object.');
    } else {
      const groupIds = validateGroups(raw.hdl.groups, 'hdl', errors);
      if (!Array.isArray(raw.hdl.levels) || raw.hdl.levels.length === 0) {
        errors.push('hdl.levels must be a non-empty array.');
      } else {
        const seenIds = new Set<string>();
        for (let i = 0; i < raw.hdl.levels.length; i++) {
          const lvl = raw.hdl.levels[i];
          const p = `hdl.levels[${i}]`;
          if (!isRecord(lvl)) {
            errors.push(`${p} must be an object.`);
            continue;
          }
          if (!isNonEmptyString(lvl.id)) {
            errors.push(`${p}.id must be a non-empty string.`);
          } else if (seenIds.has(lvl.id)) {
            errors.push(`${p}.id '${lvl.id}' is duplicated.`);
          } else {
            seenIds.add(lvl.id);
          }
          if (typeof lvl.number !== 'number') errors.push(`${p}.number must be a number.`);
          if (!isNonEmptyString(lvl.groupId) || !groupIds.has(lvl.groupId)) {
            errors.push(`${p}.groupId '${String(lvl.groupId)}' does not match any hdl.groups id.`);
          }
          if (!isNonEmptyString(lvl.chipName)) errors.push(`${p}.chipName is required.`);
          if (!isNonEmptyString(lvl.title)) errors.push(`${p}.title is required.`);
          if (typeof lvl.description !== 'string') errors.push(`${p}.description must be a string.`);
          if (typeof lvl.starterCode !== 'string') errors.push(`${p}.starterCode must be a string.`);
          if (!Array.isArray(lvl.inputs)) errors.push(`${p}.inputs must be an array.`);
          if (!Array.isArray(lvl.outputs)) errors.push(`${p}.outputs must be an array.`);
          if (!Array.isArray(lvl.hints)) errors.push(`${p}.hints must be an array.`);
          if (!Array.isArray(lvl.allowedParts) || lvl.allowedParts.length === 0) {
            errors.push(`${p}.allowedParts must be a non-empty array.`);
          } else {
            for (const part of lvl.allowedParts) {
              if (typeof part !== 'string' || !isStandardChipName(part)) {
                errors.push(`${p}.allowedParts contains unknown standard chip '${String(part)}'.`);
              }
            }
          }
          if (!isRecord(lvl.targets)) {
            errors.push(`${p}.targets is required.`);
          } else {
            if (!isPositiveNum(lvl.targets.parGates)) errors.push(`${p}.targets.parGates must be > 0.`);
            if (!isPositiveNum(lvl.targets.optimalGates)) errors.push(`${p}.targets.optimalGates must be > 0.`);
            if (!isPositiveNum(lvl.targets.parDepth)) errors.push(`${p}.targets.parDepth must be > 0.`);
            if (!isPositiveNum(lvl.targets.optimalDepth)) errors.push(`${p}.targets.optimalDepth must be > 0.`);
          }
          const hasTests = Array.isArray(lvl.tests) && lvl.tests.length > 0;
          const hasEmbedded = isNonEmptyString(lvl.embeddedTst);
          if (!hasTests && !hasEmbedded) {
            errors.push(`${p} must have at least one test step or embeddedTst.`);
          }
          // Security: ensure no forbidden solution fields accidentally snuck in
          if ('solution' in lvl || 'referenceSolution' in lvl || 'answer' in lvl) {
            errors.push(`${p} must not contain solution fields.`);
          }
        }
      }
    }
  }

  // Validate ASM section
  if (raw.asm !== undefined) {
    if (!isRecord(raw.asm)) {
      errors.push('"asm" section must be an object.');
    } else {
      const groupIds = validateGroups(raw.asm.groups, 'asm', errors);
      if (!Array.isArray(raw.asm.levels) || raw.asm.levels.length === 0) {
        errors.push('asm.levels must be a non-empty array.');
      } else {
        const seenIds = new Set<string>();
        for (let i = 0; i < raw.asm.levels.length; i++) {
          const lvl = raw.asm.levels[i];
          const p = `asm.levels[${i}]`;
          if (!isRecord(lvl)) {
            errors.push(`${p} must be an object.`);
            continue;
          }
          if (!isNonEmptyString(lvl.id)) {
            errors.push(`${p}.id must be a non-empty string.`);
          } else if (seenIds.has(lvl.id)) {
            errors.push(`${p}.id '${lvl.id}' is duplicated.`);
          } else {
            seenIds.add(lvl.id);
          }
          if (typeof lvl.number !== 'number') errors.push(`${p}.number must be a number.`);
          if (!isNonEmptyString(lvl.groupId) || !groupIds.has(lvl.groupId)) {
            errors.push(`${p}.groupId '${String(lvl.groupId)}' does not match any asm.groups id.`);
          }
          if (!isNonEmptyString(lvl.title)) errors.push(`${p}.title is required.`);
          if (typeof lvl.description !== 'string') errors.push(`${p}.description must be a string.`);
          if (typeof lvl.starterCode !== 'string') errors.push(`${p}.starterCode must be a string.`);
          if (!Array.isArray(lvl.hints)) errors.push(`${p}.hints must be an array.`);
          if (!isRecord(lvl.targets)) {
            errors.push(`${p}.targets is required.`);
          } else {
            if (!isPositiveNum(lvl.targets.parSize)) errors.push(`${p}.targets.parSize must be > 0.`);
            if (!isPositiveNum(lvl.targets.optimalSize)) errors.push(`${p}.targets.optimalSize must be > 0.`);
            if (!isPositiveNum(lvl.targets.parCycles)) errors.push(`${p}.targets.parCycles must be > 0.`);
            if (!isPositiveNum(lvl.targets.optimalCycles)) errors.push(`${p}.targets.optimalCycles must be > 0.`);
            if (!isPositiveNum(lvl.targets.maxCycles)) errors.push(`${p}.targets.maxCycles must be > 0.`);
          }
          const hasTests = Array.isArray(lvl.tests) && lvl.tests.length > 0;
          const hasEmbedded = isNonEmptyString(lvl.embeddedTst);
          if (!hasTests && !hasEmbedded) {
            errors.push(`${p} must have at least one test case or embeddedTst.`);
          }
          if ('solution' in lvl || 'referenceSolution' in lvl || 'answer' in lvl) {
            errors.push(`${p} must not contain solution fields.`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    pack: raw as unknown as HackLabDevPack,
    errors: [],
  };
}

export function parseDevPackText(jsonText: string): PackValidationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid .dev JSON: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  return validateDevPack(raw);
}

/**
 * Merge an incoming pack with an existing stored pack so importing separate
 * HDL and ASM .dev packs cleanly combines them without erasing the other domain.
 */
export function mergeDevPacks(
  existing: HackLabDevPack | null,
  incoming: HackLabDevPack
): HackLabDevPack {
  if (!existing) return incoming;

  return {
    format: 'hacklab-dev-pack',
    version: 1,
    packId:
      incoming.hdl && incoming.asm
        ? incoming.packId
        : existing.packId === incoming.packId
          ? incoming.packId
          : `${existing.packId}+${incoming.packId}`,
    ui: {
      ...existing.ui,
      ...incoming.ui,
      medals: incoming.ui.medals.length > 0 ? incoming.ui.medals : existing.ui.medals,
    },
    hdl: incoming.hdl ?? existing.hdl,
    asm: incoming.asm ?? existing.asm,
  };
}

export function getPackMedal(score: number, medals: PackMedalDef[]): PackMedalResult {
  const sorted = [...medals].sort((a, b) => b.minScore - a.minScore);
  for (const m of sorted) {
    if (score >= m.minScore) return m.id;
  }
  return 'none';
}

export function getMedalRank(medal: PackMedalResult): number {
  switch (medal) {
    case 'master':
      return 4;
    case 'gold':
      return 3;
    case 'silver':
      return 2;
    case 'bronze':
      return 1;
    default:
      return 0;
  }
}
