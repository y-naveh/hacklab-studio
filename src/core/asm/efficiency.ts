import type { AssembleResult, AssembledInstruction } from './assembler';
import type { EfficiencyTargets } from './testParser';

export type EfficiencyMode = 'calibrated' | 'automatic';
export type RatingTier = 'Needs Work' | 'Good' | 'Great' | 'Optimal';

export interface EfficiencyTip {
  severity: 'error' | 'warning' | 'info';
  category: 'hygiene' | 'reachability' | 'control-flow' | 'compactness' | 'calibrated';
  line?: number;
  lines?: number[];
  deduction?: number;
  message: string;
}

export interface EfficiencyMetric {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  detail: string;
}

export interface EfficiencyTelemetryInput {
  totalCycles: number;
  totalAInstructions: number;
  totalCInstructions: number;
  totalJumpsExecuted: number;
  totalJumpsTaken: number;
  totalAluMemOps: number;
  romExecCounts: number[];
  terminationLoopAddresses: number[];
}

export interface PerTestBudgetSample {
  cycles: number;
  maxCycles: number;
  isTimed?: boolean;
}

export interface EfficiencyReport {
  mode: EfficiencyMode;
  score: number;
  tier: RatingTier;
  romSize: number;
  totalCycles: number;
  avgCycles: number;
  metrics: EfficiencyMetric[];
  tips: EfficiencyTip[];
  calibratedTargets?: {
    parSize: number;
    optimalSize: number;
    parCycles: number;
    optimalCycles: number;
    correctnessBase?: number;
  };
}

export function getRatingTier(score: number): RatingTier {
  if (score >= 90) return 'Optimal';
  if (score >= 75) return 'Great';
  if (score >= 60) return 'Good';
  return 'Needs Work';
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function compReadsD(comp: string): boolean {
  return comp.includes('D');
}

function compReadsA(comp: string): boolean {
  return comp.includes('A');
}

function compReadsM(comp: string): boolean {
  return comp.includes('M');
}

function destWritesD(dest: string | null | undefined): boolean {
  return dest != null && dest.includes('D');
}

function destWritesA(dest: string | null | undefined): boolean {
  return dest != null && dest.includes('A');
}

function destWritesM(dest: string | null | undefined): boolean {
  return dest != null && dest.includes('M');
}

/**
 * Calibrated piecewise-linear scoring curve (0..maxPts):
 *  - value <= optimal => maxPts
 *  - value == par     => 0.6 * maxPts (linearly interpolated between optimal and par)
 *  - par < value < 3*par => linear decay from 0.6 * maxPts down to 0
 *  - value >= 3*par   => 0
 */
export function computeCalibratedAxisScore(
  value: number,
  optimal: number,
  par: number,
  maxPts = 50
): number {
  const safePar = Math.max(1, par);
  const safeOptimal = clamp(optimal, 0, safePar);
  const parPts = maxPts * 0.6;

  if (value <= safeOptimal) return maxPts;
  if (value <= safePar) {
    if (safePar === safeOptimal) return maxPts;
    const ratio = (value - safeOptimal) / (safePar - safeOptimal);
    return maxPts - (maxPts - parPts) * ratio;
  }
  const zeroPoint = 3 * safePar;
  if (value >= zeroPoint) return 0;
  const decayRatio = (value - safePar) / (2 * safePar);
  return parPts * (1 - decayRatio);
}

function computeStaticallyReachable(program: AssembleResult): Set<number> {
  const { instructions, labels } = program;
  const n = instructions.length;
  const reachable = new Set<number>();
  if (n === 0) return reachable;

  const labelTargets = new Set<number>(Object.values(labels));
  const queue: number[] = [0];
  reachable.add(0);

  const enqueue = (idx: number) => {
    if (idx >= 0 && idx < n && !reachable.has(idx)) {
      reachable.add(idx);
      queue.push(idx);
    }
  };

  while (queue.length > 0) {
    const idx = queue.shift()!;
    const instr = instructions[idx];

    if (instr.kind === 'A') {
      enqueue(idx + 1);
      continue;
    }

    const jump = instr.jump;
    if (!jump) {
      enqueue(idx + 1);
      continue;
    }

    if (jump !== 'JMP') {
      enqueue(idx + 1);
    }

    let knownTarget: number | null = null;
    for (let k = idx - 1; k >= 0; k--) {
      const prev = instructions[k];
      if (prev.kind === 'A') {
        knownTarget = prev.aValue ?? null;
        break;
      }
      if (destWritesA(prev.dest)) {
        knownTarget = null;
        break;
      }
      if (labelTargets.has(k)) {
        knownTarget = null;
        break;
      }
    }

    if (knownTarget !== null) {
      enqueue(knownTarget);
    } else {
      for (const target of labelTargets) {
        enqueue(target);
      }
    }
  }

  return reachable;
}

interface HygieneAnalysis {
  score: number;
  tips: EfficiencyTip[];
  issueCount: number;
}

function analyzeCodeHygiene(
  program: AssembleResult,
  terminationSet: Set<number>
): HygieneAnalysis {
  const { instructions, labels } = program;
  const labelTargets = new Set<number>(Object.values(labels));
  const tips: EfficiencyTip[] = [];
  let deductions = 0;

  const flaggedConsecutiveA = new Set<number>();
  const flaggedNoOp = new Set<number>();
  let knownA: number | null = null;

  for (let i = 0; i < instructions.length; i++) {
    const curr: AssembledInstruction = instructions[i];
    const next: AssembledInstruction | undefined = instructions[i + 1];

    if (labelTargets.has(i)) {
      knownA = null;
    }

    // 1. Redundant consecutive @ instructions (-5 each)
    if (curr.kind === 'A' && next && next.kind === 'A') {
      deductions += 5;
      flaggedConsecutiveA.add(i);
      tips.push({
        severity: 'warning',
        category: 'hygiene',
        line: curr.sourceLine,
        deduction: 5,
        message: `Line ${curr.sourceLine}: Redundant consecutive A-instruction '${curr.rawText}' is immediately overwritten by '${next.rawText}' on line ${next.sourceLine}.`,
      });
    }

    // 2. No-op C-instructions (-5 each)
    if (curr.kind === 'C' && !curr.jump) {
      const isSelfMove =
        (curr.dest === 'D' && curr.comp === 'D') ||
        (curr.dest === 'A' && curr.comp === 'A') ||
        (curr.dest === 'M' && curr.comp === 'M');
      const isDiscarded = curr.dest === null;

      if (isSelfMove || isDiscarded) {
        deductions += 5;
        flaggedNoOp.add(i);
        tips.push({
          severity: 'warning',
          category: 'hygiene',
          line: curr.sourceLine,
          deduction: 5,
          message: isSelfMove
            ? `Line ${curr.sourceLine}: No-op instruction '${curr.rawText}' copies a register to itself without jumping.`
            : `Line ${curr.sourceLine}: No-op instruction '${curr.rawText}' computes a value without writing a destination or jumping.`,
        });
      }
    }

    // 3. Redundant jump targeting the next ROM instruction (-4 each)
    if (curr.kind === 'C' && curr.jump && !terminationSet.has(i)) {
      if (knownA !== null && knownA === i + 1) {
        deductions += 4;
        tips.push({
          severity: 'warning',
          category: 'hygiene',
          line: curr.sourceLine,
          deduction: 4,
          message: `Line ${curr.sourceLine}: Redundant jump '${curr.rawText}' targets the immediately following instruction (ROM ${i + 1}).`,
        });
      }
    }

    // 4. Overwritten D or A before read (-3 each)
    if (next && !flaggedConsecutiveA.has(i) && !flaggedNoOp.has(i)) {
      const currCanFallThroughOnly = curr.kind === 'A' || !curr.jump;
      if (currCanFallThroughOnly) {
        if (
          curr.kind === 'C' &&
          destWritesD(curr.dest) &&
          next.kind === 'C' &&
          destWritesD(next.dest) &&
          next.comp !== undefined &&
          !compReadsD(next.comp)
        ) {
          deductions += 3;
          tips.push({
            severity: 'warning',
            category: 'hygiene',
            line: curr.sourceLine,
            deduction: 3,
            message: `Line ${curr.sourceLine}: Register D set by '${curr.rawText}' is immediately overwritten by '${next.rawText}' on line ${next.sourceLine} without being read.`,
          });
        }

        const currWritesA = curr.kind === 'A' || (curr.kind === 'C' && destWritesA(curr.dest));
        if (currWritesA) {
          if (curr.kind === 'C' && next.kind === 'A') {
            deductions += 3;
            tips.push({
              severity: 'warning',
              category: 'hygiene',
              line: curr.sourceLine,
              deduction: 3,
              message: `Line ${curr.sourceLine}: Register A set by '${curr.rawText}' is immediately overwritten by '${next.rawText}' on line ${next.sourceLine} without being used.`,
            });
          } else if (
            next.kind === 'C' &&
            destWritesA(next.dest) &&
            !next.jump &&
            next.comp !== undefined &&
            !compReadsA(next.comp) &&
            !compReadsM(next.comp) &&
            !destWritesM(next.dest)
          ) {
            deductions += 3;
            tips.push({
              severity: 'warning',
              category: 'hygiene',
              line: curr.sourceLine,
              deduction: 3,
              message: `Line ${curr.sourceLine}: Register A set by '${curr.rawText}' is immediately overwritten by '${next.rawText}' on line ${next.sourceLine} without being used.`,
            });
          }
        }
      }
    }

    if (curr.kind === 'A') {
      knownA = curr.aValue ?? null;
    } else if (destWritesA(curr.dest)) {
      knownA = null;
    }
  }

  return {
    score: clamp(35 - deductions, 0, 35),
    tips,
    issueCount: tips.length,
  };
}

function hasCalibratedTargets(
  targets?: EfficiencyTargets
): targets is EfficiencyTargets & {
  parSize: number;
  optimalSize: number;
  parCycles: number;
  optimalCycles: number;
} {
  return (
    targets !== undefined &&
    targets.parSize !== undefined &&
    targets.optimalSize !== undefined &&
    targets.parCycles !== undefined &&
    targets.optimalCycles !== undefined
  );
}

export function gradeEfficiency(
  program: AssembleResult,
  telemetry: EfficiencyTelemetryInput,
  testSamples: PerTestBudgetSample[],
  targets?: EfficiencyTargets,
  scoredCyclesOverride?: number
): EfficiencyReport {
  const romSize = program.rom.length;
  const numTests = Math.max(1, testSamples.length);
  const totalCycles = scoredCyclesOverride !== undefined ? scoredCyclesOverride : telemetry.totalCycles;
  const avgCycles = Math.round(totalCycles / numTests);
  const terminationSet = new Set<number>(telemetry.terminationLoopAddresses);

  const hygiene = analyzeCodeHygiene(program, terminationSet);

  if (hasCalibratedTargets(targets)) {
    const base = targets.correctnessBase ?? 0;
    const axisMax = (100 - base) / 2; // 50 in Workbench, 25 when correctnessBase === 50

    const rawSizeScore = computeCalibratedAxisScore(
      romSize,
      targets.optimalSize,
      targets.parSize,
      axisMax
    );
    const rawSpeedScore = computeCalibratedAxisScore(
      totalCycles,
      targets.optimalCycles,
      targets.parCycles,
      axisMax
    );
    const sizeScore = Math.round(rawSizeScore * 10) / 10;
    const speedScore = Math.round(rawSpeedScore * 10) / 10;
    const totalScore = Math.round(clamp(base + rawSizeScore + rawSpeedScore, base, 100));

    const tips: EfficiencyTip[] = [...hygiene.tips];
    if (romSize > targets.optimalSize) {
      tips.push({
        severity: romSize > targets.parSize ? 'warning' : 'info',
        category: 'calibrated',
        message: `ROM size is ${romSize} instructions (optimal <= ${targets.optimalSize}, par = ${targets.parSize}).`,
      });
    }
    if (totalCycles > targets.optimalCycles) {
      tips.push({
        severity: totalCycles > targets.parCycles ? 'warning' : 'info',
        category: 'calibrated',
        message: `Total cycles across suite: ${totalCycles.toLocaleString()} (optimal <= ${targets.optimalCycles.toLocaleString()}, par = ${targets.parCycles.toLocaleString()}).`,
      });
    }

    const metrics: EfficiencyMetric[] = [];
    if (base > 0) {
      metrics.push({
        id: 'correctness',
        label: 'Correctness Base',
        score: base,
        maxScore: base,
        detail: 'All tests passed',
      });
    }
    metrics.push(
      {
        id: 'calibrated-size',
        label: 'ROM Size Score',
        score: sizeScore,
        maxScore: axisMax,
        detail: `${romSize} instr (optimal <= ${targets.optimalSize}, par ${targets.parSize})`,
      },
      {
        id: 'calibrated-speed',
        label: 'Execution Speed Score',
        score: speedScore,
        maxScore: axisMax,
        detail: `${totalCycles.toLocaleString()} cycles (optimal <= ${targets.optimalCycles.toLocaleString()}, par ${targets.parCycles.toLocaleString()})`,
      }
    );

    return {
      mode: 'calibrated',
      score: totalScore,
      tier: getRatingTier(totalScore),
      romSize,
      totalCycles,
      avgCycles,
      calibratedTargets: {
        parSize: targets.parSize,
        optimalSize: targets.optimalSize,
        parCycles: targets.parCycles,
        optimalCycles: targets.optimalCycles,
        correctnessBase: base > 0 ? base : undefined,
      },
      metrics,
      tips,
    };
  }

  // ===== Automatic Analyzer Mode (0..100 across 4 categories) =====
  const tips: EfficiencyTip[] = [...hygiene.tips];
  const hygieneScore = hygiene.score;

  // 2. Reachability / Dead Code (20 pts)
  const staticReachable = computeStaticallyReachable(program);
  let effectiveCount = 0;
  let coveredCount = 0;
  let staticallyReachableEffective = 0;
  const deadStaticLines: number[] = [];
  const unexecutedReachableLines: number[] = [];

  for (let i = 0; i < romSize; i++) {
    if (terminationSet.has(i)) continue;
    effectiveCount++;
    const executed = (telemetry.romExecCounts[i] ?? 0) > 0;
    const isReachable = staticReachable.has(i);
    if (isReachable) staticallyReachableEffective++;

    if (executed) {
      coveredCount++;
    } else if (!isReachable) {
      deadStaticLines.push(program.romToLine[i]);
    } else {
      unexecutedReachableLines.push(program.romToLine[i]);
    }
  }

  let reachabilityScore = 20;
  let reachabilityDetail = '100% of ROM executed';
  if (effectiveCount > 0) {
    const coveredRatio = coveredCount / effectiveCount;
    const staticReachRatio = staticallyReachableEffective / effectiveCount;
    const effectiveRatio =
      testSamples.length === 1
        ? 0.75 * staticReachRatio + 0.25 * coveredRatio
        : 0.1 * staticReachRatio + 0.9 * coveredRatio;

    reachabilityScore = clamp(Math.round(20 * effectiveRatio * 10) / 10, 0, 20);
    const pct = Math.round(coveredRatio * 100);
    reachabilityDetail = `${coveredCount}/${effectiveCount} instructions executed (${pct}%)`;

    if (deadStaticLines.length > 0) {
      const uniqueLines = Array.from(new Set(deadStaticLines));
      const preview = uniqueLines.slice(0, 6).join(', ');
      const suffix = uniqueLines.length > 6 ? ` (+${uniqueLines.length - 6} more)` : '';
      tips.push({
        severity: 'warning',
        category: 'reachability',
        line: uniqueLines[0],
        lines: uniqueLines,
        message: `Unreachable dead code detected (${deadStaticLines.length} instruction${deadStaticLines.length === 1 ? '' : 's'}) at line${uniqueLines.length === 1 ? '' : 's'} ${preview}${suffix}.`,
      });
    }

    if (unexecutedReachableLines.length > 0 && testSamples.length >= 2) {
      const uniqueLines = Array.from(new Set(unexecutedReachableLines));
      const preview = uniqueLines.slice(0, 5).join(', ');
      const suffix = uniqueLines.length > 5 ? ` (+${uniqueLines.length - 5} more)` : '';
      tips.push({
        severity: 'info',
        category: 'reachability',
        line: uniqueLines[0],
        lines: uniqueLines,
        message: `${unexecutedReachableLines.length} statically reachable instruction${unexecutedReachableLines.length === 1 ? '' : 's'} never ran across ${testSamples.length} tests (lines ${preview}${suffix}) — remove unused branches or add test coverage.`,
      });
    }
  }

  // 3. Dynamic Control-Flow Overhead (25 pts)
  let controlFlowScore = 25;
  let controlFlowDetail = 'Tight control flow';
  if (telemetry.totalCycles > 0) {
    const jumpRatio = telemetry.totalJumpsExecuted / telemetry.totalCycles;
    const aRatio = telemetry.totalAInstructions / telemetry.totalCycles;
    const jumpsPerUsefulOp =
      telemetry.totalJumpsExecuted / Math.max(1, telemetry.totalAluMemOps);

    let jumpSubScore: number;
    if (jumpRatio <= 0.18) {
      jumpSubScore = 15;
    } else if (jumpRatio >= 0.45) {
      jumpSubScore = 0;
    } else {
      jumpSubScore = 15 * (1 - (jumpRatio - 0.18) / (0.45 - 0.18));
    }

    let aSubScore: number;
    if (aRatio <= 0.52) {
      aSubScore = 10;
    } else if (aRatio >= 0.75) {
      aSubScore = 0;
    } else {
      aSubScore = 10 * (1 - (aRatio - 0.52) / (0.75 - 0.52));
    }

    controlFlowScore = clamp(Math.round((jumpSubScore + aSubScore) * 10) / 10, 0, 25);
    controlFlowDetail = `${Math.round(jumpRatio * 100)}% jumps, ${Math.round(aRatio * 100)}% @-loads`;

    if (jumpRatio > 0.2 || jumpsPerUsefulOp > 0.85) {
      tips.push({
        severity: jumpRatio > 0.28 ? 'warning' : 'info',
        category: 'control-flow',
        message: `High dynamic jump overhead (${Math.round(jumpRatio * 100)}% of cycles are jumps, ${jumpsPerUsefulOp.toFixed(2)} jumps per ALU/memory write). Consider bottom-tested loops or combining updates like MD=M-1 before branching.`,
      });
    }
    if (aRatio > 0.54) {
      tips.push({
        severity: aRatio > 0.62 ? 'warning' : 'info',
        category: 'control-flow',
        message: `High A-instruction load ratio (${Math.round(aRatio * 100)}% of executed cycles are '@' instructions). Reuse the A register for consecutive operations on the same address and eliminate redundant '@' loads.`,
      });
    }
  }

  // 4. Compactness & Cycle Headroom (20 pts)
  let romCompactScore: number;
  if (romSize <= 100) {
    romCompactScore = 10;
  } else if (romSize <= 500) {
    romCompactScore = 10 - 5 * ((romSize - 100) / 400);
  } else if (romSize <= 2000) {
    romCompactScore = 5 * (1 - (romSize - 500) / 1500);
  } else {
    romCompactScore = 0;
  }

  // Never penalize timed/continuous I/O tests under Cycle Headroom
  const haltSamples = testSamples.filter((s) => !s.isTimed);

  let avgBudgetUsage = 0;
  let peakBudgetUsage = 0;
  let headroomScore = 10;
  let compactnessDetail: string;

  if (haltSamples.length > 0) {
    let sumUsage = 0;
    for (const s of haltSamples) {
      const ratio = s.cycles / Math.max(1, s.maxCycles);
      sumUsage += ratio;
      if (ratio > peakBudgetUsage) peakBudgetUsage = ratio;
    }
    avgBudgetUsage = sumUsage / haltSamples.length;
    const effectiveUsage = 0.6 * avgBudgetUsage + 0.4 * peakBudgetUsage;

    if (effectiveUsage <= 0.1) {
      headroomScore = 10;
    } else if (effectiveUsage <= 0.5) {
      headroomScore = 10 - 4 * ((effectiveUsage - 0.1) / 0.4);
    } else if (effectiveUsage < 1) {
      headroomScore = 6 * (1 - (effectiveUsage - 0.5) / 0.5);
    } else {
      headroomScore = 0;
    }
    compactnessDetail = `${romSize} ROM instr, peak ${Math.round(peakBudgetUsage * 100)}% of cycle budget`;
  } else {
    headroomScore = 10;
    compactnessDetail = `${romSize} ROM instr, timed/continuous I/O mode`;
  }

  const compactnessScore = clamp(Math.round((romCompactScore + headroomScore) * 10) / 10, 0, 20);

  if (romSize > 250) {
    tips.push({
      severity: romSize > 600 ? 'warning' : 'info',
      category: 'compactness',
      message: `Large ROM footprint (${romSize} instructions). Avoid excessive manual loop unrolling or duplicated code blocks.`,
    });
  }
  if (haltSamples.length > 0 && peakBudgetUsage > 0.5) {
    tips.push({
      severity: peakBudgetUsage > 0.75 ? 'warning' : 'info',
      category: 'compactness',
      message: `Peak test used ${Math.round(peakBudgetUsage * 100)}% of its maxCycles budget. Consider tightening inner loops or choosing a lower-complexity algorithm.`,
    });
  }

  const totalScore = Math.round(
    clamp(hygieneScore + reachabilityScore + controlFlowScore + compactnessScore, 0, 100)
  );

  return {
    mode: 'automatic',
    score: totalScore,
    tier: getRatingTier(totalScore),
    romSize,
    totalCycles: telemetry.totalCycles,
    avgCycles,
    metrics: [
      {
        id: 'hygiene',
        label: 'Code Hygiene & Redundancy',
        score: hygieneScore,
        maxScore: 35,
        detail:
          hygiene.issueCount === 0
            ? 'No redundant patterns detected'
            : `${hygiene.issueCount} wasteful pattern${hygiene.issueCount === 1 ? '' : 's'} detected`,
      },
      {
        id: 'reachability',
        label: 'Reachability / Dead Code',
        score: reachabilityScore,
        maxScore: 20,
        detail: reachabilityDetail,
      },
      {
        id: 'control-flow',
        label: 'Dynamic Control-Flow Overhead',
        score: controlFlowScore,
        maxScore: 25,
        detail: controlFlowDetail,
      },
      {
        id: 'compactness',
        label: 'Compactness & Cycle Headroom',
        score: compactnessScore,
        maxScore: 20,
        detail: compactnessDetail,
      },
    ],
    tips,
  };
}
