/**
 * Standard 16-bit memory-mapped Keyboard keycodes (RAM[24576]):
 * - 0: No key pressed
 * - 32..126: Printable ASCII
 * - 128: Enter (newline)
 * - 129: Backspace
 * - 130: Left Arrow
 * - 131: Up Arrow
 * - 132: Right Arrow
 * - 133: Down Arrow
 * - 134: Home
 * - 135: End
 * - 136: Page Up
 * - 137: Page Down
 * - 138: Insert
 * - 139: Delete
 * - 140: Escape
 * - 141..152: F1..F12
 */

export const KEY_CODES = {
  NONE: 0,
  SPACE: 32,
  ENTER: 128,
  BACKSPACE: 129,
  LEFT: 130,
  UP: 131,
  RIGHT: 132,
  DOWN: 133,
  HOME: 134,
  END: 135,
  PAGE_UP: 136,
  PAGE_DOWN: 137,
  INSERT: 138,
  DELETE: 139,
  ESC: 140,
  F1: 141,
  F2: 142,
  F3: 143,
  F4: 144,
  F5: 145,
  F6: 146,
  F7: 147,
  F8: 148,
  F9: 149,
  F10: 150,
  F11: 151,
  F12: 152,
} as const;

const SPECIAL_KEY_MAP: Record<string, number> = {
  Enter: KEY_CODES.ENTER,
  Backspace: KEY_CODES.BACKSPACE,
  ArrowLeft: KEY_CODES.LEFT,
  ArrowUp: KEY_CODES.UP,
  ArrowRight: KEY_CODES.RIGHT,
  ArrowDown: KEY_CODES.DOWN,
  Home: KEY_CODES.HOME,
  End: KEY_CODES.END,
  PageUp: KEY_CODES.PAGE_UP,
  PageDown: KEY_CODES.PAGE_DOWN,
  Insert: KEY_CODES.INSERT,
  Delete: KEY_CODES.DELETE,
  Escape: KEY_CODES.ESC,
  F1: KEY_CODES.F1,
  F2: KEY_CODES.F2,
  F3: KEY_CODES.F3,
  F4: KEY_CODES.F4,
  F5: KEY_CODES.F5,
  F6: KEY_CODES.F6,
  F7: KEY_CODES.F7,
  F8: KEY_CODES.F8,
  F9: KEY_CODES.F9,
  F10: KEY_CODES.F10,
  F11: KEY_CODES.F11,
  F12: KEY_CODES.F12,
};

export function domKeyToCode(key: string): number {
  if (Object.prototype.hasOwnProperty.call(SPECIAL_KEY_MAP, key)) {
    return SPECIAL_KEY_MAP[key];
  }
  if (key.length === 1) {
    const code = key.charCodeAt(0);
    if (code >= 32 && code <= 126) {
      return code;
    }
  }
  return 0;
}

const CODE_TO_NAME: Record<number, string> = {
  0: 'IDLE',
  32: 'SPACE',
  128: 'ENTER',
  129: 'BACKSPACE',
  130: 'LEFT',
  131: 'UP',
  132: 'RIGHT',
  133: 'DOWN',
  134: 'HOME',
  135: 'END',
  136: 'PGUP',
  137: 'PGDN',
  138: 'INS',
  139: 'DEL',
  140: 'ESC',
  141: 'F1',
  142: 'F2',
  143: 'F3',
  144: 'F4',
  145: 'F5',
  146: 'F6',
  147: 'F7',
  148: 'F8',
  149: 'F9',
  150: 'F10',
  151: 'F11',
  152: 'F12',
};

export function keyCodeName(code: number): string {
  if (Object.prototype.hasOwnProperty.call(CODE_TO_NAME, code)) {
    return CODE_TO_NAME[code];
  }
  if (code >= 33 && code <= 126) {
    return `'${String.fromCharCode(code)}'`;
  }
  return `KEY(${code})`;
}
