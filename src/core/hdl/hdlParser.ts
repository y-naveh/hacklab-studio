import {
  BusSlice,
  Diagnostic,
  ParsedChip,
  ParsedConnection,
  ParsedPart,
  ParsedPinDecl,
} from './types';

type TokenKind =
  | 'IDENT'
  | 'NUMBER'
  | 'LBRACE'
  | 'RBRACE'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'COMMA'
  | 'SEMI'
  | 'COLON'
  | 'EQUALS'
  | 'DOTDOT'
  | 'EOF';

interface Token {
  kind: TokenKind;
  value: string;
  line: number;
  col: number;
  endCol: number;
}

export interface ParseResult {
  chip: ParsedChip | null;
  diagnostics: Diagnostic[];
}

function tokenize(source: string): { tokens: Token[]; diagnostics: Diagnostic[] } {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const len = source.length;

  while (i < len) {
    const ch = source[i];

    if (ch === '\n') {
      i++;
      line++;
      col = 1;
      continue;
    }
    if (ch === '\r') {
      i++;
      if (i < len && source[i] === '\n') i++;
      line++;
      col = 1;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') {
      i++;
      col++;
      continue;
    }

    // Line comment //
    if (ch === '/' && i + 1 < len && source[i + 1] === '/') {
      i += 2;
      col += 2;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        i++;
        col++;
      }
      continue;
    }

    // Block comment /* ... */ and /** ... */
    if (ch === '/' && i + 1 < len && source[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      i += 2;
      col += 2;
      let closed = false;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          i += 2;
          col += 2;
          closed = true;
          break;
        }
        if (source[i] === '\n') {
          i++;
          line++;
          col = 1;
        } else if (source[i] === '\r') {
          i++;
          if (i < len && source[i] === '\n') i++;
          line++;
          col = 1;
        } else {
          i++;
          col++;
        }
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          message: 'Unterminated block comment (missing "*/").',
          line: startLine,
          col: startCol,
          endLine: startLine,
          endCol: startCol + 2,
          code: 'LEX_UNTERMINATED_COMMENT',
        });
      }
      continue;
    }

    // Range operator ..
    if (ch === '.' && i + 1 < len && source[i + 1] === '.') {
      tokens.push({ kind: 'DOTDOT', value: '..', line, col, endCol: col + 2 });
      i += 2;
      col += 2;
      continue;
    }

    const singleMap: Record<string, TokenKind> = {
      '{': 'LBRACE',
      '}': 'RBRACE',
      '(': 'LPAREN',
      ')': 'RPAREN',
      '[': 'LBRACKET',
      ']': 'RBRACKET',
      ',': 'COMMA',
      ';': 'SEMI',
      ':': 'COLON',
      '=': 'EQUALS',
    };
    if (singleMap[ch]) {
      tokens.push({ kind: singleMap[ch], value: ch, line, col, endCol: col + 1 });
      i++;
      col++;
      continue;
    }

    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const startCol = col;
      const start = i;
      while (i < len) {
        const c = source[i];
        if (
          (c >= 'A' && c <= 'Z') ||
          (c >= 'a' && c <= 'z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          i++;
          col++;
        } else {
          break;
        }
      }
      tokens.push({
        kind: 'IDENT',
        value: source.slice(start, i),
        line,
        col: startCol,
        endCol: col,
      });
      continue;
    }

    if (ch >= '0' && ch <= '9') {
      const startCol = col;
      const start = i;
      while (i < len && source[i] >= '0' && source[i] <= '9') {
        i++;
        col++;
      }
      tokens.push({
        kind: 'NUMBER',
        value: source.slice(start, i),
        line,
        col: startCol,
        endCol: col,
      });
      continue;
    }

    diagnostics.push({
      severity: 'error',
      message: `Unexpected character '${ch}'.`,
      line,
      col,
      endLine: line,
      endCol: col + 1,
      code: 'LEX_UNEXPECTED_CHAR',
    });
    i++;
    col++;
  }

  tokens.push({ kind: 'EOF', value: '', line, col, endCol: col + 1 });
  return { tokens, diagnostics };
}

export function parseHDL(source: string): ParseResult {
  const { tokens, diagnostics } = tokenize(source);
  let pos = 0;

  const peek = (offset = 0): Token => tokens[Math.min(pos + offset, tokens.length - 1)];
  const advance = (): Token => {
    const t = peek();
    if (pos < tokens.length - 1) pos++;
    return t;
  };

  const addError = (token: Token, message: string, code: string) => {
    diagnostics.push({
      severity: 'error',
      message,
      line: token.line,
      col: token.col,
      endLine: token.line,
      endCol: Math.max(token.endCol, token.col + 1),
      code,
    });
  };

  const expectKeyword = (kw: string): Token | null => {
    const t = peek();
    if (t.kind === 'IDENT' && t.value === kw) {
      return advance();
    }
    addError(
      t,
      `Expected '${kw}', found ${t.kind === 'EOF' ? 'end of file' : `'${t.value}'`}.`,
      'PARSE_EXPECTED_KEYWORD'
    );
    return null;
  };

  const expectKind = (kind: TokenKind, label: string): Token | null => {
    const t = peek();
    if (t.kind === kind) {
      return advance();
    }
    addError(
      t,
      `Expected ${label}, found ${t.kind === 'EOF' ? 'end of file' : `'${t.value}'`}.`,
      'PARSE_EXPECTED_TOKEN'
    );
    return null;
  };

  const parseSlice = (): BusSlice | undefined => {
    if (peek().kind !== 'LBRACKET') return undefined;
    const open = advance();
    const startTok = expectKind('NUMBER', 'bus index');
    if (!startTok) {
      while (peek().kind !== 'RBRACKET' && peek().kind !== 'EOF' && peek().kind !== 'SEMI') {
        advance();
      }
      if (peek().kind === 'RBRACKET') advance();
      return undefined;
    }
    const start = parseInt(startTok.value, 10);
    let end = start;
    if (peek().kind === 'DOTDOT') {
      advance();
      const endTok = expectKind('NUMBER', 'bus end index');
      if (endTok) {
        end = parseInt(endTok.value, 10);
      }
    }
    const close = expectKind('RBRACKET', "']'");
    if (start > end) {
      diagnostics.push({
        severity: 'error',
        message: `Invalid bus slice [${start}..${end}]: start index must be <= end index.`,
        line: open.line,
        col: open.col,
        endLine: close ? close.line : open.line,
        endCol: close ? close.endCol : open.endCol,
        code: 'PARSE_INVALID_SLICE',
      });
    }
    return { start, end };
  };

  const parsePinList = (sectionName: string): ParsedPinDecl[] => {
    const pins: ParsedPinDecl[] = [];
    const seen = new Set<string>();
    while (peek().kind !== 'SEMI' && peek().kind !== 'EOF' && peek().kind !== 'RBRACE') {
      const nameTok = expectKind('IDENT', `${sectionName} pin name`);
      if (!nameTok) {
        while (
          peek().kind !== 'COMMA' &&
          peek().kind !== 'SEMI' &&
          peek().kind !== 'EOF' &&
          peek().kind !== 'RBRACE'
        ) {
          advance();
        }
        if (peek().kind === 'COMMA') advance();
        continue;
      }

      if (nameTok.value === 'true' || nameTok.value === 'false') {
        addError(nameTok, `Pin cannot be named '${nameTok.value}'.`, 'PARSE_RESERVED_PIN');
      }

      let width = 1;
      if (peek().kind === 'LBRACKET') {
        advance();
        const widthTok = expectKind('NUMBER', 'bus width');
        if (widthTok) {
          width = parseInt(widthTok.value, 10);
          if (width < 1 || width > 16) {
            addError(
              widthTok,
              `Invalid bus width ${width} on pin '${nameTok.value}' (expected 1..16).`,
              'PARSE_INVALID_WIDTH'
            );
          }
        }
        expectKind('RBRACKET', "']'");
      }

      if (seen.has(nameTok.value)) {
        addError(
          nameTok,
          `Duplicate ${sectionName} pin '${nameTok.value}'.`,
          'PARSE_DUPLICATE_PIN'
        );
      } else {
        seen.add(nameTok.value);
        pins.push({ name: nameTok.value, width, line: nameTok.line, col: nameTok.col });
      }

      if (peek().kind === 'COMMA') {
        advance();
        if (peek().kind === 'SEMI') {
          addError(
            peek(),
            `Unexpected trailing comma before ';' in ${sectionName}.`,
            'PARSE_TRAILING_COMMA'
          );
        }
      } else if (peek().kind !== 'SEMI') {
        addError(
          peek(),
          `Expected ',' or ';' in ${sectionName} declaration, found '${peek().value || 'EOF'}'.`,
          'PARSE_EXPECTED_SEP'
        );
        while (
          peek().kind !== 'COMMA' &&
          peek().kind !== 'SEMI' &&
          peek().kind !== 'EOF' &&
          peek().kind !== 'RBRACE'
        ) {
          advance();
        }
        if (peek().kind === 'COMMA') advance();
      }
    }
    expectKind('SEMI', "';'");
    return pins;
  };

  if (peek().kind === 'EOF') {
    addError(peek(), 'Empty HDL file. Expected CHIP declaration.', 'PARSE_EMPTY');
    return { chip: null, diagnostics };
  }

  if (!expectKeyword('CHIP')) {
    return { chip: null, diagnostics };
  }

  const chipNameTok = expectKind('IDENT', 'chip name');
  if (!chipNameTok) {
    return { chip: null, diagnostics };
  }

  if (!expectKind('LBRACE', "'{'")) {
    return { chip: null, diagnostics };
  }

  let hasInSection = false;
  let hasOutSection = false;
  let hasPartsSection = false;
  let inputs: ParsedPinDecl[] = [];
  let outputs: ParsedPinDecl[] = [];
  const parts: ParsedPart[] = [];

  if (peek().kind === 'IDENT' && peek().value === 'IN') {
    advance();
    hasInSection = true;
    inputs = parsePinList('IN');
  }

  if (peek().kind === 'IDENT' && peek().value === 'OUT') {
    advance();
    hasOutSection = true;
    outputs = parsePinList('OUT');
  }

  if (peek().kind === 'IDENT' && peek().value === 'BUILTIN') {
    addError(
      peek(),
      "'BUILTIN' declarations are not allowed. Implement the chip in 'PARTS:' using allowed chips.",
      'PARSE_DISALLOWED_BUILTIN'
    );
    while (peek().kind !== 'EOF' && peek().kind !== 'RBRACE') {
      if (peek().kind === 'IDENT' && peek().value === 'PARTS') break;
      advance();
    }
  }

  if (peek().kind === 'IDENT' && peek().value === 'PARTS') {
    advance();
    hasPartsSection = true;
    expectKind('COLON', "':' after PARTS");

    while (peek().kind !== 'RBRACE' && peek().kind !== 'EOF') {
      const partNameTok = expectKind('IDENT', 'part name');
      if (!partNameTok) {
        while (peek().kind !== 'SEMI' && peek().kind !== 'RBRACE' && peek().kind !== 'EOF') {
          advance();
        }
        if (peek().kind === 'SEMI') advance();
        continue;
      }

      if (!expectKind('LPAREN', "'('")) {
        while (peek().kind !== 'SEMI' && peek().kind !== 'RBRACE' && peek().kind !== 'EOF') {
          advance();
        }
        if (peek().kind === 'SEMI') advance();
        continue;
      }

      const connections: ParsedConnection[] = [];
      while (
        peek().kind !== 'RPAREN' &&
        peek().kind !== 'SEMI' &&
        peek().kind !== 'RBRACE' &&
        peek().kind !== 'EOF'
      ) {
        const lhsTok = expectKind('IDENT', 'part pin name');
        if (!lhsTok) {
          while (
            peek().kind !== 'COMMA' &&
            peek().kind !== 'RPAREN' &&
            peek().kind !== 'SEMI' &&
            peek().kind !== 'EOF'
          ) {
            advance();
          }
          if (peek().kind === 'COMMA') advance();
          continue;
        }
        const lhsSlice = parseSlice();
        if (!expectKind('EQUALS', "'='")) {
          while (
            peek().kind !== 'COMMA' &&
            peek().kind !== 'RPAREN' &&
            peek().kind !== 'SEMI' &&
            peek().kind !== 'EOF'
          ) {
            advance();
          }
          if (peek().kind === 'COMMA') advance();
          continue;
        }
        const rhsTok = expectKind('IDENT', 'wire or pin name');
        if (!rhsTok) {
          while (
            peek().kind !== 'COMMA' &&
            peek().kind !== 'RPAREN' &&
            peek().kind !== 'SEMI' &&
            peek().kind !== 'EOF'
          ) {
            advance();
          }
          if (peek().kind === 'COMMA') advance();
          continue;
        }
        const rhsSlice = parseSlice();

        connections.push({
          lhsPin: lhsTok.value,
          lhsSlice,
          rhsName: rhsTok.value,
          rhsSlice,
          line: lhsTok.line,
          col: lhsTok.col,
          endCol: rhsTok.endCol,
        });

        if (peek().kind === 'COMMA') {
          advance();
          if (peek().kind === 'RPAREN') {
            addError(peek(), "Unexpected trailing comma before ')'.", 'PARSE_TRAILING_COMMA');
          }
        } else if (peek().kind !== 'RPAREN') {
          addError(
            peek(),
            `Expected ',' or ')' in ${partNameTok.value}(...), found '${peek().value || 'EOF'}'.`,
            'PARSE_EXPECTED_SEP'
          );
          while (
            peek().kind !== 'COMMA' &&
            peek().kind !== 'RPAREN' &&
            peek().kind !== 'SEMI' &&
            peek().kind !== 'EOF'
          ) {
            advance();
          }
          if (peek().kind === 'COMMA') advance();
        }
      }

      expectKind('RPAREN', "')'");
      const semi = expectKind('SEMI', "';' after part statement");

      parts.push({
        name: partNameTok.value,
        connections,
        line: partNameTok.line,
        col: partNameTok.col,
        endCol: semi ? semi.endCol : partNameTok.endCol,
      });
    }
  } else {
    addError(
      peek(),
      `Expected 'PARTS:' section, found ${peek().kind === 'EOF' ? 'end of file' : `'${peek().value}'`}.`,
      'PARSE_MISSING_PARTS'
    );
  }

  expectKind('RBRACE', "'}'");

  if (peek().kind !== 'EOF') {
    addError(
      peek(),
      `Unexpected token '${peek().value}' after closing '}'.`,
      'PARSE_TRAILING_TOKEN'
    );
  }

  return {
    chip: {
      name: chipNameTok.value,
      nameLine: chipNameTok.line,
      nameCol: chipNameTok.col,
      inputs,
      outputs,
      parts,
      hasInSection,
      hasOutSection,
      hasPartsSection,
    },
    diagnostics,
  };
}
