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

export type StoryTrack = 'writing' | 'translate';
export type DrillMode = 'trace' | 'translate';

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
  /** Optional flag making this group (and its levels) immediately playable even under Progressive Unlock. */
  unlockedByDefault?: boolean;
  /** Optional track classification ('writing' by default, or 'translate' for dedicated translation practice). */
  track?: StoryTrack;
}

export type StoryHdlGroup = PackGroup;
export type StoryAsmGroup = PackGroup;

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
  unlockedByDefault?: boolean;
  track?: StoryTrack;
  pseudocode?: string;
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
  unlockedByDefault?: boolean;
  track?: StoryTrack;
  pseudocode?: string;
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

export type DrillDomain = 'hdl' | 'asm';

export type DrillCategory =
  | 'truth-table'
  | 'clock-trace'
  | 'boolean-hdl'
  | 'analysis'
  | 'exec-trace'
  | 'pseudocode-asm'
  | 'what-if'
  | 'symbols-binary';

export type DrillDifficulty = 'basic' | 'exam' | 'tricky';

export type DrillFieldValidator =
  | 'int'
  | 'bit'
  | 'boolean'
  | 'asm-instruction'
  | 'text-exact';

export interface DrillTableColumn {
  key: string;
  header: string;
  editable?: boolean;
  width?: string;
}

export interface DrillTablePart {
  kind: 'table';
  id: string;
  label: string;
  columns: DrillTableColumn[];
  rows: Record<string, string | number>[];
  expected: Record<string, string | number>[];
}

export interface DrillFieldSpec {
  key: string;
  label: string;
  placeholder?: string;
  validator: DrillFieldValidator;
  vars?: string[];
  expected: string | number;
  accepted?: Array<string | number>;
}

export interface DrillFieldsPart {
  kind: 'fields';
  id: string;
  label: string;
  fields: DrillFieldSpec[];
}

export interface DrillChoiceOption {
  id: string;
  text: string;
  code?: string;
}

export interface DrillChoicePart {
  kind: 'choice';
  id: string;
  label: string;
  options: DrillChoiceOption[];
  correctOptionId: string;
}

export type DrillPart = DrillTablePart | DrillFieldsPart | DrillChoicePart;

export interface DrillCodeBlock {
  language: 'hdl' | 'asm' | 'pseudo';
  title?: string;
  content: string;
}

export interface QuizDrill {
  id: string;
  domain: DrillDomain;
  title: string;
  category: DrillCategory;
  mode?: DrillMode;
  difficulty: DrillDifficulty;
  prompt: string;
  codeBlock?: DrillCodeBlock;
  parts: DrillPart[];
  hint?: string;
  explanation: string;
  relatedWritingLevelId?: string;
}

/**
 * Resolves a drill's display mode ('trace' vs 'translate'), preferring explicit `drill.mode`
 * and falling back cleanly by category for backwards compatibility.
 */
export function getDrillMode(drill: QuizDrill): DrillMode {
  if (drill.mode === 'trace' || drill.mode === 'translate') {
    return drill.mode;
  }
  if (drill.category === 'boolean-hdl' || drill.category === 'pseudocode-asm') {
    return 'translate';
  }
  return 'trace';
}

/**
 * Resolves a Story level's track ('writing' vs 'translate'), checking the level first,
 * then its parent group, and defaulting to 'writing' for backwards compatibility.
 */
export function getLevelTrack(
  level: { track?: StoryTrack; groupId: string },
  groups: PackGroup[]
): StoryTrack {
  if (level.track === 'translate' || level.track === 'writing') {
    return level.track;
  }
  const grp = groups.find((g) => g.id === level.groupId);
  return grp?.track === 'translate' ? 'translate' : 'writing';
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
  hdlDrills?: QuizDrill[];
  asmDrills?: QuizDrill[];
}

export type DevPack = HackLabDevPack;
export type StoryHdlLevel = SerializedHdlLevel;
export type StoryAsmLevel = SerializedAsmLevel;

export interface PackValidationResult {
  ok: boolean;
  pack?: HackLabDevPack;
  errors: string[];
}

const VALID_MEDAL_IDS = new Set<string>(['bronze', 'silver', 'gold', 'master']);
const VALID_DRILL_CATEGORIES = new Set<string>([
  'truth-table',
  'clock-trace',
  'boolean-hdl',
  'analysis',
  'exec-trace',
  'pseudocode-asm',
  'what-if',
  'symbols-binary',
]);
const VALID_DRILL_DIFFICULTIES = new Set<string>(['basic', 'exam', 'tricky']);
const VALID_FIELD_VALIDATORS = new Set<string>([
  'int',
  'bit',
  'boolean',
  'asm-instruction',
  'text-exact',
]);
const VALID_CODE_LANGUAGES = new Set<string>(['hdl', 'asm', 'pseudo']);
const VALID_STORY_TRACKS = new Set<string>(['writing', 'translate']);
const VALID_DRILL_MODES = new Set<string>(['trace', 'translate']);

function validateDrills(
  raw: unknown,
  expectedDomain: DrillDomain,
  prefix: string,
  errors: string[]
): void {
  if (!Array.isArray(raw)) {
    errors.push(`${prefix} must be an array.`);
    return;
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const d = raw[i];
    const p = `${prefix}[${i}]`;
    if (!isRecord(d)) {
      errors.push(`${p} must be an object.`);
      continue;
    }
    if (!isNonEmptyString(d.id)) {
      errors.push(`${p}.id must be a non-empty string.`);
    } else if (seenIds.has(d.id)) {
      errors.push(`${p}.id '${d.id}' is duplicated.`);
    } else {
      seenIds.add(d.id);
    }
    if (d.domain !== expectedDomain) {
      errors.push(`${p}.domain must be '${expectedDomain}'.`);
    }
    if (!isNonEmptyString(d.title)) errors.push(`${p}.title is required.`);
    if (typeof d.category !== 'string' || !VALID_DRILL_CATEGORIES.has(d.category)) {
      errors.push(`${p}.category '${String(d.category)}' is invalid.`);
    }
    if (d.mode !== undefined && (typeof d.mode !== 'string' || !VALID_DRILL_MODES.has(d.mode))) {
      errors.push(`${p}.mode '${String(d.mode)}' must be 'trace' or 'translate'.`);
    }
    if (typeof d.difficulty !== 'string' || !VALID_DRILL_DIFFICULTIES.has(d.difficulty)) {
      errors.push(`${p}.difficulty must be basic, exam, or tricky.`);
    }
    if (!isNonEmptyString(d.prompt)) errors.push(`${p}.prompt is required.`);
    if (typeof d.explanation !== 'string') errors.push(`${p}.explanation must be a string.`);

    if (d.codeBlock !== undefined) {
      if (!isRecord(d.codeBlock)) {
        errors.push(`${p}.codeBlock must be an object.`);
      } else {
        if (typeof d.codeBlock.language !== 'string' || !VALID_CODE_LANGUAGES.has(d.codeBlock.language)) {
          errors.push(`${p}.codeBlock.language must be hdl, asm, or pseudo.`);
        }
        if (typeof d.codeBlock.content !== 'string') {
          errors.push(`${p}.codeBlock.content must be a string.`);
        }
      }
    }

    if (!Array.isArray(d.parts) || d.parts.length === 0) {
      errors.push(`${p}.parts must be a non-empty array.`);
    } else {
      for (let j = 0; j < d.parts.length; j++) {
        const part = d.parts[j];
        const pp = `${p}.parts[${j}]`;
        if (!isRecord(part)) {
          errors.push(`${pp} must be an object.`);
          continue;
        }
        if (!isNonEmptyString(part.id)) errors.push(`${pp}.id is required.`);
        if (!isNonEmptyString(part.label)) errors.push(`${pp}.label is required.`);

        if (part.kind === 'table') {
          if (!Array.isArray(part.columns) || part.columns.length === 0) {
            errors.push(`${pp}.columns must be a non-empty array.`);
          }
          if (!Array.isArray(part.rows) || !Array.isArray(part.expected)) {
            errors.push(`${pp}.rows and ${pp}.expected must be arrays.`);
          } else if (part.rows.length !== part.expected.length) {
            errors.push(`${pp}.rows and ${pp}.expected must have the same length.`);
          }
        } else if (part.kind === 'fields') {
          if (!Array.isArray(part.fields) || part.fields.length === 0) {
            errors.push(`${pp}.fields must be a non-empty array.`);
          } else {
            for (let k = 0; k < part.fields.length; k++) {
              const f = part.fields[k];
              const fp = `${pp}.fields[${k}]`;
              if (!isRecord(f)) {
                errors.push(`${fp} must be an object.`);
                continue;
              }
              if (!isNonEmptyString(f.key)) errors.push(`${fp}.key is required.`);
              if (!isNonEmptyString(f.label)) errors.push(`${fp}.label is required.`);
              if (typeof f.validator !== 'string' || !VALID_FIELD_VALIDATORS.has(f.validator)) {
                errors.push(`${fp}.validator '${String(f.validator)}' is invalid.`);
              }
              if (typeof f.expected !== 'string' && typeof f.expected !== 'number') {
                errors.push(`${fp}.expected must be a string or number.`);
              }
            }
          }
        } else if (part.kind === 'choice') {
          if (!Array.isArray(part.options) || part.options.length < 2) {
            errors.push(`${pp}.options must have at least 2 choices.`);
          }
          if (!isNonEmptyString(part.correctOptionId)) {
            errors.push(`${pp}.correctOptionId is required.`);
          }
        } else {
          errors.push(`${pp}.kind '${String(part.kind)}' must be table, fields, or choice.`);
        }
      }
    }
  }
}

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
    if (g.track !== undefined && (typeof g.track !== 'string' || !VALID_STORY_TRACKS.has(g.track))) {
      errors.push(`${prefix}.groups[${i}].track must be 'writing' or 'translate'.`);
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

  if (
    raw.hdl === undefined &&
    raw.asm === undefined &&
    raw.hdlDrills === undefined &&
    raw.asmDrills === undefined
  ) {
    errors.push('Pack must contain at least one of "hdl", "asm", "hdlDrills", or "asmDrills".');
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
          if (lvl.pseudocode !== undefined && typeof lvl.pseudocode !== 'string') {
            errors.push(`${p}.pseudocode must be a string.`);
          }
          if (
            lvl.track !== undefined &&
            (typeof lvl.track !== 'string' || !VALID_STORY_TRACKS.has(lvl.track))
          ) {
            errors.push(`${p}.track must be 'writing' or 'translate'.`);
          }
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
          if (lvl.pseudocode !== undefined && typeof lvl.pseudocode !== 'string') {
            errors.push(`${p}.pseudocode must be a string.`);
          }
          if (
            lvl.track !== undefined &&
            (typeof lvl.track !== 'string' || !VALID_STORY_TRACKS.has(lvl.track))
          ) {
            errors.push(`${p}.track must be 'writing' or 'translate'.`);
          }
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

  // Validate optional Trace & Translate drill sections
  if (raw.hdlDrills !== undefined) {
    validateDrills(raw.hdlDrills, 'hdl', 'hdlDrills', errors);
  }
  if (raw.asmDrills !== undefined) {
    validateDrills(raw.asmDrills, 'asm', 'asmDrills', errors);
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
    ...(incoming.hdlDrills !== undefined || existing.hdlDrills !== undefined
      ? { hdlDrills: incoming.hdlDrills ?? existing.hdlDrills }
      : {}),
    ...(incoming.asmDrills !== undefined || existing.asmDrills !== undefined
      ? { asmDrills: incoming.asmDrills ?? existing.asmDrills }
      : {}),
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
