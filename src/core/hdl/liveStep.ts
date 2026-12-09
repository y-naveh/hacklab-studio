import { ChipSimulator, HdlLiveSignalSnapshot } from './simulator';
import { maskBits } from './standardChips';
import { HdlTestStep } from './types';

export interface PinExpectationCheck {
  expected: number | '*';
  actual: number;
  pass: boolean;
}

export interface LiveStepExecutionResult {
  pass: boolean;
  checks: Record<string, PinExpectationCheck>;
  keyboardUpdated: number | null;
  resetOccurred: boolean;
}

export interface FirstFailSearchResult {
  foundFail: boolean;
  stepIndex: number;
  totalSteps: number;
  pass: boolean;
  stepLabel: string | null;
  checks: Record<string, PinExpectationCheck>;
  activeKey: number;
  prevSnapshot: HdlLiveSignalSnapshot | null;
  snapshot: HdlLiveSignalSnapshot;
}

/**
 * Executes a single declarative HDL test step on a live ChipSimulator
 * and returns per-output expectation checks and pass/fail status.
 */
export function executeLiveHdlTestStep(
  sim: ChipSimulator,
  step: HdlTestStep
): LiveStepExecutionResult {
  let resetOccurred = false;
  let keyboardUpdated: number | null = null;

  if (step.resetBefore) {
    sim.reset();
    resetOccurred = true;
  }
  if (step.loadRom) {
    sim.loadRom(step.loadRom.program);
  }
  if (step.setRam) {
    for (const [addr, val] of Object.entries(step.setRam)) {
      sim.setRam(Number(addr), val);
    }
  }
  if (step.setScreen) {
    for (const [addr, val] of Object.entries(step.setScreen)) {
      sim.setScreen(Number(addr), val);
    }
  }
  if (step.setKeyboard !== undefined) {
    sim.setKeyboard(step.setKeyboard);
    keyboardUpdated = step.setKeyboard;
  }
  if (step.set) {
    for (const [pin, val] of Object.entries(step.set)) {
      sim.setInput(pin, val);
    }
  }

  switch (step.action) {
    case 'eval':
      sim.eval();
      break;
    case 'tick':
      sim.tick();
      break;
    case 'tock':
      sim.tock();
      break;
    case 'ticktock':
      sim.tickTock();
      break;
    case 'cycles':
      sim.runCycles(step.cycles ?? 1);
      break;
  }

  let stepPass = true;
  const checks: Record<string, PinExpectationCheck> = {};

  for (const outPin of sim.outputs) {
    const exp = step.expect?.[outPin.name];
    if (exp !== undefined) {
      const actual = sim.getOutput(outPin.name);
      const pass =
        exp === '*' || (actual & maskBits(outPin.width)) === (exp & maskBits(outPin.width));
      if (!pass) stepPass = false;
      checks[outPin.name] = { expected: exp, actual, pass };
    }
  }

  if (step.expectRam) {
    for (const [addrStr, expVal] of Object.entries(step.expectRam)) {
      const actual = sim.getRam(Number(addrStr));
      if ((actual & 0xffff) !== (expVal & 0xffff)) stepPass = false;
    }
  }
  if (step.expectScreen) {
    for (const [addrStr, expVal] of Object.entries(step.expectScreen)) {
      const actual = sim.getScreen(Number(addrStr));
      if ((actual & 0xffff) !== (expVal & 0xffff)) stepPass = false;
    }
  }
  if (step.expectReg) {
    const regs = sim.getCpuRegisters() ?? { A: 0, D: 0, PC: 0 };
    if (step.expectReg.A !== undefined && (regs.A & 0xffff) !== (step.expectReg.A & 0xffff)) {
      stepPass = false;
    }
    if (step.expectReg.D !== undefined && (regs.D & 0xffff) !== (step.expectReg.D & 0xffff)) {
      stepPass = false;
    }
    if (step.expectReg.PC !== undefined && (regs.PC & 0x7fff) !== (step.expectReg.PC & 0x7fff)) {
      stepPass = false;
    }
  }

  return {
    pass: stepPass,
    checks,
    keyboardUpdated,
    resetOccurred,
  };
}

/**
 * Resets the live simulator and advances through testSteps until the first failing step,
 * stopping right on that failing step for live inspection (or completing cleanly if all pass).
 */
export function runLiveSimToFirstFail(
  sim: ChipSimulator,
  steps: HdlTestStep[]
): FirstFailSearchResult {
  sim.reset();
  let activeKey = 0;

  if (steps.length === 0) {
    return {
      foundFail: false,
      stepIndex: -1,
      totalSteps: 0,
      pass: true,
      stepLabel: null,
      checks: {},
      activeKey: 0,
      prevSnapshot: null,
      snapshot: sim.getLiveSignalSnapshot(),
    };
  }

  let prevSnap: HdlLiveSignalSnapshot | null = null;
  let lastChecks: Record<string, PinExpectationCheck> = {};

  for (let i = 0; i < steps.length; i++) {
    prevSnap = sim.getLiveSignalSnapshot();
    const res = executeLiveHdlTestStep(sim, steps[i]);
    if (res.resetOccurred) activeKey = 0;
    if (res.keyboardUpdated !== null) activeKey = res.keyboardUpdated;
    lastChecks = res.checks;

    if (!res.pass) {
      return {
        foundFail: true,
        stepIndex: i,
        totalSteps: steps.length,
        pass: false,
        stepLabel: steps[i].label ?? `Step ${i + 1}`,
        checks: res.checks,
        activeKey,
        prevSnapshot: prevSnap,
        snapshot: sim.getLiveSignalSnapshot(),
      };
    }
  }

  return {
    foundFail: false,
    stepIndex: steps.length - 1,
    totalSteps: steps.length,
    pass: true,
    stepLabel: `All ${steps.length} step${steps.length === 1 ? '' : 's'} passed`,
    checks: lastChecks,
    activeKey,
    prevSnapshot: prevSnap,
    snapshot: sim.getLiveSignalSnapshot(),
  };
}
