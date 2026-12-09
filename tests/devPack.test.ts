import { beforeEach, describe, expect, it } from 'vitest';
import {
  decodeDevPackBytes,
  DEV_PACK_MAGIC,
  encodeDevPackBytes,
  hasBinaryDevMagic,
} from '../src/core/devPack/codec';
import { buildGroupExportZip } from '../src/core/devPack/exportZip';
import {
  getPackMedal,
  HackLabDevPack,
  parseDevPackText,
  validateDevPack,
} from '../src/core/devPack/schema';
import {
  exportProgressBackup,
  importAndMergePack,
  importProgressBackup,
  loadStoredPackState,
  removeLoadedPack,
  resetMemoryPackStorageForTests,
  saveLevelProgress,
} from '../src/core/devPack/storage';
import { isPackLevelUnlocked } from '../src/core/devPack/unlock';

function makeSyntheticHdlPack(): HackLabDevPack {
  return {
    format: 'hacklab-dev-pack',
    version: 1,
    packId: 'synthetic-hdl',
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
        {
          id: 'g1',
          title: 'Group A',
          exportZipLabel: 'Export Group A (.zip)',
          exportLevelIds: ['hdl-demo-1'],
        },
      ],
      levels: [
        {
          id: 'hdl-demo-1',
          number: 1,
          groupId: 'g1',
          sectionLabel: 'Core',
          badge: 'Core',
          chipName: 'DemoGate',
          title: 'Demo Gate',
          description: 'Synthetic test gate.',
          hints: ['Use Nand.'],
          starterCode: 'CHIP DemoGate { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          exportFilename: 'DemoGate.hdl',
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 0, b: 0 }, action: 'eval', expect: { out: 1 } }],
        },
        {
          id: 'hdl-demo-2',
          number: 2,
          groupId: 'g1',
          sectionLabel: 'Practice',
          badge: 'Practice',
          chipName: 'DemoGateTwo',
          title: 'Demo Gate Two',
          description: 'Second synthetic gate.',
          hints: [],
          starterCode: 'CHIP DemoGateTwo { IN a, b; OUT out; PARTS: }',
          inputs: [
            { name: 'a', width: 1 },
            { name: 'b', width: 1 },
          ],
          outputs: [{ name: 'out', width: 1 }],
          allowedParts: ['Nand'],
          targets: { parGates: 2, optimalGates: 1, parDepth: 2, optimalDepth: 1 },
          tests: [{ set: { a: 1, b: 1 }, action: 'eval', expect: { out: 0 } }],
        },
      ],
    },
  };
}

function makeSyntheticAsmPack(): HackLabDevPack {
  return {
    format: 'hacklab-dev-pack',
    version: 1,
    packId: 'synthetic-asm',
    ui: {
      modeLabel: 'Guided Mode',
      medals: [
        { id: 'bronze', label: 'Bronze', minScore: 60 },
        { id: 'silver', label: 'Silver', minScore: 75 },
        { id: 'gold', label: 'Gold', minScore: 90 },
        { id: 'master', label: 'Master', minScore: 98 },
      ],
      allowCampaignLockToggle: true,
      correctnessBase: 50,
    },
    asm: {
      tabLabel: 'Assembly Track',
      groups: [
        {
          id: 'a1',
          title: 'Track 1',
          exportZipLabel: 'Export Track 1 (.zip)',
          exportLevelIds: ['asm-demo-1'],
        },
      ],
      levels: [
        {
          id: 'asm-demo-1',
          number: 1,
          groupId: 'a1',
          badge: 'Core',
          title: 'Positive Counter',
          description: 'Count positive numbers.',
          hints: ['Loop over RAM[100].'],
          starterCode: '(END)\n@END\n0;JMP\n',
          exportFilename: 'PositiveCount.asm',
          targets: { parSize: 40, optimalSize: 25, parCycles: 500, optimalCycles: 300, maxCycles: 5000 },
          tests: [{ name: 'Basic', in: { R0: 1, 'RAM[100]': [5] }, expect: { R1: 1 } }],
        },
      ],
    },
  };
}

describe('.dev Pack Schema, Storage, Merge & Dynamic Export', () => {
  beforeEach(() => {
    resetMemoryPackStorageForTests();
  });

  it('validates clean packs and rejects malformed packs or packs with solution fields', () => {
    const valid = parseDevPackText(JSON.stringify(makeSyntheticHdlPack()));
    expect(valid.ok).toBe(true);

    const badVersion = validateDevPack({ ...makeSyntheticHdlPack(), version: 99 });
    expect(badVersion.ok).toBe(false);

    const leakedSolution = makeSyntheticHdlPack();
    (leakedSolution.hdl!.levels[0] as unknown as Record<string, unknown>).solution = 'cheat';
    const leaked = validateDevPack(leakedSolution);
    expect(leaked.ok).toBe(false);
    expect(leaked.errors.some((e) => e.includes('solution'))).toBe(true);
  });

  it('merges separate HDL and ASM packs cleanly and restores 100% vanilla on removal', async () => {
    const initial = await loadStoredPackState();
    expect(initial.pack).toBeNull();

    // Import HDL-only pack
    await importAndMergePack(makeSyntheticHdlPack());
    let state = await loadStoredPackState();
    expect(state.pack?.hdl?.levels).toHaveLength(2);
    expect(state.pack?.asm).toBeUndefined();

    // Import ASM-only pack -> cleanly merges both!
    await importAndMergePack(makeSyntheticAsmPack());
    state = await loadStoredPackState();
    expect(state.pack?.hdl?.levels).toHaveLength(2);
    expect(state.pack?.asm?.levels).toHaveLength(1);

    // Save progress
    await saveLevelProgress('hdl', 'hdl-demo-1', {
      solved: true,
      bestScore: 99,
      medal: 'master',
      attempts: 1,
      code: 'CHIP DemoGate { IN a, b; OUT out; PARTS: Nand(a=a, b=b, out=out); }',
    });

    // Remove pack keeping progress
    await removeLoadedPack(false);
    state = await loadStoredPackState();
    expect(state.pack).toBeNull();
    expect(state.hdlProgress['hdl-demo-1']?.solved).toBe(true);

    // Re-import combined pack and remove clearing progress
    await importAndMergePack({
      ...makeSyntheticHdlPack(),
      asm: makeSyntheticAsmPack().asm,
    });
    await removeLoadedPack(true);
    state = await loadStoredPackState();
    expect(state.pack).toBeNull();
    expect(Object.keys(state.hdlProgress)).toHaveLength(0);
  });

  it('computes dynamic medals, progressive unlock, and dynamic ZIP export', async () => {
    const pack = makeSyntheticHdlPack();
    expect(getPackMedal(98, pack.ui.medals)).toBe('master');
    expect(getPackMedal(90, pack.ui.medals)).toBe('gold');
    expect(getPackMedal(75, pack.ui.medals)).toBe('silver');
    expect(getPackMedal(60, pack.ui.medals)).toBe('bronze');
    expect(getPackMedal(55, pack.ui.medals)).toBe('none');

    const levels = pack.hdl!.levels;
    const groups = pack.hdl!.groups;
    // Free play: level 2 unlocked even with empty progress
    expect(isPackLevelUnlocked(levels[1], groups, levels, {}, false).unlocked).toBe(true);
    // Progressive lock: level 2 locked until level 1 solved
    expect(isPackLevelUnlocked(levels[1], groups, levels, {}, true).unlocked).toBe(false);
    expect(
      isPackLevelUnlocked(
        levels[1],
        groups,
        levels,
        { 'hdl-demo-1': { solved: true, bestScore: 95, medal: 'gold', attempts: 1 } },
        true
      ).unlocked
    ).toBe(true);

    // Dynamic ZIP export driven solely by group metadata
    const zipRes = await buildGroupExportZip(
      groups[0],
      levels,
      {
        'hdl-demo-1': {
          solved: true,
          bestScore: 100,
          medal: 'master',
          attempts: 1,
          code: 'CHIP DemoGate { IN a, b; OUT out; PARTS: Nand(a=a, b=b, out=out); }',
        },
      },
      '.hdl'
    );
    expect(zipRes.fileCount).toBe(1);
    expect(zipRes.solvedCount).toBe(1);
    expect(zipRes.zipFilename).toBe('Export_Group_A.zip');
  });

  it('round-trips binary HLDEV1 gzip+XOR encoding with compression and obfuscation', async () => {
    const base = makeSyntheticHdlPack();
    // Create a larger synthetic pack so gzip clearly compresses below raw JSON
    const manyLevels = Array.from({ length: 20 }, (_, i) => ({
      ...base.hdl!.levels[0],
      id: `hdl-synth-${i + 1}`,
      number: i + 1,
      chipName: `SynthGate${i + 1}`,
      title: `Synthetic Gate ${i + 1}`,
      description: `Unique synthetic description secret-marker-${i + 1} repeated text for gzip compression test.`,
    }));
    const bigPack: HackLabDevPack = {
      ...base,
      hdl: { ...base.hdl!, levels: manyLevels },
      asm: makeSyntheticAsmPack().asm,
    };

    const rawJsonBytes = new TextEncoder().encode(JSON.stringify(bigPack));
    const encoded = await encodeDevPackBytes(bigPack);

    // Starts with exact 8-byte magic header "HLDEV1\x00\x01"
    expect(hasBinaryDevMagic(encoded)).toBe(true);
    expect(Array.from(encoded.slice(0, 8))).toEqual(Array.from(DEV_PACK_MAGIC));
    expect(new TextDecoder('ascii').decode(encoded.slice(0, 6))).toBe('HLDEV1');

    // Compressed size is significantly smaller than raw JSON
    expect(encoded.byteLength).toBeLessThan(rawJsonBytes.byteLength * 0.5);

    // Obfuscated bytes must NOT contain plaintext descriptions
    const asLatin1 = Buffer.from(encoded).toString('latin1');
    expect(asLatin1).not.toContain('secret-marker-1');
    expect(asLatin1).not.toContain('Synthetic Gate 1');

    // Decodes cleanly back into identical validated pack
    const decoded = await decodeDevPackBytes(encoded);
    expect(decoded.ok).toBe(true);
    expect(decoded.pack?.hdl?.levels).toHaveLength(20);
    expect(decoded.pack?.asm?.levels).toHaveLength(1);
    expect(decoded.pack?.hdl?.levels[0].description).toContain('secret-marker-1');
  });

  it('maintains backward compatibility for plain-text JSON .dev bytes', async () => {
    const pack = makeSyntheticHdlPack();
    const plainBytes = new TextEncoder().encode(JSON.stringify(pack, null, 2));
    expect(hasBinaryDevMagic(plainBytes)).toBe(false);

    const decoded = await decodeDevPackBytes(plainBytes);
    expect(decoded.ok).toBe(true);
    expect(decoded.pack?.packId).toBe(pack.packId);
    expect(decoded.pack?.hdl?.levels).toHaveLength(2);
  });

  it('preserves existing hdlProgress and asmProgress when re-importing an updated pack with new levels', async () => {
    const v1: HackLabDevPack = {
      ...makeSyntheticHdlPack(),
      asm: makeSyntheticAsmPack().asm,
    };
    await importAndMergePack(v1);

    await saveLevelProgress('hdl', 'hdl-demo-1', {
      solved: true,
      bestScore: 98,
      medal: 'master',
      attempts: 2,
      code: 'CHIP DemoGate { IN a, b; OUT out; PARTS: Nand(a=a, b=b, out=out); }',
    });
    await saveLevelProgress('asm', 'asm-demo-1', {
      solved: true,
      bestScore: 92,
      medal: 'gold',
      attempts: 1,
      code: '(END)\n@END\n0;JMP\n',
    });

    // Re-import updated pack v2 with an additional ASM level
    const v2: HackLabDevPack = {
      ...v1,
      packId: 'synthetic-combined-v2',
      asm: {
        ...v1.asm!,
        levels: [
          ...v1.asm!.levels,
          {
            ...v1.asm!.levels[0],
            id: 'asm-demo-2',
            number: 2,
            title: 'Second Counter',
          },
        ],
      },
    };
    const encodedV2 = await encodeDevPackBytes(v2);
    const decodedV2 = await decodeDevPackBytes(encodedV2);
    expect(decodedV2.ok).toBe(true);
    await importAndMergePack(decodedV2.pack!);

    const state = await loadStoredPackState();
    expect(state.pack?.asm?.levels).toHaveLength(2);
    expect(state.hdlProgress['hdl-demo-1']?.solved).toBe(true);
    expect(state.hdlProgress['hdl-demo-1']?.bestScore).toBe(98);
    expect(state.asmProgress['asm-demo-1']?.solved).toBe(true);
    expect(state.asmProgress['asm-demo-1']?.bestScore).toBe(92);
  });

  it('exports and imports JSON progress backups with merge precedence, replace mode, and validation', async () => {
    await saveLevelProgress('hdl', 'hdl-demo-1', {
      solved: true,
      bestScore: 95,
      medal: 'gold',
      bestPrimaryMetric: 12,
      bestSecondaryMetric: 3,
      attempts: 4,
      code: '// local older high-score HDL',
      updatedAt: 1000,
    });
    await saveLevelProgress('asm', 'asm-local-only', {
      solved: true,
      bestScore: 88,
      medal: 'silver',
      attempts: 2,
      code: '// kept on merge',
      updatedAt: 1500,
    });

    const exportedJson = await exportProgressBackup();
    const parsedExport = JSON.parse(exportedJson);
    expect(parsedExport.format).toBe('hacklab-progress-backup');
    expect(parsedExport.version).toBe(1);
    expect(typeof parsedExport.exportedAt).toBe('string');
    expect(parsedExport.hdlProgress['hdl-demo-1'].bestScore).toBe(95);
    expect(parsedExport.asmProgress['asm-local-only'].bestScore).toBe(88);

    // Merge incoming backup: overlapping hdl-demo-1 has lower score (78) & unsolved,
    // but newer code (updatedAt 2000) and better secondary metric (2)
    const incomingBackup = JSON.stringify({
      format: 'hacklab-progress-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      hdlProgress: {
        'hdl-demo-1': {
          solved: false,
          bestScore: 78,
          medal: 'silver',
          bestPrimaryMetric: 18,
          bestSecondaryMetric: 2,
          attempts: 6,
          code: '// newer incoming HDL draft',
          updatedAt: 2000,
        },
        'hdl-demo-2': {
          solved: true,
          bestScore: 99,
          medal: 'master',
          attempts: 1,
          code: '// brand new HDL level',
          updatedAt: 2500,
        },
      },
      asmProgress: {
        'asm-demo-1': {
          solved: true,
          bestScore: 91,
          medal: 'gold',
          attempts: 3,
          code: '// incoming ASM',
          updatedAt: 2100,
        },
      },
    });

    const mergedRes = await importProgressBackup(incomingBackup, 'merge');
    expect(mergedRes.ok).toBe(true);
    expect(mergedRes.importedCount).toBe(3);

    const afterMerge = await loadStoredPackState();
    // Overlapping hdl-demo-1 keeps solved=true, higher score 95, gold medal, lower metrics (12 & 2), and newest code
    expect(afterMerge.hdlProgress['hdl-demo-1']).toEqual({
      solved: true,
      bestScore: 95,
      medal: 'gold',
      bestPrimaryMetric: 12,
      bestSecondaryMetric: 2,
      attempts: 6,
      code: '// newer incoming HDL draft',
      updatedAt: 2000,
    });
    // Untouched local level preserved and new levels added
    expect(afterMerge.asmProgress['asm-local-only']?.bestScore).toBe(88);
    expect(afterMerge.hdlProgress['hdl-demo-2']?.medal).toBe('master');
    expect(afterMerge.asmProgress['asm-demo-1']?.bestScore).toBe(91);

    // Replace mode cleanly replaces stored progress
    const replacedRes = await importProgressBackup(incomingBackup, 'replace');
    expect(replacedRes.ok).toBe(true);
    const afterReplace = await loadStoredPackState();
    expect(afterReplace.asmProgress['asm-local-only']).toBeUndefined();
    expect(afterReplace.hdlProgress['hdl-demo-1']?.bestScore).toBe(78);
    expect(afterReplace.hdlProgress['hdl-demo-2']?.bestScore).toBe(99);

    // Reject malformed JSON, wrong format, and invalid entries
    expect((await importProgressBackup('{not-json', 'merge')).ok).toBe(false);
    expect(
      (
        await importProgressBackup(
          JSON.stringify({ format: 'wrong-format', version: 1, hdlProgress: {}, asmProgress: {} }),
          'merge'
        )
      ).ok
    ).toBe(false);
    expect(
      (
        await importProgressBackup(
          JSON.stringify({
            format: 'hacklab-progress-backup',
            version: 1,
            hdlProgress: { bad: { solved: 'yes', bestScore: 50, medal: 'none' } },
            asmProgress: {},
          }),
          'merge'
        )
      ).ok
    ).toBe(false);
  });
});
