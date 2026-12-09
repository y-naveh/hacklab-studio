import { isStandardChipName } from './standardChips';
import {
  HdlEfficiencyTargets,
  HdlTestAction,
  HdlTestStep,
  HdlTestSuite,
  StandardChipName,
} from './types';

export interface HdlTestParseError {
  line?: number;
  message: string;
}

export interface HdlTestParseResult {
  ok: boolean;
  format: 'hdltest' | 'json';
  suite?: HdlTestSuite;
  errors: HdlTestParseError[];
}

let hdlStepIdCounter = 0;
export function createHdlStepId(): string {
  hdlStepIdCounter += 1;
  return `hstep-${Date.now().toString(36)}-${hdlStepIdCounter.toString(36)}`;
}

export function parseHdlIntLiteral(
  raw: string
): { ok: true; value: number } | { ok: false; error: string } {
  const t = raw.trim();
  if (t.length === 0) return { ok: false, error: 'Missing numeric literal.' };
  if (t === 'true') return { ok: true, value: 0xffff };
  if (t === 'false') return { ok: true, value: 0 };

  if (/^%B[01]+$/i.test(t)) {
    const bits = t.slice(2);
    if (bits.length > 16) return { ok: false, error: `Binary literal '${t}' exceeds 16 bits.` };
    return { ok: true, value: Number.parseInt(bits, 2) & 0xffff };
  }
  if (/^0[bB][01]+$/.test(t)) {
    const bits = t.slice(2);
    if (bits.length > 16) return { ok: false, error: `Binary literal '${t}' exceeds 16 bits.` };
    return { ok: true, value: Number.parseInt(bits, 2) & 0xffff };
  }
  if (/^%X[0-9a-fA-F]+$/i.test(t)) {
    const v = Number.parseInt(t.slice(2), 16);
    if (v > 0xffff) return { ok: false, error: `Hex literal '${t}' exceeds 16 bits.` };
    return { ok: true, value: v & 0xffff };
  }
  if (/^[+-]?0[xX][0-9a-fA-F]+$/.test(t)) {
    const isNeg = t.startsWith('-');
    const clean = t.replace(/^[+-]/, '');
    const v = Number.parseInt(clean.slice(2), 16);
    if (isNeg) {
      if (-v < -32768) return { ok: false, error: `Hex literal '${t}' out of 16-bit range.` };
      return { ok: true, value: (-v) & 0xffff };
    }
    if (v > 0xffff) return { ok: false, error: `Hex literal '${t}' exceeds 16 bits.` };
    return { ok: true, value: v & 0xffff };
  }
  if (/^[+-]?\d+$/.test(t)) {
    const n = Number(t);
    if (!Number.isSafeInteger(n) || n < -32768 || n > 65535) {
      return { ok: false, error: `Integer '${t}' out of 16-bit range (-32768..65535).` };
    }
    return { ok: true, value: n & 0xffff };
  }
  return { ok: false, error: `Invalid numeric literal '${t}'.` };
}

function stripInlineComment(line: string): string {
  const s = line.indexOf('//');
  const h = line.indexOf('#');
  let cut = line.length;
  if (s !== -1 && s < cut) cut = s;
  if (h !== -1 && h < cut) cut = h;
  return line.slice(0, cut).trim();
}

function parsePinAssigns(
  rest: string,
  allowWildcard: boolean,
  line: number,
  errors: HdlTestParseError[]
): Record<string, number | '*'> {
  const out: Record<string, number | '*'> = {};
  if (!rest.trim()) return out;
  for (const part of rest.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      errors.push({ line, message: `Malformed assignment '${trimmed}' (expected pin=value).` });
      continue;
    }
    const pin = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(pin)) {
      errors.push({ line, message: `Invalid pin name '${pin}'.` });
      continue;
    }
    if (allowWildcard && rawVal === '*') {
      out[pin] = '*';
      continue;
    }
    const parsed = parseHdlIntLiteral(rawVal);
    if (!parsed.ok) {
      errors.push({ line, message: `${pin}: ${parsed.error}` });
      continue;
    }
    out[pin] = parsed.value;
  }
  return out;
}

function parseAddrAssigns(
  rest: string,
  line: number,
  errors: HdlTestParseError[]
): Record<number, number> {
  const out: Record<number, number> = {};
  if (!rest.trim()) return out;
  for (const part of rest.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      errors.push({ line, message: `Malformed memory assignment '${trimmed}' (expected addr=value).` });
      continue;
    }
    const rawAddr = trimmed.slice(0, eq).trim().replace(/^RAM\[(\d+)\]$/i, '$1');
    const rawVal = trimmed.slice(eq + 1).trim();
    const addr = Number(rawAddr);
    if (!Number.isInteger(addr) || addr < 0 || addr > 32767) {
      errors.push({ line, message: `Invalid memory address '${rawAddr}'.` });
      continue;
    }
    const parsed = parseHdlIntLiteral(rawVal);
    if (!parsed.ok) {
      errors.push({ line, message: `Addr ${addr}: ${parsed.error}` });
      continue;
    }
    out[addr] = parsed.value;
  }
  return out;
}

export function parseHdlTestFile(content: string): HdlTestParseResult {
  const lines = content.split(/\r?\n/);
  const errors: HdlTestParseError[] = [];

  let name: string | undefined;
  let chipName: string | undefined;
  let allowedParts: StandardChipName[] | undefined;
  const maxPartInstances: Partial<Record<StandardChipName, number>> = {};
  const targetsRaw: Partial<HdlEfficiencyTargets> = {};
  const steps: HdlTestStep[] = [];
  let current: HdlTestStep | null = null;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawTrimmed = lines[i].trim();
    if (!rawTrimmed || rawTrimmed.startsWith('#') || rawTrimmed.startsWith('//')) continue;

    // STEP / TEST header
    const stepMatch = /^(?:STEP|TEST)(?:\s*:?\s*(.*))?$/i.exec(rawTrimmed);
    if (stepMatch && (/^(?:STEP|TEST)(?:[\s:]|$)/i.test(rawTrimmed))) {
      const label = (stepMatch[1] ?? '').split('//')[0].trim() || `Step ${steps.length + 1}`;
      current = {
        id: createHdlStepId(),
        label,
        action: 'eval',
      };
      steps.push(current);
      continue;
    }

    const cleaned = stripInlineComment(rawTrimmed);
    if (!cleaned) continue;

    // Standalone action directives inside a step
    const upper = cleaned.toUpperCase();
    if (upper === 'RESET') {
      if (!current) {
        errors.push({ line: lineNum, message: 'RESET must appear inside a STEP/TEST block.' });
      } else {
        current.resetBefore = true;
      }
      continue;
    }
    if (upper === 'EVAL' || upper === 'TICK' || upper === 'TOCK' || upper === 'TICKTOCK') {
      if (!current) {
        errors.push({ line: lineNum, message: `${upper} must appear inside a STEP/TEST block.` });
      } else {
        current.action = upper.toLowerCase() as HdlTestAction;
      }
      continue;
    }
    const cyclesMatch = /^CYCLES\s*:?\s*(\d+)$/i.exec(cleaned);
    if (cyclesMatch) {
      if (!current) {
        errors.push({ line: lineNum, message: 'CYCLES must appear inside a STEP/TEST block.' });
      } else {
        current.action = 'cycles';
        current.cycles = Math.max(1, Number(cyclesMatch[1]));
      }
      continue;
    }

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx === -1) {
      errors.push({ line: lineNum, message: `Unrecognized line '${cleaned}'.` });
      continue;
    }
    const directive = cleaned.slice(0, colonIdx).trim().toUpperCase();
    const rest = cleaned.slice(colonIdx + 1).trim();

    switch (directive) {
      case 'NAME':
        name = rawTrimmed.slice(rawTrimmed.indexOf(':') + 1).split('//')[0].trim() || undefined;
        break;
      case 'CHIP':
        chipName = rest || undefined;
        break;
      case 'ALLOWED_PARTS': {
        const list = rest
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const valid: StandardChipName[] = [];
        for (const p of list) {
          if (!isStandardChipName(p)) {
            errors.push({ line: lineNum, message: `Unknown standard chip '${p}' in ALLOWED_PARTS.` });
          } else {
            valid.push(p);
          }
        }
        allowedParts = valid;
        break;
      }
      case 'MAX_PARTS': {
        for (const item of rest.split(',')) {
          const t = item.trim();
          if (!t) continue;
          const eq = t.indexOf('=');
          if (eq === -1) {
            errors.push({ line: lineNum, message: `Malformed MAX_PARTS entry '${t}' (expected Chip=N).` });
            continue;
          }
          const pName = t.slice(0, eq).trim();
          const count = Number(t.slice(eq + 1).trim());
          if (!isStandardChipName(pName)) {
            errors.push({ line: lineNum, message: `Unknown standard chip '${pName}' in MAX_PARTS.` });
          } else if (!Number.isInteger(count) || count < 0) {
            errors.push({ line: lineNum, message: `Invalid instance limit for '${pName}'.` });
          } else {
            maxPartInstances[pName] = count;
          }
        }
        break;
      }
      case 'PAR_GATES':
      case 'OPTIMAL_GATES':
      case 'PAR_DEPTH':
      case 'OPTIMAL_DEPTH': {
        const n = Number(rest);
        if (!Number.isFinite(n) || n < 1) {
          errors.push({ line: lineNum, message: `${directive} must be a positive number.` });
        } else {
          if (directive === 'PAR_GATES') targetsRaw.parGates = n;
          if (directive === 'OPTIMAL_GATES') targetsRaw.optimalGates = n;
          if (directive === 'PAR_DEPTH') targetsRaw.parDepth = n;
          if (directive === 'OPTIMAL_DEPTH') targetsRaw.optimalDepth = n;
        }
        break;
      }
      case 'IN':
      case 'SET': {
        if (!current) {
          errors.push({ line: lineNum, message: `${directive}: must appear inside a STEP/TEST block.` });
        } else {
          const assigned = parsePinAssigns(rest, false, lineNum, errors);
          current.set = { ...(current.set ?? {}), ...(assigned as Record<string, number>) };
        }
        break;
      }
      case 'ACTION': {
        if (!current) {
          errors.push({ line: lineNum, message: 'ACTION: must appear inside a STEP/TEST block.' });
        } else {
          const m = /^(eval|tick|tock|ticktock|cycles)(?:\s+(\d+))?$/i.exec(rest);
          if (!m) {
            errors.push({ line: lineNum, message: `Invalid ACTION '${rest}'.` });
          } else {
            current.action = m[1].toLowerCase() as HdlTestAction;
            if (current.action === 'cycles') {
              current.cycles = Math.max(1, Number(m[2] ?? '1'));
            }
          }
        }
        break;
      }
      case 'EXPECT': {
        if (!current) {
          errors.push({ line: lineNum, message: 'EXPECT: must appear inside a STEP/TEST block.' });
        } else {
          const assigned = parsePinAssigns(rest, true, lineNum, errors);
          current.expect = { ...(current.expect ?? {}), ...assigned };
        }
        break;
      }
      case 'SET_RAM': {
        if (!current) {
          errors.push({ line: lineNum, message: 'SET_RAM: must appear inside a STEP/TEST block.' });
        } else {
          current.setRam = { ...(current.setRam ?? {}), ...parseAddrAssigns(rest, lineNum, errors) };
        }
        break;
      }
      case 'SET_SCREEN': {
        if (!current) {
          errors.push({ line: lineNum, message: 'SET_SCREEN: must appear inside a STEP/TEST block.' });
        } else {
          current.setScreen = {
            ...(current.setScreen ?? {}),
            ...parseAddrAssigns(rest, lineNum, errors),
          };
        }
        break;
      }
      case 'SET_KBD': {
        if (!current) {
          errors.push({ line: lineNum, message: 'SET_KBD: must appear inside a STEP/TEST block.' });
        } else {
          const parsed = parseHdlIntLiteral(rest);
          if (!parsed.ok) errors.push({ line: lineNum, message: parsed.error });
          else current.setKeyboard = parsed.value;
        }
        break;
      }
      case 'LOAD_ROM': {
        if (!current) {
          errors.push({ line: lineNum, message: 'LOAD_ROM: must appear inside a STEP/TEST block.' });
        } else {
          const inner = rest.replace(/^\[/, '').replace(/\]$/, '').trim();
          const words: number[] = [];
          if (inner.length > 0) {
            for (const tok of inner.split(',')) {
              const p = parseHdlIntLiteral(tok);
              if (!p.ok) errors.push({ line: lineNum, message: `LOAD_ROM: ${p.error}` });
              else words.push(p.value & 0xffff);
            }
          }
          current.loadRom = { name: 'InlineROM', program: words };
        }
        break;
      }
      case 'EXPECT_RAM': {
        if (!current) {
          errors.push({ line: lineNum, message: 'EXPECT_RAM: must appear inside a STEP/TEST block.' });
        } else {
          current.expectRam = {
            ...(current.expectRam ?? {}),
            ...parseAddrAssigns(rest, lineNum, errors),
          };
        }
        break;
      }
      case 'EXPECT_SCREEN': {
        if (!current) {
          errors.push({ line: lineNum, message: 'EXPECT_SCREEN: must appear inside a STEP/TEST block.' });
        } else {
          current.expectScreen = {
            ...(current.expectScreen ?? {}),
            ...parseAddrAssigns(rest, lineNum, errors),
          };
        }
        break;
      }
      case 'EXPECT_REG': {
        if (!current) {
          errors.push({ line: lineNum, message: 'EXPECT_REG: must appear inside a STEP/TEST block.' });
        } else {
          const assigned = parsePinAssigns(rest, false, lineNum, errors);
          const reg: { A?: number; D?: number; PC?: number } = { ...(current.expectReg ?? {}) };
          for (const [k, v] of Object.entries(assigned)) {
            if (k === 'A' || k === 'D' || k === 'PC') {
              reg[k] = v as number;
            } else {
              errors.push({ line: lineNum, message: `Unknown register '${k}' in EXPECT_REG (expected A, D, or PC).` });
            }
          }
          current.expectReg = reg;
        }
        break;
      }
      default:
        errors.push({ line: lineNum, message: `Unknown directive '${directive}:'.` });
    }
  }

  if (steps.length === 0 && errors.length === 0) {
    errors.push({ message: 'No STEP or TEST blocks found in HDL test file.' });
  }

  if (errors.length > 0) {
    return { ok: false, format: 'hdltest', errors };
  }

  let targets: HdlEfficiencyTargets | undefined;
  if (
    targetsRaw.parGates !== undefined &&
    targetsRaw.optimalGates !== undefined &&
    targetsRaw.parDepth !== undefined &&
    targetsRaw.optimalDepth !== undefined
  ) {
    targets = {
      parGates: targetsRaw.parGates,
      optimalGates: targetsRaw.optimalGates,
      parDepth: targetsRaw.parDepth,
      optimalDepth: targetsRaw.optimalDepth,
    };
  }

  return {
    ok: true,
    format: 'hdltest',
    suite: {
      name,
      chipName,
      allowedParts,
      maxPartInstances: Object.keys(maxPartInstances).length > 0 ? maxPartInstances : undefined,
      targets,
      steps,
    },
    errors: [],
  };
}

export function parseHdlJsonTestFile(content: string): HdlTestParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    return {
      ok: false,
      format: 'json',
      errors: [{ line: 1, message: `JSON parse error: ${err instanceof Error ? err.message : String(err)}` }],
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, format: 'json', errors: [{ message: 'Root must be a JSON object.' }] };
  }

  const obj = raw as Record<string, unknown>;
  const errors: HdlTestParseError[] = [];
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : Array.isArray(obj.tests) ? obj.tests : null;
  if (!rawSteps || rawSteps.length === 0) {
    errors.push({ message: 'JSON must contain a non-empty "steps" (or "tests") array.' });
    return { ok: false, format: 'json', errors };
  }

  let allowedParts: StandardChipName[] | undefined;
  if (Array.isArray(obj.allowedParts)) {
    allowedParts = [];
    for (const p of obj.allowedParts) {
      if (typeof p === 'string' && isStandardChipName(p)) {
        allowedParts.push(p);
      } else {
        errors.push({ message: `Unknown standard chip '${String(p)}' in allowedParts.` });
      }
    }
  }

  let maxPartInstances: Partial<Record<StandardChipName, number>> | undefined;
  if (obj.maxPartInstances && typeof obj.maxPartInstances === 'object' && !Array.isArray(obj.maxPartInstances)) {
    maxPartInstances = {};
    for (const [k, v] of Object.entries(obj.maxPartInstances as Record<string, unknown>)) {
      if (isStandardChipName(k) && typeof v === 'number' && Number.isInteger(v) && v >= 0) {
        maxPartInstances[k] = v;
      } else {
        errors.push({ message: `Invalid maxPartInstances entry '${k}': ${String(v)}.` });
      }
    }
  }

  let targets: HdlEfficiencyTargets | undefined;
  if (obj.targets && typeof obj.targets === 'object' && !Array.isArray(obj.targets)) {
    const t = obj.targets as Record<string, unknown>;
    if (
      typeof t.parGates === 'number' &&
      typeof t.optimalGates === 'number' &&
      typeof t.parDepth === 'number' &&
      typeof t.optimalDepth === 'number'
    ) {
      targets = {
        parGates: t.parGates,
        optimalGates: t.optimalGates,
        parDepth: t.parDepth,
        optimalDepth: t.optimalDepth,
      };
    }
  }

  const validActions = new Set<HdlTestAction>(['eval', 'tick', 'tock', 'ticktock', 'cycles']);
  const steps: HdlTestStep[] = [];

  for (let i = 0; i < rawSteps.length; i++) {
    const item = rawSteps[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push({ message: `steps[${i}] must be an object.` });
      continue;
    }
    const s = item as Record<string, unknown>;
    const action = (typeof s.action === 'string' ? s.action.toLowerCase() : 'eval') as HdlTestAction;
    if (!validActions.has(action)) {
      errors.push({ message: `steps[${i}].action '${String(s.action)}' is invalid.` });
      continue;
    }

    const step: HdlTestStep = {
      id: createHdlStepId(),
      label: typeof s.label === 'string' ? s.label : `Step ${i + 1}`,
      action,
    };
    if (typeof s.resetBefore === 'boolean') step.resetBefore = s.resetBefore;
    if (typeof s.cycles === 'number' && s.cycles >= 1) step.cycles = Math.floor(s.cycles);
    if (typeof s.setKeyboard === 'number') step.setKeyboard = s.setKeyboard;
    if (s.set && typeof s.set === 'object' && !Array.isArray(s.set)) {
      step.set = s.set as Record<string, number>;
    }
    if (s.expect && typeof s.expect === 'object' && !Array.isArray(s.expect)) {
      step.expect = s.expect as Record<string, number | '*'>;
    }
    if (s.setRam && typeof s.setRam === 'object' && !Array.isArray(s.setRam)) {
      step.setRam = s.setRam as Record<number, number>;
    }
    if (s.expectRam && typeof s.expectRam === 'object' && !Array.isArray(s.expectRam)) {
      step.expectRam = s.expectRam as Record<number, number>;
    }
    if (s.setScreen && typeof s.setScreen === 'object' && !Array.isArray(s.setScreen)) {
      step.setScreen = s.setScreen as Record<number, number>;
    }
    if (s.expectScreen && typeof s.expectScreen === 'object' && !Array.isArray(s.expectScreen)) {
      step.expectScreen = s.expectScreen as Record<number, number>;
    }
    if (s.expectReg && typeof s.expectReg === 'object' && !Array.isArray(s.expectReg)) {
      step.expectReg = s.expectReg as { A?: number; D?: number; PC?: number };
    }
    if (s.loadRom && typeof s.loadRom === 'object' && !Array.isArray(s.loadRom)) {
      const lr = s.loadRom as Record<string, unknown>;
      if (Array.isArray(lr.program)) {
        step.loadRom = {
          name: typeof lr.name === 'string' ? lr.name : 'ROM',
          program: lr.program.map((n) => Number(n) & 0xffff),
        };
      }
    }
    steps.push(step);
  }

  if (errors.length > 0) {
    return { ok: false, format: 'json', errors };
  }

  return {
    ok: true,
    format: 'json',
    suite: {
      name: typeof obj.name === 'string' ? obj.name : undefined,
      chipName: typeof obj.chipName === 'string' ? obj.chipName : undefined,
      allowedParts,
      maxPartInstances,
      targets,
      steps,
    },
    errors: [],
  };
}

export function parseHdlSuiteFile(content: string, filename?: string): HdlTestParseResult {
  const trimmed = content.trimStart();
  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    (filename !== undefined && filename.toLowerCase().endsWith('.json'))
  ) {
    return parseHdlJsonTestFile(content);
  }
  return parseHdlTestFile(content);
}

export function serializeHdlTest(suite: HdlTestSuite): string {
  const lines: string[] = [];
  if (suite.name) lines.push(`NAME: ${suite.name}`);
  if (suite.chipName) lines.push(`CHIP: ${suite.chipName}`);
  if (suite.allowedParts && suite.allowedParts.length > 0) {
    lines.push(`ALLOWED_PARTS: ${suite.allowedParts.join(', ')}`);
  }
  if (suite.maxPartInstances && Object.keys(suite.maxPartInstances).length > 0) {
    const entries = Object.entries(suite.maxPartInstances).map(([k, v]) => `${k}=${v}`);
    lines.push(`MAX_PARTS: ${entries.join(', ')}`);
  }
  if (suite.targets) {
    lines.push(`PAR_GATES: ${suite.targets.parGates}`);
    lines.push(`OPTIMAL_GATES: ${suite.targets.optimalGates}`);
    lines.push(`PAR_DEPTH: ${suite.targets.parDepth}`);
    lines.push(`OPTIMAL_DEPTH: ${suite.targets.optimalDepth}`);
  }

  for (let i = 0; i < suite.steps.length; i++) {
    const s = suite.steps[i];
    lines.push('');
    lines.push(`STEP ${s.label || `Step ${i + 1}`}`);
    if (s.resetBefore) lines.push('RESET');
    if (s.loadRom) lines.push(`LOAD_ROM: [${s.loadRom.program.join(', ')}]`);
    if (s.setRam && Object.keys(s.setRam).length > 0) {
      lines.push(
        `SET_RAM: ${Object.entries(s.setRam)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.setScreen && Object.keys(s.setScreen).length > 0) {
      lines.push(
        `SET_SCREEN: ${Object.entries(s.setScreen)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.setKeyboard !== undefined) lines.push(`SET_KBD: ${s.setKeyboard}`);
    if (s.set && Object.keys(s.set).length > 0) {
      lines.push(
        `IN: ${Object.entries(s.set)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.action === 'cycles') {
      lines.push(`CYCLES ${s.cycles ?? 1}`);
    } else {
      lines.push(s.action.toUpperCase());
    }
    if (s.expect && Object.keys(s.expect).length > 0) {
      lines.push(
        `EXPECT: ${Object.entries(s.expect)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.expectRam && Object.keys(s.expectRam).length > 0) {
      lines.push(
        `EXPECT_RAM: ${Object.entries(s.expectRam)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.expectScreen && Object.keys(s.expectScreen).length > 0) {
      lines.push(
        `EXPECT_SCREEN: ${Object.entries(s.expectScreen)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (s.expectReg && Object.keys(s.expectReg).length > 0) {
      lines.push(
        `EXPECT_REG: ${Object.entries(s.expectReg)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export function serializeHdlJson(suite: HdlTestSuite): string {
  const cleanSteps = suite.steps.map(({ id: _id, ...rest }) => rest);
  return `${JSON.stringify(
    {
      ...(suite.name ? { name: suite.name } : {}),
      ...(suite.chipName ? { chipName: suite.chipName } : {}),
      ...(suite.allowedParts ? { allowedParts: suite.allowedParts } : {}),
      ...(suite.maxPartInstances ? { maxPartInstances: suite.maxPartInstances } : {}),
      ...(suite.targets ? { targets: suite.targets } : {}),
      steps: cleanSteps,
    },
    null,
    2
  )}\n`;
}
