import {
  DrillChoicePart,
  DrillFieldSpec,
  DrillFieldsPart,
  DrillTablePart,
  QuizDrill,
} from '../devPack/schema';

export type DrillPartAnswer =
  | { kind: 'table'; rows: Record<string, string>[] }
  | { kind: 'fields'; values: Record<string, string> }
  | { kind: 'choice'; selectedOptionId: string | null };

export type DrillAnswersMap = Record<string, DrillPartAnswer>;

export interface TableCellGrade {
  passed: boolean;
  userValue: string;
  expectedValue: string;
  error?: string;
}

export interface TablePartGradeResult {
  kind: 'table';
  partId: string;
  passed: boolean;
  passedCells: number;
  totalCells: number;
  rows: Record<string, TableCellGrade>[];
}

export interface FieldGradeResult {
  key: string;
  passed: boolean;
  userValue: string;
  expectedValue: string;
  error?: string;
}

export interface FieldsPartGradeResult {
  kind: 'fields';
  partId: string;
  passed: boolean;
  fields: Record<string, FieldGradeResult>;
}

export interface ChoicePartGradeResult {
  kind: 'choice';
  partId: string;
  passed: boolean;
  selectedOptionId: string | null;
  correctOptionId: string;
}

export type DrillPartGradeResult =
  | TablePartGradeResult
  | FieldsPartGradeResult
  | ChoicePartGradeResult;

export interface DrillGradeResult {
  allPassed: boolean;
  passedParts: number;
  totalParts: number;
  partResults: Record<string, DrillPartGradeResult>;
}

// ---------------------------------------------------------------------------
// Integer & Bit Parsers
// ---------------------------------------------------------------------------

export function parseDrillInt(raw: string | number): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw)) return { ok: true, value: raw };
    return { ok: false, error: 'Value must be an integer.' };
  }
  const s = raw.trim();
  if (!s) return { ok: false, error: 'Enter an integer value.' };

  let sign = 1;
  let body = s;
  if (body.startsWith('-')) {
    sign = -1;
    body = body.slice(1).trim();
  } else if (body.startsWith('+')) {
    body = body.slice(1).trim();
  }
  if (!body) return { ok: false, error: 'Invalid integer.' };

  let parsed: number;
  if (/^0[xX][0-9a-fA-F_]+$/.test(body)) {
    parsed = parseInt(body.slice(2).replace(/_/g, ''), 16);
  } else if (/^%[xX][0-9a-fA-F_]+$/.test(body)) {
    parsed = parseInt(body.slice(2).replace(/_/g, ''), 16);
  } else if (/^0[bB][01_]+$/.test(body)) {
    parsed = parseInt(body.slice(2).replace(/_/g, ''), 2);
  } else if (/^%[bB][01_]+$/.test(body)) {
    parsed = parseInt(body.slice(2).replace(/_/g, ''), 2);
  } else if (/^\d+$/.test(body)) {
    parsed = parseInt(body, 10);
  } else {
    return { ok: false, error: 'Enter a valid integer (decimal, 0x hex, or 0b binary).' };
  }

  if (!Number.isFinite(parsed)) {
    return { ok: false, error: 'Integer out of range.' };
  }
  const value = sign * parsed;
  return { ok: true, value: value === 0 ? 0 : value };
}

// ---------------------------------------------------------------------------
// Hack ASM Instruction Normalizer
// ---------------------------------------------------------------------------

export function normalizeAsmInstruction(raw: string): string {
  const commentIdx = raw.indexOf('//');
  const stripped = (commentIdx === -1 ? raw : raw.slice(0, commentIdx)).trim();
  if (!stripped) return '';

  if (stripped.startsWith('@')) {
    const target = stripped.slice(1).trim();
    return `@${target}`;
  }
  if (stripped.startsWith('(') && stripped.endsWith(')')) {
    const label = stripped.slice(1, -1).trim();
    return `(${label})`;
  }
  // C-instruction: remove all whitespace and uppercase mnemonics (e.g., "d = m + 1 ; jgt" -> "D=M+1;JGT")
  return stripped.replace(/\s+/g, '').toUpperCase();
}

// ---------------------------------------------------------------------------
// Boolean Expression Parser & Truth-Table Equivalence Checker
// ---------------------------------------------------------------------------

type BoolToken =
  | { kind: 'VAR'; name: string }
  | { kind: 'CONST'; value: boolean }
  | { kind: 'NOT' }
  | { kind: 'PRIME' }
  | { kind: 'AND' }
  | { kind: 'OR' }
  | { kind: 'XOR' }
  | { kind: 'LPAREN' }
  | { kind: 'RPAREN' };

type BoolAst =
  | { op: 'const'; value: boolean }
  | { op: 'var'; name: string }
  | { op: 'not'; arg: BoolAst }
  | { op: 'and'; left: BoolAst; right: BoolAst }
  | { op: 'or'; left: BoolAst; right: BoolAst }
  | { op: 'xor'; left: BoolAst; right: BoolAst };

const BOOL_KEYWORDS = new Set(['AND', 'OR', 'XOR', 'NOT', 'TRUE', 'FALSE']);

function inferVarsFromExpression(expr: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /[A-Za-z_][A-Za-z0-9_]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    const word = m[0];
    if (BOOL_KEYWORDS.has(word.toUpperCase())) continue;
    if (!seen.has(word)) {
      seen.add(word);
      found.push(word);
    }
  }
  return found;
}

function matchDeclaredVar(word: string, vars: string[]): string | null {
  if (vars.includes(word)) return word;
  const lower = word.toLowerCase();
  const ciMatches = vars.filter((v) => v.toLowerCase() === lower);
  return ciMatches.length === 1 ? ciMatches[0] : null;
}

/**
 * Attempts to split an identifier run like "ab" or "abc" into a sequence of
 * declared variable names (sorted longest-first) for implicit multiplication.
 */
function decomposeImplicitVars(word: string, vars: string[]): string[] | null {
  if (vars.length === 0) return null;
  const sorted = [...vars].sort((a, b) => b.length - a.length);
  const result: string[] = [];
  let pos = 0;

  while (pos < word.length) {
    let matched: string | null = null;
    for (const v of sorted) {
      if (word.startsWith(v, pos)) {
        matched = v;
        break;
      }
    }
    if (!matched) {
      const restLower = word.slice(pos).toLowerCase();
      for (const v of sorted) {
        if (restLower.startsWith(v.toLowerCase())) {
          matched = v;
          break;
        }
      }
    }
    if (!matched) return null;
    result.push(matched);
    pos += matched.length;
  }

  return result.length > 0 ? result : null;
}

function tokenizeBoolean(
  expr: string,
  allowedVars: string[]
): { ok: true; tokens: BoolToken[] } | { ok: false; error: string } {
  const tokens: BoolToken[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'LPAREN' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN' });
      i++;
      continue;
    }
    if (ch === '!' || ch === '~' || ch === '¬') {
      tokens.push({ kind: 'NOT' });
      i++;
      continue;
    }
    if (ch === "'" || ch === '′') {
      tokens.push({ kind: 'PRIME' });
      i++;
      continue;
    }
    if (ch === '&') {
      if (expr[i + 1] === '&') i += 2;
      else i += 1;
      tokens.push({ kind: 'AND' });
      continue;
    }
    if (ch === '*' || ch === '·' || ch === '•' || ch === '∧') {
      tokens.push({ kind: 'AND' });
      i++;
      continue;
    }
    if (ch === '|') {
      if (expr[i + 1] === '|') i += 2;
      else i += 1;
      tokens.push({ kind: 'OR' });
      continue;
    }
    if (ch === '+' || ch === '∨') {
      tokens.push({ kind: 'OR' });
      i++;
      continue;
    }
    if (ch === '^' || ch === '⊕') {
      tokens.push({ kind: 'XOR' });
      i++;
      continue;
    }
    if (ch === '0' || ch === '1') {
      // Ensure multi-digit numbers like "01" aren't silently accepted
      if (i + 1 < expr.length && /\d/.test(expr[i + 1])) {
        return { ok: false, error: 'Only Boolean constants 0 and 1 are allowed.' };
      }
      tokens.push({ kind: 'CONST', value: ch === '1' });
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < expr.length && /[A-Za-z0-9_]/.test(expr[end])) end++;
      const word = expr.slice(i, end);
      i = end;

      // Exact variable match takes priority over keywords only if explicitly declared
      if (allowedVars.includes(word)) {
        tokens.push({ kind: 'VAR', name: word });
        continue;
      }

      const upper = word.toUpperCase();
      if (upper === 'AND') {
        tokens.push({ kind: 'AND' });
        continue;
      }
      if (upper === 'OR') {
        tokens.push({ kind: 'OR' });
        continue;
      }
      if (upper === 'XOR') {
        tokens.push({ kind: 'XOR' });
        continue;
      }
      if (upper === 'NOT') {
        tokens.push({ kind: 'NOT' });
        continue;
      }
      if (upper === 'TRUE') {
        tokens.push({ kind: 'CONST', value: true });
        continue;
      }
      if (upper === 'FALSE') {
        tokens.push({ kind: 'CONST', value: false });
        continue;
      }

      const ciVar = matchDeclaredVar(word, allowedVars);
      if (ciVar) {
        tokens.push({ kind: 'VAR', name: ciVar });
        continue;
      }

      // Support implicit multiplication of declared variables (e.g., "ab", "a'b", "ac")
      const split = decomposeImplicitVars(word, allowedVars);
      if (split) {
        for (const v of split) {
          tokens.push({ kind: 'VAR', name: v });
        }
        continue;
      }

      return {
        ok: false,
        error:
          allowedVars.length > 0
            ? `Unknown identifier "${word}" (expected variables: ${allowedVars.join(', ')}).`
            : `Unknown identifier "${word}".`,
      };
    }

    return { ok: false, error: `Unexpected character "${ch}" in Boolean expression.` };
  }

  return { ok: true, tokens };
}

function canStartFactor(tok: BoolToken | undefined): boolean {
  if (!tok) return false;
  return (
    tok.kind === 'VAR' ||
    tok.kind === 'CONST' ||
    tok.kind === 'LPAREN' ||
    tok.kind === 'NOT'
  );
}

export function parseBooleanExpression(
  expr: string,
  allowedVars: string[]
): { ok: true; ast: BoolAst } | { ok: false; error: string } {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a Boolean expression.' };
  }

  const tokRes = tokenizeBoolean(trimmed, allowedVars);
  if (!tokRes.ok) return tokRes;
  const tokens = tokRes.tokens;
  if (tokens.length === 0) {
    return { ok: false, error: 'Enter a Boolean expression.' };
  }

  let pos = 0;
  const peek = (): BoolToken | undefined => tokens[pos];
  const consume = (): BoolToken => tokens[pos++];

  const parseOr = (): BoolAst => {
    let left = parseXor();
    while (peek()?.kind === 'OR') {
      consume();
      left = { op: 'or', left, right: parseXor() };
    }
    return left;
  };

  const parseXor = (): BoolAst => {
    let left = parseAnd();
    while (peek()?.kind === 'XOR') {
      consume();
      left = { op: 'xor', left, right: parseAnd() };
    }
    return left;
  };

  const parseAnd = (): BoolAst => {
    let left = parseUnary();
    while (true) {
      if (peek()?.kind === 'AND') {
        consume();
        left = { op: 'and', left, right: parseUnary() };
      } else if (canStartFactor(peek())) {
        // Implicit multiplication (e.g., ab, a'b, (a+b)(c+d), a!b)
        left = { op: 'and', left, right: parseUnary() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): BoolAst => {
    if (peek()?.kind === 'NOT') {
      consume();
      return { op: 'not', arg: parseUnary() };
    }
    return parsePostfix();
  };

  const parsePostfix = (): BoolAst => {
    let node = parsePrimary();
    while (peek()?.kind === 'PRIME') {
      consume();
      node = { op: 'not', arg: node };
    }
    return node;
  };

  const parsePrimary = (): BoolAst => {
    const tok = peek();
    if (!tok) {
      throw new Error('Unexpected end of Boolean expression.');
    }
    if (tok.kind === 'CONST') {
      consume();
      return { op: 'const', value: tok.value };
    }
    if (tok.kind === 'VAR') {
      consume();
      return { op: 'var', name: tok.name };
    }
    if (tok.kind === 'LPAREN') {
      consume();
      const inner = parseOr();
      if (peek()?.kind !== 'RPAREN') {
        throw new Error('Missing closing parenthesis ")".');
      }
      consume();
      return inner;
    }
    throw new Error(`Unexpected token "${tok.kind}" in Boolean expression.`);
  };

  try {
    const ast = parseOr();
    if (pos < tokens.length) {
      const leftover = tokens[pos];
      if (leftover.kind === 'RPAREN') {
        return { ok: false, error: 'Unmatched closing parenthesis ")".' };
      }
      return { ok: false, error: 'Unexpected trailing tokens in Boolean expression.' };
    }
    return { ok: true, ast };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid Boolean expression syntax.',
    };
  }
}

function evalBoolAst(ast: BoolAst, env: Record<string, boolean>): boolean {
  switch (ast.op) {
    case 'const':
      return ast.value;
    case 'var':
      return Boolean(env[ast.name]);
    case 'not':
      return !evalBoolAst(ast.arg, env);
    case 'and':
      return evalBoolAst(ast.left, env) && evalBoolAst(ast.right, env);
    case 'or':
      return evalBoolAst(ast.left, env) || evalBoolAst(ast.right, env);
    case 'xor':
      return evalBoolAst(ast.left, env) !== evalBoolAst(ast.right, env);
  }
}

export interface BooleanEquivalenceResult {
  ok: boolean;
  equivalent: boolean;
  error?: string;
  counterexample?: Record<string, 0 | 1>;
}

/**
 * Checks algebraic equivalence of two Boolean expressions across all 2^n
 * truth-table combinations (n <= 6).
 */
export function checkBooleanEquivalence(
  userExpr: string,
  expectedExpr: string,
  declaredVars?: string[]
): BooleanEquivalenceResult {
  const vars =
    declaredVars && declaredVars.length > 0
      ? [...new Set(declaredVars)]
      : inferVarsFromExpression(expectedExpr);

  if (vars.length > 6) {
    return {
      ok: false,
      equivalent: false,
      error: 'Boolean equivalence supports at most 6 variables.',
    };
  }

  const parsedExpected = parseBooleanExpression(expectedExpr, vars);
  if (!parsedExpected.ok) {
    return {
      ok: false,
      equivalent: false,
      error: `Invalid reference expression: ${parsedExpected.error}`,
    };
  }

  const parsedUser = parseBooleanExpression(userExpr, vars);
  if (!parsedUser.ok) {
    return {
      ok: false,
      equivalent: false,
      error: parsedUser.error,
    };
  }

  const combos = 1 << vars.length;
  const env: Record<string, boolean> = {};

  for (let mask = 0; mask < combos; mask++) {
    for (let bit = 0; bit < vars.length; bit++) {
      env[vars[bit]] = ((mask >>> bit) & 1) === 1;
    }
    const uVal = evalBoolAst(parsedUser.ast, env);
    const eVal = evalBoolAst(parsedExpected.ast, env);
    if (uVal !== eVal) {
      const counterexample: Record<string, 0 | 1> = {};
      for (const v of vars) counterexample[v] = env[v] ? 1 : 0;
      return { ok: true, equivalent: false, counterexample };
    }
  }

  return { ok: true, equivalent: true };
}

// ---------------------------------------------------------------------------
// Field, Table, Choice & Full Drill Graders
// ---------------------------------------------------------------------------

export function gradeField(spec: DrillFieldSpec, rawUserValue: string): FieldGradeResult {
  const userValue = rawUserValue.trim();
  const expectedValue = String(spec.expected);
  const candidates: Array<string | number> = [spec.expected, ...(spec.accepted ?? [])];

  if (!userValue) {
    return {
      key: spec.key,
      passed: false,
      userValue,
      expectedValue,
      error: 'Answer required.',
    };
  }

  switch (spec.validator) {
    case 'bit': {
      if (userValue !== '0' && userValue !== '1') {
        return {
          key: spec.key,
          passed: false,
          userValue,
          expectedValue,
          error: 'Enter 0 or 1.',
        };
      }
      const passed = candidates.some((c) => String(c).trim() === userValue);
      return { key: spec.key, passed, userValue, expectedValue };
    }

    case 'int': {
      const parsedUser = parseDrillInt(userValue);
      if (!parsedUser.ok) {
        return {
          key: spec.key,
          passed: false,
          userValue,
          expectedValue,
          error: parsedUser.error,
        };
      }
      const passed = candidates.some((c) => {
        const parsedExp = parseDrillInt(c);
        return parsedExp.ok && parsedExp.value === parsedUser.value;
      });
      return { key: spec.key, passed, userValue, expectedValue };
    }

    case 'boolean': {
      let lastError: string | undefined;
      for (const cand of candidates) {
        const res = checkBooleanEquivalence(userValue, String(cand), spec.vars);
        if (!res.ok) {
          lastError = res.error;
          break;
        }
        if (res.equivalent) {
          return { key: spec.key, passed: true, userValue, expectedValue };
        }
      }
      return {
        key: spec.key,
        passed: false,
        userValue,
        expectedValue,
        ...(lastError ? { error: lastError } : {}),
      };
    }

    case 'asm-instruction': {
      const normUser = normalizeAsmInstruction(userValue);
      const passed = candidates.some((c) => normalizeAsmInstruction(String(c)) === normUser);
      return { key: spec.key, passed, userValue, expectedValue };
    }

    case 'text-exact': {
      const normUser = userValue.replace(/\s+/g, ' ');
      const passed = candidates.some((c) => String(c).trim().replace(/\s+/g, ' ') === normUser);
      return { key: spec.key, passed, userValue, expectedValue };
    }
  }
}

export function gradeTablePart(
  part: DrillTablePart,
  answerRows?: Record<string, string>[]
): TablePartGradeResult {
  const editableCols = part.columns.filter((c) => c.editable);
  let passedCells = 0;
  let totalCells = 0;
  const gradedRows: Record<string, TableCellGrade>[] = [];

  for (let r = 0; r < part.expected.length; r++) {
    const expRow = part.expected[r] ?? {};
    const userRow = answerRows?.[r] ?? {};
    const rowResult: Record<string, TableCellGrade> = {};

    for (const col of editableCols) {
      if (!(col.key in expRow)) continue;
      totalCells++;
      const expRaw = expRow[col.key];
      const expStr = String(expRaw).trim();
      const userStr = String(userRow[col.key] ?? '').trim();

      let passed = false;
      let error: string | undefined;

      if (expStr === '*') {
        passed = userStr.length > 0;
        if (!passed) error = 'Enter a value.';
      } else if (!userStr) {
        passed = false;
        error = 'Required';
      } else if (typeof expRaw === 'string' && /^0[01]+$/.test(expStr)) {
        // Preserve zero-padded binary strings (e.g. "0010") rather than coercing as decimal 10
        passed = userStr === expStr;
      } else {
        const parsedExpInt = parseDrillInt(expRaw);
        if (parsedExpInt.ok) {
          const parsedUserInt = parseDrillInt(userStr);
          if (parsedUserInt.ok) {
            passed = parsedUserInt.value === parsedExpInt.value;
          } else {
            passed = false;
            error = 'Invalid number';
          }
        } else {
          passed = userStr.toLowerCase() === expStr.toLowerCase();
        }
      }

      if (passed) passedCells++;
      rowResult[col.key] = {
        passed,
        userValue: userStr,
        expectedValue: expStr,
        ...(error ? { error } : {}),
      };
    }

    gradedRows.push(rowResult);
  }

  return {
    kind: 'table',
    partId: part.id,
    passed: totalCells > 0 ? passedCells === totalCells : true,
    passedCells,
    totalCells,
    rows: gradedRows,
  };
}

export function gradeFieldsPart(
  part: DrillFieldsPart,
  answerValues?: Record<string, string>
): FieldsPartGradeResult {
  const fields: Record<string, FieldGradeResult> = {};
  let allPassed = true;

  for (const spec of part.fields) {
    const res = gradeField(spec, answerValues?.[spec.key] ?? '');
    fields[spec.key] = res;
    if (!res.passed) allPassed = false;
  }

  return {
    kind: 'fields',
    partId: part.id,
    passed: allPassed,
    fields,
  };
}

export function gradeChoicePart(
  part: DrillChoicePart,
  selectedOptionId?: string | null
): ChoicePartGradeResult {
  const sel = selectedOptionId ?? null;
  return {
    kind: 'choice',
    partId: part.id,
    passed: sel !== null && sel === part.correctOptionId,
    selectedOptionId: sel,
    correctOptionId: part.correctOptionId,
  };
}

export function gradeDrill(drill: QuizDrill, answers: DrillAnswersMap): DrillGradeResult {
  const partResults: Record<string, DrillPartGradeResult> = {};
  let passedParts = 0;

  for (const part of drill.parts) {
    const ans = answers[part.id];
    let res: DrillPartGradeResult;

    if (part.kind === 'table') {
      res = gradeTablePart(part, ans?.kind === 'table' ? ans.rows : undefined);
    } else if (part.kind === 'fields') {
      res = gradeFieldsPart(part, ans?.kind === 'fields' ? ans.values : undefined);
    } else {
      res = gradeChoicePart(part, ans?.kind === 'choice' ? ans.selectedOptionId : null);
    }

    partResults[part.id] = res;
    if (res.passed) passedParts++;
  }

  const totalParts = drill.parts.length;
  return {
    allPassed: totalParts > 0 && passedParts === totalParts,
    passedParts,
    totalParts,
    partResults,
  };
}
