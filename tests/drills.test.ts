import { beforeEach, describe, expect, it } from 'vitest';
import { decodeDevPack, encodeDevPack } from '../src/core/devPack/codec';
import {
  DrillCategory,
  getDrillMode,
  getLevelTrack,
  HackLabDevPack,
  mergeDevPacks,
  QuizDrill,
  validateDevPack,
} from '../src/core/devPack/schema';
import {
  exportProgressBackup,
  importProgressBackup,
  loadStoredPackState,
  resetMemoryPackStorageForTests,
  saveDrillProgress,
} from '../src/core/devPack/storage';
import { isGroupUnlocked, isPackLevelUnlocked } from '../src/core/devPack/unlock';
import {
  checkBooleanEquivalence,
  gradeChoicePart,
  gradeDrill,
  gradeField,
  gradeTablePart,
  normalizeAsmInstruction,
  parseDrillInt,
} from '../src/core/drills/grader';

function makeSyntheticHdlDrill(): QuizDrill {
  return {
    id: 'synth-hdl-drill-1',
    domain: 'hdl',
    title: 'Synthetic Logic Trace & Boolean Formula',
    category: 'boolean-hdl',
    difficulty: 'exam',
    prompt: 'Analyze the synthetic 3-input expression and complete the truth table and formula.',
    codeBlock: {
      language: 'pseudo',
      title: 'Synthetic Specification',
      content: 'if (a == 0) out = b else out = c',
    },
    parts: [
      {
        kind: 'table',
        id: 'tbl',
        label: 'Complete the output column',
        columns: [
          { key: 'a', header: 'a' },
          { key: 'b', header: 'b' },
          { key: 'c', header: 'c' },
          { key: 'out', header: 'out', editable: true },
        ],
        rows: [
          { a: 0, b: 0, c: 1 },
          { a: 0, b: 1, c: 0 },
          { a: 1, b: 1, c: 0 },
          { a: 1, b: 0, c: 1 },
        ],
        expected: [{ out: 0 }, { out: 1 }, { out: 0 }, { out: 1 }],
      },
      {
        kind: 'fields',
        id: 'expr',
        label: 'Write an equivalent Boolean expression',
        fields: [
          {
            key: 'formula',
            label: 'out =',
            validator: 'boolean',
            vars: ['a', 'b', 'c'],
            expected: '(!a & b) | (a & c)',
          },
        ],
      },
      {
        kind: 'choice',
        id: 'prop',
        label: 'Which input determines out when a = 1?',
        options: [
          { id: 'opt-b', text: 'Input b' },
          { id: 'opt-c', text: 'Input c' },
        ],
        correctOptionId: 'opt-c',
      },
    ],
    hint: 'Split into the two cases a=0 and a=1.',
    explanation: 'When a=0 the output follows b; when a=1 it follows c, giving (!a & b) | (a & c).',
    relatedWritingLevelId: 'hdl-demo-1',
  };
}

function makeSyntheticAsmDrill(): QuizDrill {
  return {
    id: 'synth-asm-drill-1',
    domain: 'asm',
    title: 'Synthetic Register Trace & Instruction',
    category: 'exec-trace',
    difficulty: 'basic',
    prompt: 'Trace the snippet and supply the final register values and branch instruction.',
    codeBlock: {
      language: 'asm',
      title: 'Snippet',
      content: '@10\nD=A\n@3\nD=D-A\n',
    },
    parts: [
      {
        kind: 'fields',
        id: 'regs',
        label: 'Register values and jump',
        fields: [
          { key: 'd', label: 'Final D', validator: 'int', expected: 7 },
          { key: 'flag', label: 'Is D > 0?', validator: 'bit', expected: '1' },
          {
            key: 'jump',
            label: 'Branch when D > 0',
            validator: 'asm-instruction',
            expected: 'D;JGT',
          },
        ],
      },
    ],
    explanation: 'A loads 10 into D, then subtracts 3, leaving D = 7 (> 0).',
  };
}

function makePackWithDrills(): HackLabDevPack {
  return {
    format: 'hacklab-dev-pack',
    version: 1,
    packId: 'synthetic-drills-pack',
    ui: {
      modeLabel: 'Guided Mode',
      medals: [
        { id: 'bronze', label: 'Bronze', minScore: 60 },
        { id: 'silver', label: 'Silver', minScore: 75 },
        { id: 'gold', label: 'Gold', minScore: 90 },
        { id: 'master', label: 'Master', minScore: 98 },
      ],
      allowCampaignLockToggle: true,
    },
    hdl: {
      tabLabel: 'Logic Track',
      groups: [
        { id: 'g1', title: 'Group 1', unlockMinRatio: 1 },
        { id: 'g2', title: 'Group 2' },
        { id: 'g-exam', title: 'Practice Drills', unlockedByDefault: true },
      ],
      levels: [
        {
          id: 'hdl-1',
          number: 1,
          groupId: 'g1',
          badge: 'Core',
          chipName: 'SynthGate1',
          title: 'Synth Gate 1',
          description: 'Synthetic level 1.',
          hints: [],
          starterCode: 'CHIP SynthGate1 { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 0, b: 0 }, action: 'eval', expect: { out: 1 } }],
        },
        {
          id: 'hdl-2',
          number: 2,
          groupId: 'g2',
          badge: 'Practice',
          chipName: 'SynthGate2',
          title: 'Synth Gate 2',
          description: 'Synthetic level 2.',
          hints: [],
          starterCode: 'CHIP SynthGate2 { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 1, b: 1 }, action: 'eval', expect: { out: 0 } }],
        },
        {
          id: 'hdl-exam-1',
          number: 3,
          groupId: 'g-exam',
          badge: 'Practice',
          chipName: 'SynthExam1',
          title: 'Synth Exam 1',
          description: 'Unlocked by default via parent group.',
          hints: [],
          starterCode: 'CHIP SynthExam1 { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 0, b: 1 }, action: 'eval', expect: { out: 1 } }],
        },
        {
          id: 'hdl-exam-2',
          number: 4,
          groupId: 'g-exam',
          badge: 'Practice',
          chipName: 'SynthExam2',
          title: 'Synth Exam 2',
          description: 'Second level inside unlockedByDefault group.',
          hints: [],
          starterCode: 'CHIP SynthExam2 { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 1, b: 0 }, action: 'eval', expect: { out: 1 } }],
        },
      ],
    },
    hdlDrills: [makeSyntheticHdlDrill()],
    asmDrills: [makeSyntheticAsmDrill()],
  };
}

describe('Boolean Equivalence Grader', () => {
  it('accepts algebraically equivalent Boolean expressions across varied notations', () => {
    const vars = ['a', 'b', 'c'];
    const reference = '(!a & b) | (a & c)';
    const equivalentForms = [
      "a'b + ac",
      '(~a * b) + (c * a)',
      '(NOT a AND b) OR (c AND a)',
      '(b && !a) || (a && c)',
      'b · a′ + a · c',
      "a'b + ac + bc", // consensus theorem redundancy
    ];

    for (const form of equivalentForms) {
      const res = checkBooleanEquivalence(form, reference, vars);
      expect(res, `Expected "${form}" to match "${reference}"`).toEqual({
        ok: true,
        equivalent: true,
      });
    }
  });

  it('verifies De Morgan, XOR, double-negation, and constant identities', () => {
    expect(checkBooleanEquivalence("a'b'", '!(a | b)', ['a', 'b']).equivalent).toBe(true);
    expect(checkBooleanEquivalence('~a & ~b', "(a + b)'", ['a', 'b']).equivalent).toBe(true);
    expect(checkBooleanEquivalence("a'b + ab'", 'a ^ b', ['a', 'b']).equivalent).toBe(true);
    expect(checkBooleanEquivalence('(a | b) & !(a & b)', 'a XOR b', ['a', 'b']).equivalent).toBe(true);
    expect(checkBooleanEquivalence('!!a', "a''", ['a']).equivalent).toBe(true);
    expect(checkBooleanEquivalence("a + a'", '1', ['a']).equivalent).toBe(true);
    expect(checkBooleanEquivalence("a * a'", 'false', ['a']).equivalent).toBe(true);
    expect(checkBooleanEquivalence('true', "!(a & a')", ['a']).equivalent).toBe(true);
  });

  it('rejects non-equivalent expressions and provides a counterexample', () => {
    const res = checkBooleanEquivalence('a & b', 'a | b', ['a', 'b']);
    expect(res.ok).toBe(true);
    expect(res.equivalent).toBe(false);
    expect(res.counterexample).toBeDefined();
    // Counterexample must actually disagree: a !== b
    expect(res.counterexample!.a).not.toBe(res.counterexample!.b);
  });

  it('returns clear non-crashing parse errors for invalid syntax or unknown identifiers', () => {
    const cases = [
      '',
      '(a & b',
      'a & b)',
      'a &',
      'a & z',
      'a @ b',
      '01',
    ];
    for (const bad of cases) {
      const res = checkBooleanEquivalence(bad, 'a & b', ['a', 'b']);
      expect(res.ok, `Expected "${bad}" to fail parsing`).toBe(false);
      expect(res.equivalent).toBe(false);
      expect(typeof res.error).toBe('string');
      expect(res.error!.length).toBeGreaterThan(0);
    }

    const tooMany = checkBooleanEquivalence(
      'a & b',
      'a & b',
      ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']
    );
    expect(tooMany.ok).toBe(false);
  });
});

describe('Table, Field, Choice & Compound Drill Grading', () => {
  it('parses decimal, signed, hex, and binary integers and normalizes ASM instructions', () => {
    expect(parseDrillInt('-42')).toEqual({ ok: true, value: -42 });
    expect(parseDrillInt('0x00FF')).toEqual({ ok: true, value: 255 });
    expect(parseDrillInt('0b1010')).toEqual({ ok: true, value: 10 });
    expect(parseDrillInt('%B1101')).toEqual({ ok: true, value: 13 });
    expect(parseDrillInt('not-a-num').ok).toBe(false);

    expect(normalizeAsmInstruction('  d = m + 1 ; jgt // comment')).toBe('D=M+1;JGT');
    expect(normalizeAsmInstruction('  @ LOOP  // target')).toBe('@LOOP');
    expect(normalizeAsmInstruction(' ( END ) ')).toBe('(END)');
  });

  it('grades tables with bits, integers, zero-padded binary strings, clock labels, and wildcards', () => {
    const part = {
      kind: 'table' as const,
      id: 'trace',
      label: 'Trace',
      columns: [
        { key: 'time', header: 't', editable: true },
        { key: 'num', header: 'num', editable: true },
        { key: 'bits', header: 'bits', editable: true },
        { key: 'any', header: 'any', editable: true },
      ],
      rows: [{}],
      expected: [{ time: '0+', num: 15, bits: '0010', any: '*' }],
    };

    const passRes = gradeTablePart(part, [
      { time: '0+', num: '0x0F', bits: '0010', anything: '', any: '99' },
    ]);
    expect(passRes.passed).toBe(true);
    expect(passRes.passedCells).toBe(4);
    expect(passRes.totalCells).toBe(4);

    // Zero-padded binary string "0010" must NOT match decimal "10"
    const failRes = gradeTablePart(part, [
      { time: '0+', num: '0b1111', bits: '10', any: '' },
    ]);
    expect(failRes.passed).toBe(false);
    expect(failRes.rows[0].time.passed).toBe(true);
    expect(failRes.rows[0].num.passed).toBe(true);
    expect(failRes.rows[0].bits.passed).toBe(false);
    expect(failRes.rows[0].any.passed).toBe(false);
  });

  it('grades fields (int, bit, asm-instruction, accepted alternatives, text-exact) and choices', () => {
    expect(
      gradeField({ key: 'x', label: 'X', validator: 'int', expected: -5 }, ' -5 ').passed
    ).toBe(true);
    expect(
      gradeField({ key: 'b', label: 'B', validator: 'bit', expected: '1' }, '2').passed
    ).toBe(false);
    expect(
      gradeField(
        {
          key: 'ins',
          label: 'Instruction',
          validator: 'asm-instruction',
          expected: 'D=D+M',
          accepted: ['D=M+D'],
        },
        ' d = m + d '
      ).passed
    ).toBe(true);
    expect(
      gradeField(
        { key: 'txt', label: 'Label', validator: 'text-exact', expected: 'RAM[16]' },
        '  RAM[16] '
      ).passed
    ).toBe(true);

    const choicePart = {
      kind: 'choice' as const,
      id: 'c1',
      label: 'Pick one',
      options: [
        { id: 'a', text: 'Option A' },
        { id: 'b', text: 'Option B' },
      ],
      correctOptionId: 'b',
    };
    expect(gradeChoicePart(choicePart, 'b').passed).toBe(true);
    expect(gradeChoicePart(choicePart, 'a').passed).toBe(false);
    expect(gradeChoicePart(choicePart, null).passed).toBe(false);
  });

  it('grades full compound drills across table + boolean field + choice parts', () => {
    const drill = makeSyntheticHdlDrill();

    const partial = gradeDrill(drill, {
      tbl: {
        kind: 'table',
        rows: [{ out: '0' }, { out: '1' }, { out: '0' }, { out: '1' }],
      },
      expr: {
        kind: 'fields',
        values: { formula: 'a & b' }, // wrong formula
      },
      prop: {
        kind: 'choice',
        selectedOptionId: 'opt-c',
      },
    });
    expect(partial.allPassed).toBe(false);
    expect(partial.passedParts).toBe(2);
    expect(partial.totalParts).toBe(3);

    const full = gradeDrill(drill, {
      tbl: {
        kind: 'table',
        rows: [{ out: '0' }, { out: '1' }, { out: '0' }, { out: '1' }],
      },
      expr: {
        kind: 'fields',
        values: { formula: "a'b + ac" }, // equivalent Boolean formula
      },
      prop: {
        kind: 'choice',
        selectedOptionId: 'opt-c',
      },
    });
    expect(full.allPassed).toBe(true);
    expect(full.passedParts).toBe(3);
  });
});

describe('.dev Pack Drills, unlockedByDefault & Drill Progress Backup', () => {
  beforeEach(() => {
    resetMemoryPackStorageForTests();
  });

  it('round-trips binary .dev packs with hdlDrills & asmDrills and rejects invalid drills', async () => {
    const pack = makePackWithDrills();
    const encoded = await encodeDevPack(pack);
    const decoded = await decodeDevPack(encoded);
    expect(decoded.ok).toBe(true);
    expect(decoded.pack?.hdlDrills).toHaveLength(1);
    expect(decoded.pack?.asmDrills).toHaveLength(1);
    expect(decoded.pack?.hdlDrills?.[0].id).toBe('synth-hdl-drill-1');
    expect(decoded.pack?.hdl?.groups[2].unlockedByDefault).toBe(true);

    // Backwards compatibility: pack without drills still validates cleanly
    const legacyPack: HackLabDevPack = { ...pack };
    delete legacyPack.hdlDrills;
    delete legacyPack.asmDrills;
    expect(validateDevPack(legacyPack).ok).toBe(true);

    // Merge preserves drills across partial domain packs
    const hdlOnly: HackLabDevPack = { ...pack, asmDrills: undefined };
    const asmOnly: HackLabDevPack = {
      ...pack,
      hdl: undefined,
      hdlDrills: undefined,
      asmDrills: [makeSyntheticAsmDrill()],
    };
    const merged = mergeDevPacks(hdlOnly, asmOnly);
    expect(merged.hdlDrills).toHaveLength(1);
    expect(merged.asmDrills).toHaveLength(1);

    // Reject drill with empty parts array
    const brokenPack: HackLabDevPack = {
      ...pack,
      hdlDrills: [{ ...makeSyntheticHdlDrill(), parts: [] }],
    };
    expect(validateDevPack(brokenPack).ok).toBe(false);
  });

  it('honors unlockedByDefault on groups and levels under progressiveLock', () => {
    const pack = makePackWithDrills();
    const groups = pack.hdl!.groups;
    const levels = pack.hdl!.levels;

    // Group 2 is locked when Group 1 is unsolved
    expect(isGroupUnlocked('g2', groups, levels, {}, true).unlocked).toBe(false);
    expect(isPackLevelUnlocked(levels[1], groups, levels, {}, true).unlocked).toBe(false);

    // Group g-exam has unlockedByDefault: true -> group and all its levels are immediately playable
    expect(isGroupUnlocked('g-exam', groups, levels, {}, true).unlocked).toBe(true);
    expect(isPackLevelUnlocked(levels[2], groups, levels, {}, true).unlocked).toBe(true);
    expect(isPackLevelUnlocked(levels[3], groups, levels, {}, true).unlocked).toBe(true);

    // Individual level with unlockedByDefault: true inside a locked group is also playable
    const customLevel = { ...levels[1], unlockedByDefault: true };
    expect(isPackLevelUnlocked(customLevel, groups, [levels[0], customLevel], {}, true).unlocked).toBe(
      true
    );
  });

  it('persists drillProgress and supports merge, replace, and v1 backwards-compatible backups', async () => {
    await saveDrillProgress('synth-hdl-drill-1', {
      solved: true,
      attempts: 2,
      solvedAt: '2026-01-01T00:00:00.000Z',
    });

    let state = await loadStoredPackState();
    expect(state.drillProgress['synth-hdl-drill-1']?.solved).toBe(true);
    expect(state.drillProgress['synth-hdl-drill-1']?.attempts).toBe(2);

    const exported = await exportProgressBackup();
    const parsed = JSON.parse(exported);
    expect(parsed.drillProgress['synth-hdl-drill-1'].solved).toBe(true);

    // Merge with incoming drill progress: overlapping keeps solved=true and max attempts
    const incomingWithDrills = JSON.stringify({
      format: 'hacklab-progress-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      hdlProgress: {},
      asmProgress: {},
      drillProgress: {
        'synth-hdl-drill-1': { solved: false, attempts: 5 },
        'synth-asm-drill-1': { solved: true, attempts: 1, solvedAt: '2026-01-02T00:00:00.000Z' },
      },
    });
    const mergeRes = await importProgressBackup(incomingWithDrills, 'merge');
    expect(mergeRes.ok).toBe(true);
    state = await loadStoredPackState();
    expect(state.drillProgress['synth-hdl-drill-1']?.solved).toBe(true);
    expect(state.drillProgress['synth-hdl-drill-1']?.attempts).toBe(5);
    expect(state.drillProgress['synth-asm-drill-1']?.solved).toBe(true);

    // Backwards compatibility: v1 backup without drillProgress merges cleanly without wiping drills
    const legacyV1Backup = JSON.stringify({
      format: 'hacklab-progress-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      hdlProgress: {},
      asmProgress: {},
    });
    const legacyMerge = await importProgressBackup(legacyV1Backup, 'merge');
    expect(legacyMerge.ok).toBe(true);
    state = await loadStoredPackState();
    expect(state.drillProgress['synth-hdl-drill-1']?.solved).toBe(true);
    expect(state.drillProgress['synth-asm-drill-1']?.solved).toBe(true);

    // Replace mode with legacy v1 backup clears drillProgress cleanly
    const legacyReplace = await importProgressBackup(legacyV1Backup, 'replace');
    expect(legacyReplace.ok).toBe(true);
    state = await loadStoredPackState();
    expect(Object.keys(state.drillProgress)).toHaveLength(0);
  });

  it('infers drill mode via getDrillMode() with explicit overrides and category fallback', () => {
    const base = makeSyntheticHdlDrill();
    const traceCats: DrillCategory[] = [
      'truth-table',
      'clock-trace',
      'analysis',
      'exec-trace',
      'what-if',
      'symbols-binary',
    ];
    for (const cat of traceCats) {
      expect(getDrillMode({ ...base, category: cat, mode: undefined })).toBe('trace');
    }
    expect(getDrillMode({ ...base, category: 'boolean-hdl', mode: undefined })).toBe('translate');
    expect(getDrillMode({ ...base, category: 'pseudocode-asm', mode: undefined })).toBe('translate');

    // Explicit mode overrides category default
    expect(getDrillMode({ ...base, category: 'truth-table', mode: 'translate' })).toBe('translate');
    expect(getDrillMode({ ...base, category: 'boolean-hdl', mode: 'trace' })).toBe('trace');
  });

  it('round-trips track, pseudocode, and drill mode in .dev packs and unlocks translate levels automatically', async () => {
    const base = makePackWithDrills();
    const packWithTranslate: HackLabDevPack = {
      ...base,
      hdl: {
        ...base.hdl!,
        groups: [
          ...base.hdl!.groups,
          { id: 'g-translate', title: 'Spec Translation', track: 'translate' },
        ],
        levels: [
          ...base.hdl!.levels,
          {
            ...base.hdl!.levels[0],
            id: 'hdl-tr-1',
            number: 10,
            groupId: 'g-translate',
            chipName: 'SynthTranslate',
            title: 'Synthetic Translate Gate',
            track: 'translate',
            pseudocode: 'out = (!a & b) | (a & c)',
          },
          {
            ...base.hdl!.levels[0],
            id: 'hdl-tr-2',
            number: 11,
            groupId: 'g-translate',
            chipName: 'SynthTranslateTwo',
            title: 'Inherited Translate Gate',
            pseudocode: 'out = a ^ b',
          },
        ],
      },
      hdlDrills: [
        { ...makeSyntheticHdlDrill(), mode: 'translate' },
        { ...makeSyntheticHdlDrill(), id: 'synth-trace-1', category: 'clock-trace', mode: 'trace' },
      ],
    };

    const encoded = await encodeDevPack(packWithTranslate);
    const decoded = await decodeDevPack(encoded);
    expect(decoded.ok).toBe(true);

    const hdl = decoded.pack!.hdl!;
    const tr1 = hdl.levels.find((l) => l.id === 'hdl-tr-1')!;
    const tr2 = hdl.levels.find((l) => l.id === 'hdl-tr-2')!;
    const wr1 = hdl.levels.find((l) => l.id === 'hdl-1')!;

    expect(tr1.track).toBe('translate');
    expect(tr1.pseudocode).toBe('out = (!a & b) | (a & c)');
    expect(getLevelTrack(tr1, hdl.groups)).toBe('translate');
    expect(getLevelTrack(tr2, hdl.groups)).toBe('translate'); // inherited from parent group
    expect(getLevelTrack(wr1, hdl.groups)).toBe('writing');

    expect(decoded.pack!.hdlDrills?.[0].mode).toBe('translate');
    expect(decoded.pack!.hdlDrills?.[1].mode).toBe('trace');

    // Translate group and its levels are immediately playable even when progressiveLock is ON
    expect(isGroupUnlocked('g-translate', hdl.groups, hdl.levels, {}, true).unlocked).toBe(true);
    expect(isPackLevelUnlocked(tr1, hdl.groups, hdl.levels, {}, true).unlocked).toBe(true);
    expect(isPackLevelUnlocked(tr2, hdl.groups, hdl.levels, {}, true).unlocked).toBe(true);

    // Invalid track or drill mode rejected by validator
    const badTrack = {
      ...packWithTranslate,
      hdl: {
        ...packWithTranslate.hdl!,
        groups: [{ ...packWithTranslate.hdl!.groups[0], track: 'invalid-track' }],
      },
    };
    expect(validateDevPack(badTrack).ok).toBe(false);

    const badMode = {
      ...packWithTranslate,
      hdlDrills: [{ ...makeSyntheticHdlDrill(), mode: 'invalid-mode' }],
    };
    expect(validateDevPack(badMode).ok).toBe(false);
  });
});
