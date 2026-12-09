import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  executeLiveHdlTestStep,
  FirstFailSearchResult,
  PinExpectationCheck,
  runLiveSimToFirstFail,
} from '../../core/hdl/liveStep';
import {
  ChipSimulator,
  compileHDL,
  CompileOptions,
  HdlLiveSignalSnapshot,
} from '../../core/hdl/simulator';
import { Diagnostic, HdlTestStep, RomPreset } from '../../core/hdl/types';

export type { FirstFailSearchResult, PinExpectationCheck };

export interface UseHdlLiveSimParams {
  source: string;
  compileOptions?: CompileOptions;
  testSteps?: HdlTestStep[];
  enableJumpToFail?: boolean;
}

export interface HdlLiveSimController {
  simulator: ChipSimulator | null;
  compiled: boolean;
  diagnostics: Diagnostic[];
  gateCost: number;
  criticalDepth: number;
  errorCount: number;
  version: number;
  snapshot: HdlLiveSignalSnapshot | null;
  prevSnapshot: HdlLiveSignalSnapshot | null;
  activeKey: number;

  // Manual simulation controls
  setInput: (pin: string, value: number) => void;
  eval: () => void;
  tick: () => void;
  tock: () => void;
  tickTock: () => void;
  runCycles: (count: number) => void;
  reset: () => void;
  loadRomPreset: (preset: RomPreset) => void;
  setRam: (addr: number, value: number) => void;
  setKeyboard: (code: number) => void;

  // Step-by-step test runner state & actions
  testSteps: HdlTestStep[];
  currentStepIndex: number;
  lastStepStatus: 'idle' | 'pass' | 'fail';
  lastStepLabel: string | null;
  outputChecks: Record<string, PinExpectationCheck>;
  isPlaying: boolean;
  playSpeedMs: number;
  pauseOnFail: boolean;
  enableJumpToFail: boolean;
  setPlaySpeedMs: (ms: number) => void;
  setPauseOnFail: (pause: boolean) => void;
  stepNextTest: () => boolean;
  jumpToFirstFail: () => FirstFailSearchResult | null;
  resetTestStepper: () => void;
  playTestStepper: () => void;
  pauseTestStepper: () => void;
}

const EMPTY_STEPS: HdlTestStep[] = [];

export function useHdlLiveSim({
  source,
  compileOptions,
  testSteps = EMPTY_STEPS,
  enableJumpToFail = true,
}: UseHdlLiveSimParams): HdlLiveSimController {
  const compileResult = useMemo(
    () => compileHDL(source, compileOptions ?? {}),
    [source, compileOptions]
  );

  const sim = compileResult.ok ? compileResult.simulator : null;
  const simRef = useRef<ChipSimulator | null>(sim);
  simRef.current = sim;

  const [version, setVersion] = useState(0);
  const [snapshot, setSnapshot] = useState<HdlLiveSignalSnapshot | null>(() =>
    sim ? sim.getLiveSignalSnapshot() : null
  );
  const [prevSnapshot, setPrevSnapshot] = useState<HdlLiveSignalSnapshot | null>(null);
  const snapshotRef = useRef<HdlLiveSignalSnapshot | null>(snapshot);
  snapshotRef.current = snapshot;

  const [activeKey, setActiveKey] = useState(0);
  const [currentStepIndex, setCurrentStepIndex] = useState(-1);
  const currentStepIndexRef = useRef(-1);
  currentStepIndexRef.current = currentStepIndex;

  const [lastStepStatus, setLastStepStatus] = useState<'idle' | 'pass' | 'fail'>('idle');
  const [lastStepLabel, setLastStepLabel] = useState<string | null>(null);
  const [outputChecks, setOutputChecks] = useState<Record<string, PinExpectationCheck>>({});
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeedMs, setPlaySpeedMs] = useState(600);
  const [pauseOnFail, setPauseOnFail] = useState(enableJumpToFail);

  // Keep pauseOnFail synced cleanly when the global Jump-to-Fail preference toggles
  useEffect(() => {
    setPauseOnFail(enableJumpToFail);
  }, [enableJumpToFail]);

  const testStepsRef = useRef(testSteps);
  testStepsRef.current = testSteps;
  const pauseOnFailRef = useRef(pauseOnFail);
  pauseOnFailRef.current = pauseOnFail;

  // Reset live snapshot & stepper cleanly whenever compiled simulator changes
  useEffect(() => {
    const nextSnap = sim ? sim.getLiveSignalSnapshot() : null;
    snapshotRef.current = nextSnap;
    setSnapshot(nextSnap);
    setPrevSnapshot(null);
    setActiveKey(0);
    setCurrentStepIndex(-1);
    currentStepIndexRef.current = -1;
    setLastStepStatus('idle');
    setLastStepLabel(null);
    setOutputChecks({});
    setIsPlaying(false);
    setVersion((v) => v + 1);
  }, [sim]);

  // Reset stepper if testSteps list changes (e.g. level switch or test edit)
  useEffect(() => {
    setIsPlaying(false);
    setCurrentStepIndex(-1);
    currentStepIndexRef.current = -1;
    setLastStepStatus('idle');
    setLastStepLabel(null);
    setOutputChecks({});
  }, [testSteps]);

  const commitSimMutation = useCallback((clearTestChecks: boolean) => {
    const curSim = simRef.current;
    if (!curSim) return;
    const prev = snapshotRef.current;
    const next = curSim.getLiveSignalSnapshot();
    setPrevSnapshot(prev);
    snapshotRef.current = next;
    setSnapshot(next);
    if (clearTestChecks) {
      setLastStepStatus('idle');
      setOutputChecks({});
    }
    setVersion((v) => v + 1);
  }, []);

  const setInput = useCallback(
    (pin: string, value: number) => {
      const curSim = simRef.current;
      if (!curSim) return;
      setIsPlaying(false);
      curSim.setInput(pin, value);
      curSim.eval();
      commitSimMutation(true);
    },
    [commitSimMutation]
  );

  const evalChip = useCallback(() => {
    const curSim = simRef.current;
    if (!curSim) return;
    curSim.eval();
    commitSimMutation(true);
  }, [commitSimMutation]);

  const tick = useCallback(() => {
    const curSim = simRef.current;
    if (!curSim) return;
    setIsPlaying(false);
    curSim.tick();
    commitSimMutation(true);
  }, [commitSimMutation]);

  const tock = useCallback(() => {
    const curSim = simRef.current;
    if (!curSim) return;
    setIsPlaying(false);
    curSim.tock();
    commitSimMutation(true);
  }, [commitSimMutation]);

  const tickTock = useCallback(() => {
    const curSim = simRef.current;
    if (!curSim) return;
    setIsPlaying(false);
    curSim.tickTock();
    commitSimMutation(true);
  }, [commitSimMutation]);

  const runCycles = useCallback(
    (count: number) => {
      const curSim = simRef.current;
      if (!curSim) return;
      setIsPlaying(false);
      const n = Math.max(1, Math.min(50000, Math.floor(count) || 1));
      curSim.runCycles(n);
      commitSimMutation(true);
    },
    [commitSimMutation]
  );

  const reset = useCallback(() => {
    const curSim = simRef.current;
    setIsPlaying(false);
    setCurrentStepIndex(-1);
    currentStepIndexRef.current = -1;
    setLastStepStatus('idle');
    setLastStepLabel(null);
    setOutputChecks({});
    setActiveKey(0);
    if (!curSim) return;
    curSim.reset();
    const next = curSim.getLiveSignalSnapshot();
    setPrevSnapshot(null);
    snapshotRef.current = next;
    setSnapshot(next);
    setVersion((v) => v + 1);
  }, []);

  const loadRomPreset = useCallback((preset: RomPreset) => {
    const curSim = simRef.current;
    if (!curSim) return;
    setIsPlaying(false);
    setCurrentStepIndex(-1);
    currentStepIndexRef.current = -1;
    setLastStepStatus('idle');
    setLastStepLabel(null);
    setOutputChecks({});
    curSim.reset();
    curSim.loadRom(preset.program);
    if (preset.initialRam) {
      for (const [k, v] of Object.entries(preset.initialRam)) {
        curSim.setRam(Number(k), v);
      }
    }
    const keyVal = preset.initialKeyboard ?? 0;
    curSim.setKeyboard(keyVal);
    setActiveKey(keyVal);
    const next = curSim.getLiveSignalSnapshot();
    setPrevSnapshot(null);
    snapshotRef.current = next;
    setSnapshot(next);
    setVersion((v) => v + 1);
  }, []);

  const setRam = useCallback(
    (addr: number, value: number) => {
      const curSim = simRef.current;
      if (!curSim) return;
      curSim.setRam(addr, value);
      commitSimMutation(false);
    },
    [commitSimMutation]
  );

  const setKeyboard = useCallback(
    (code: number) => {
      const curSim = simRef.current;
      setActiveKey(code);
      if (!curSim) return;
      curSim.setKeyboard(code);
      commitSimMutation(false);
    },
    [commitSimMutation]
  );

  const stepNextTest = useCallback((): boolean => {
    const curSim = simRef.current;
    const steps = testStepsRef.current;
    if (!curSim || steps.length === 0) {
      setIsPlaying(false);
      return false;
    }

    const nextIdx = currentStepIndexRef.current + 1;
    if (nextIdx >= steps.length) {
      setIsPlaying(false);
      return false;
    }

    const prev = snapshotRef.current;
    const step = steps[nextIdx];
    const exec = executeLiveHdlTestStep(curSim, step);
    if (exec.resetOccurred) setActiveKey(0);
    if (exec.keyboardUpdated !== null) setActiveKey(exec.keyboardUpdated);

    const nextSnap = curSim.getLiveSignalSnapshot();
    setPrevSnapshot(prev);
    snapshotRef.current = nextSnap;
    setSnapshot(nextSnap);
    currentStepIndexRef.current = nextIdx;
    setCurrentStepIndex(nextIdx);
    setLastStepStatus(exec.pass ? 'pass' : 'fail');
    setLastStepLabel(step.label ?? `Step ${nextIdx + 1}`);
    setOutputChecks(exec.checks);
    setVersion((v) => v + 1);

    if ((!exec.pass && pauseOnFailRef.current) || nextIdx >= steps.length - 1) {
      setIsPlaying(false);
    }

    return exec.pass;
  }, []);

  const jumpToFirstFail = useCallback((): FirstFailSearchResult | null => {
    const curSim = simRef.current;
    const steps = testStepsRef.current;
    setIsPlaying(false);
    if (!curSim || steps.length === 0) return null;

    const result = runLiveSimToFirstFail(curSim, steps);
    setActiveKey(result.activeKey);
    setPrevSnapshot(result.prevSnapshot);
    snapshotRef.current = result.snapshot;
    setSnapshot(result.snapshot);
    currentStepIndexRef.current = result.stepIndex;
    setCurrentStepIndex(result.stepIndex);
    setLastStepStatus(result.pass ? 'pass' : 'fail');
    setLastStepLabel(result.stepLabel);
    setOutputChecks(result.checks);
    setVersion((v) => v + 1);
    return result;
  }, []);

  const stepNextTestRef = useRef(stepNextTest);
  stepNextTestRef.current = stepNextTest;

  const resetTestStepper = useCallback(() => {
    reset();
  }, [reset]);

  const playTestStepper = useCallback(() => {
    if (!simRef.current || testStepsRef.current.length === 0) return;
    if (currentStepIndexRef.current >= testStepsRef.current.length - 1) {
      reset();
    }
    setIsPlaying(true);
    // Execute the first step immediately for snappy visual feedback
    stepNextTestRef.current();
  }, [reset]);

  const pauseTestStepper = useCallback(() => {
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      stepNextTestRef.current();
    }, Math.max(150, Math.min(2000, playSpeedMs)));
    return () => window.clearInterval(id);
  }, [isPlaying, playSpeedMs]);

  const errorCount = useMemo(
    () => compileResult.diagnostics.filter((d) => d.severity === 'error').length,
    [compileResult.diagnostics]
  );

  return {
    simulator: sim,
    compiled: compileResult.ok && sim !== null,
    diagnostics: compileResult.diagnostics,
    gateCost: compileResult.gateCost,
    criticalDepth: compileResult.criticalDepth,
    errorCount,
    version,
    snapshot,
    prevSnapshot,
    activeKey,

    setInput,
    eval: evalChip,
    tick,
    tock,
    tickTock,
    runCycles,
    reset,
    loadRomPreset,
    setRam,
    setKeyboard,

    testSteps,
    currentStepIndex,
    lastStepStatus,
    lastStepLabel,
    outputChecks,
    isPlaying,
    playSpeedMs,
    pauseOnFail,
    enableJumpToFail,
    setPlaySpeedMs,
    setPauseOnFail,
    stepNextTest,
    jumpToFirstFail,
    resetTestStepper,
    playTestStepper,
    pauseTestStepper,
  };
}
